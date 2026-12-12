"""Verify phase 3 search, queue navigation, detail, and AI scope in a temporary library."""

import json

from playwright.sync_api import expect

from phase2_transfer_browser import complete_entry_search, enter_workspace, fixtures, items, main


def seed(page, files):
    package = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    sample = dict(package['items'][0], orgs=['Test Lab'], authors=['First Author', 'Second Author'])
    package['tags'] = [{'id': 'phase3-tag', 'name': 'Phase 3 tag', 'group_id': None}]
    package['items'] = [
        dict(sample, id=f'tagged-{index}', title=f'Tagged fixture {index:02}',
             doi=f'10.1234/phase3-tagged-{index}', tag_ids=['phase3-tag'], note='Initial note')
        for index in range(24)
    ] + [
        dict(sample, id='review', title='Review fixture', doi='10.1234/phase3-review', year=None, orgs=[]),
        dict(sample, id='untagged', title='Untagged fixture', doi='10.1234/phase3-untagged'),
    ]
    path = files / 'phase3.colophon.json'
    path.write_text(json.dumps(package), encoding='utf-8')
    preview = page.request.post('/api/share/import', data={'path': str(path)}, headers={'X-Colophon-Import': '1'})
    assert preview.ok, preview.text()
    result = page.request.post('/api/share/import', data={'path': str(path), 'token': preview.json()['token']},
                               headers={'X-Colophon-Import': '1'})
    assert result.ok, result.text()
    return {item['title']: item['id'] for item in items(page)}


def check_topbar_layout(page):
    original = page.viewport_size
    try:
        for width in (1280, 1040, 960, 841, 840, 720, 620, 481, 480, 320):
            page.set_viewport_size({'width': width, 'height': 720})
            page.wait_for_timeout(50)
            search = page.locator('.search').bounding_box()
            actions = page.locator('.topacts').bounding_box()
            assert search and actions
            assert actions['x'] + actions['width'] <= width + 1, (width, actions)
            if width > 620:
                assert search['x'] + search['width'] <= actions['x'] + 1, (width, search, actions)
            else:
                assert search['y'] >= actions['y'] + actions['height'], (width, search, actions)
    finally:
        page.set_viewport_size(original)
    print('Topbar: search and actions do not overlap from 320px to 1280px')


def navigate(page):
    search = page.locator('#search')
    tag = page.locator('#filterzone [data-act="tag-toggle"]')
    tag.click()
    expect(tag).to_have_attribute('aria-pressed', 'true')
    expect(tag.locator('.tag-count')).to_have_text('24')
    page.locator('#filterzone [data-act="tag-exclude"]').click()
    expect(tag).to_have_attribute('aria-pressed', 'false')
    expect(page.locator('#papers .paper')).to_have_count(0)
    page.locator('#papers [data-kind="remove-tag"]').click()
    expect(page.locator('#papers .paper')).to_have_count(24)

    search.fill('Tagged fixture')
    page.locator('#advancedFilters summary').click()
    page.locator('#yearFrom').fill('2020')
    page.locator('#yearTo').fill('2025')
    page.locator('#yearIncludeUnknown').uncheck()
    expanded = page.locator('#papers .paper-meta-more').nth(3)
    expanded.locator('summary').click()
    expect(expanded).to_have_attribute('open', '')
    papers = page.locator('#papers')
    scroll = papers.evaluate('(el) => { el.scrollTop = 320; return el.scrollTop; }')
    assert scroll > 0

    expect(page.locator('#organizeCount')).to_have_text('2')
    expect(page.locator('[data-act="toggle-workspace"]')).to_have_attribute('aria-label', '文献整理，2 篇待处理，其中 1 篇待补全、1 篇未打标')
    page.locator('[data-act="toggle-workspace"]').click()
    expect(page.locator('#organizeTitle')).to_be_focused()
    expect(page.locator('#organizeCount')).to_be_hidden()
    expect(page.locator('.organize-label')).to_have_text('返回检索')
    expect(page.locator('#papers')).to_contain_text('缺：年份 · 单位')
    expect(page.locator('#queue-review')).to_have_attribute('aria-selected', 'true')
    search.fill('Review fixture')
    page.locator('#yearIncludeUnknown').uncheck()
    expect(page.locator('#queueCount')).to_have_text('0 / 1 篇')
    page.locator('#queue-review').press('ArrowRight')
    expect(page.locator('#queue-untagged')).to_be_focused()
    expect(search).to_have_value('')
    search.fill('Untagged fixture')
    expect(page.locator('#queueCount')).to_have_text('1 / 1 篇')
    page.locator('#queue-untagged').press('Home')
    expect(search).to_have_value('Review fixture')
    expect(page.locator('#yearIncludeUnknown')).not_to_be_checked()
    page.locator('#queue-review').press('End')
    expect(search).to_have_value('Untagged fixture')

    page.go_back()
    expect(search).to_have_value('Tagged fixture')
    expect(page.locator('#yearTo')).to_have_value('2025')
    expect(expanded).to_have_attribute('open', '')
    assert abs(papers.evaluate('(el) => el.scrollTop') - scroll) <= 1
    page.go_forward()
    expect(page.locator('#queue-untagged')).to_have_attribute('aria-selected', 'true')
    expect(search).to_have_value('Untagged fixture')
    page.locator('[data-act="toggle-workspace"]').click()
    expect(page.locator('#resultsTitle')).to_be_focused()
    print('Search and queues: tag rescue, facet counts, keyboard tabs, Back/Forward, scroll and expansion passed')


def check_detail(page, ids):
    search = page.locator('#search')
    search.fill('Tagged fixture 00')
    item = page.locator('#papers [data-act="select"]')
    detail = page.locator('#detail')
    close = detail.locator('[data-act="close-detail"]')
    item.press('Enter')
    expect(close).to_be_focused()
    expect(item).to_have_attribute('aria-expanded', 'true')
    expect(detail).to_contain_text('Initial note')
    expect(page.locator('.listcol')).to_have_class('listcol detail-list-compact')
    menu = detail.locator('.dmeta-menu summary')
    menu.click()
    page.keyboard.press('Escape')
    expect(menu).to_be_focused()
    page.keyboard.press('Escape')
    expect(item).to_be_focused()

    item.press('Enter')
    # A result change while focus is inside the details must land on the workspace title.
    search.evaluate("el => { el.value = 'no matching paper'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
    expect(detail).to_be_hidden()
    expect(page.locator('#resultsTitle')).to_be_focused()

    desktop = page.viewport_size
    page.set_viewport_size({'width': 640, 'height': 720})
    search.fill('Tagged fixture 00')
    item.press('Enter')
    expect(close).to_be_focused()
    expect(page.locator('.desk')).to_have_attribute('inert', '')
    page.keyboard.press('Escape')
    expect(item).to_be_focused()
    assert not page.locator('.desk').evaluate('(el) => el.inert')
    page.set_viewport_size(desktop)

    item.press('Enter')
    detail.locator('[data-act="delete-paper"]').click()
    expect(page.locator('#deletePaperCancel')).to_be_focused()
    page.locator('#deletePaperConfirm').click()
    expect(detail).to_be_hidden()
    expect(page.locator('#resultsTitle')).to_be_focused()
    assert ids['Tagged fixture 00'] not in {paper['id'] for paper in items(page)}
    print('Detail: keyboard focus, metadata menu, filtered removal, narrow overlay and SQLite deletion passed')


def check_reader(page, ids):
    item_id = ids['Tagged fixture 01']
    pdf = fixtures / 'sample.pdf'
    response = page.request.post(f'/api/items/{item_id}/file', multipart={
        'file': {'name': pdf.name, 'mimeType': 'application/pdf', 'buffer': pdf.read_bytes()},
    })
    assert response.ok, response.text()
    page.reload()
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    page.locator('#search').fill('Tagged fixture 01')
    page.locator('#papers [data-act="select"]').press('Enter')
    reader_button = page.locator('#detail [data-act="open-pdf"]')
    reader_button.click()
    note = page.locator('#readerNote')
    expect(note).to_be_visible()
    expect(note).to_have_value('Initial note')
    note.fill('Saved from the PDF reader')
    with page.expect_response(lambda res: res.request.method == 'PATCH' and res.url.endswith('/api/items/' + item_id)) as saved:
        page.locator('#readerSide [data-act="rt-star"]').click()
    assert saved.value.ok
    expect(page.locator('#readerSide [data-act="rt-star"]')).to_have_class('rs-st on')
    page.keyboard.press('Escape')
    expect(reader_button).to_be_focused()
    expect(page.locator('#detail')).to_contain_text('Saved from the PDF reader')
    paper = next(entry for entry in items(page) if entry['id'] == item_id)
    assert paper['note'] == 'Saved from the PDF reader' and paper['starred'] is True
    print('Reader handoff: PDF load, note and star persistence, and focus returned to details')


def open_detail_reader(page, title):
    page.locator('#search').fill(title)
    page.locator('#papers [data-act="select"]').press('Enter')
    opener = page.locator('#detail [data-act="open-pdf"]')
    opener.click()
    return opener


def check_note_scope(page, ids):
    page.route('**/api/settings/ai', lambda route: route.fulfill(json={'hasKey': True, 'model': 'fixture'}), times=1)
    held = []
    page.route('**/api/ai/ask', lambda route: held.append(route))
    # Match the saved note on one item and the title on another so the new AI scope remains usable.
    item_id = ids['Tagged fixture 01']
    other_id = ids['Tagged fixture 02']
    paper_url = f'/api/items/{item_id}'
    assert page.request.patch(paper_url, data={'note_md': 'Tagged fixture 02'}).ok
    page.reload()
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    page.locator('#search').fill('Tagged fixture 02')
    expect(page.locator('#papers .paper')).to_have_count(2)
    launch = page.locator('[data-act="multi-ai-open"]')
    chat = page.locator('#chatInput')
    row = page.locator(f'#papers .paper[data-id="{item_id}"]')
    note = page.locator('#readerNote')
    close_reader = page.locator('#reader [data-act="reader-close"]')

    def start_question_and_open_reader(question):
        launch.click()
        chat.fill(question)
        chat.press('Enter')
        expect(chat).to_be_disabled()
        assert set(held[0].request.post_data_json['itemIds']) == {item_id, other_id}
        page.keyboard.press('Escape')
        row.locator('[data-act="select"]').press('Enter')
        page.locator('#detail [data-act="open-pdf"]').click()
        expect(note).to_be_visible()

    def finish_stale_request(answer):
        with page.expect_response('**/api/ai/ask') as old:
            held.pop(0).fulfill(json={'answer': answer, 'conversationId': 'stale-transient-note'})
        old.value.finished()
        page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')

    # Revert the note before closing the reader, with the old response arriving on either side of the revert.
    for before_revert in (True, False):
        start_question_and_open_reader('Before a temporary note edit')
        note.fill('Temporarily no longer a match')
        answer = 'Stale answer from before temporary note edit'
        if before_revert:
            finish_stale_request(answer)
        note.fill('Tagged fixture 02')
        close_reader.click()
        expect(row).to_be_visible()
        launch.click()
        expect(chat).to_be_enabled()
        if not before_revert:
            finish_stale_request(answer)
        expect(page.locator('#msgs .typing')).to_have_count(0)
        expect(page.locator('#msgs')).not_to_contain_text(answer)
        assert page.evaluate('localStorage.getItem("colophon:conv")') is None
        page.keyboard.press('Escape')

    start_question_and_open_reader('Before the permanent note edit')
    with page.expect_response(lambda res: res.request.method == 'PATCH' and res.url.endswith(paper_url)) as saved:
        note.fill('No longer a match')
        close_reader.click()
        expect(row).to_have_count(0)
        expect(page.locator('#detail')).to_be_hidden()
        expect(page.locator('#resultsTitle')).to_be_focused()
        expect(launch).to_contain_text('1 篇')
    assert saved.value.ok

    launch.click()
    expect(chat).to_be_enabled()
    chat.fill('After the note edit')
    chat.press('Enter')
    expect(chat).to_be_disabled()
    assert held[1].request.post_data_json['itemIds'] == [other_id]
    with page.expect_response('**/api/ai/ask') as old:
        held[0].fulfill(json={'answer': 'Stale before note edit', 'conversationId': 'stale-note'})
    old.value.finished()
    expect(chat).to_be_disabled()
    held[1].fulfill(json={'answer': 'Current after note edit', 'conversationId': 'current-note'})
    expect(page.locator('#multiAiPanel')).to_contain_text('Current after note edit')
    expect(page.locator('#multiAiPanel')).not_to_contain_text('Stale before note edit')
    page.keyboard.press('Escape')
    page.unroute('**/api/ai/ask')
    print('Note-only edit: transient and permanent scope changes, stale answers, SQLite save and focus passed')


def check_pdf_attachments(page, files, ids):
    existing_id = ids['Tagged fixture 01']
    missing_id = ids['Tagged fixture 02']
    pdf = fixtures / 'sample.pdf'
    opener = open_detail_reader(page, 'Tagged fixture 02')
    attach = page.locator('#attachInput')
    title = page.locator('#readerTitle')
    with page.expect_response(lambda res: res.request.method == 'POST' and res.url.endswith(f'/api/items/{missing_id}/file')) as uploaded:
        with page.expect_response(lambda res: res.request.method == 'GET' and res.url.endswith(f'/api/items/{existing_id}/file')) as loaded:
            attach.set_input_files(pdf)
    assert loaded.value.ok
    duplicate = uploaded.value.json()
    assert duplicate['status'] == 'duplicate' and duplicate['item_id'] == existing_id
    expect(title).to_contain_text('Tagged fixture 01')
    expect(page.locator('#reader .rpage-wrap')).to_have_count(1)
    expect(page.locator('#readerLoading')).not_to_have_class('rloading show')
    page.locator('#reader [data-act="reader-close"]').click()
    expect(opener).to_be_focused()
    assert not next(item for item in items(page) if item['id'] == missing_id)['hasFile']

    # Replay the server's duplicate response after the same missing item has been reopened.
    held = []
    url = f'**/api/items/{missing_id}/file'
    page.route(url, lambda route: held.append(route), times=1)
    opener.click()
    attach.set_input_files(pdf)
    expect(page.locator('#readerLoading')).to_be_visible()
    page.locator('#reader [data-act="reader-close"]').click()
    opener.click()
    with page.expect_response(url) as old:
        held.pop().fulfill(json=duplicate)
    old.value.finished()

    # A fresh upload in the reopened reader must work and refresh the item's title, note and pages.
    fresh_pdf = files / 'attachment.pdf'
    fresh_pdf.write_bytes(pdf.read_bytes() + b'\n% distinct attachment for the regression check\n')
    with page.expect_response(lambda res: res.request.method == 'GET' and res.url.endswith(f'/api/items/{missing_id}/file')) as loaded:
        attach.set_input_files(fresh_pdf)
    assert loaded.value.ok
    expect(title).to_contain_text('Tagged fixture 02')
    expect(title).to_contain_text('attachment.pdf')
    expect(page.locator('#readerNote')).to_be_visible()
    page.locator('#reader [data-act="reader-close"]').click()
    expect(opener).to_be_focused()
    expect(opener).to_have_text('打开 PDF')
    print('PDF attachments: duplicate target, stale response after reopen, fresh upload and focus passed')


def check_management(page, ids):
    item_id = ids['Tagged fixture 01']
    author = 'fixture.author@example.test'
    assert page.request.post(f'/api/items/{item_id}/tags', data={'facet': 'author', 'name': author}).ok
    tag_id = next(item for item in items(page) if item['id'] == item_id)['topicIds'][0]
    group = page.request.post('/api/groups', data={'name': 'Legacy color', 'color': 'not "a color"'})
    assert group.ok, group.text()
    group_id = group.json()['id']
    assert page.request.post('/api/groups/assign', data={'tag_id': tag_id, 'group_id': group_id}).ok
    page.reload()
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    expect(page.locator('#filterzone [data-act="tag-toggle"]')).to_have_attribute('style', '--tc:var(--c-topic)')
    open_detail_reader(page, 'Tagged fixture 01')
    page.locator('#rtGroup').select_option(group_id)
    groups = page.request.get('/api/tags').json()['groups']
    tag = next(tag for group in groups if group['id'] == group_id for tag in group['tags'] if tag['id'] == tag_id)
    expect(page.locator('#readerSide [data-act="rt-quick"]')).to_have_attribute('style', '--c:' + (tag['color'] or 'var(--c-topic)'))
    page.locator('#reader [data-act="reader-close"]').click()
    page.locator('header [data-act="open-settings"]').click()
    page.locator('[data-act="settings-section"][data-section="tags"]').click()
    expect(page.locator(f'.libgroup[data-tag-drop="{group_id}"]')).to_have_attribute('style', '--c:var(--c-topic)')
    clean = page.locator('[data-act="open-clean"]')
    clean.click()
    preview_button = page.get_by_role('button', name=f'打开 PDF：{author}')
    expect(preview_button).to_be_enabled()
    preview_button.click()
    expect(page.locator('#cleanPdfPreview canvas')).to_have_count(1)
    page.locator('#cleanPdfPreview button').click()
    expect(preview_button).to_be_focused()
    page.locator('[data-act="close-clean"]').click()
    expect(clean).to_be_focused()
    page.locator('[data-act="close-settings"]').click()
    print('Management: legacy color fallback in search, reader, and settings; clean scan and source PDF passed')


def check_list_tag_order(page):
    def tag(name):
        return {'id': name.lower().replace(' ', '-'), 'name': name, 'count': 2}

    first = [tag(name) for name in ('Echo', 'Delta', 'Charlie', 'Bravo', 'Alpha')]
    groups = [{'id': 'group-1', 'name': 'First group', 'color': '#123456', 'tags': first}]
    groups.extend({'id': f'group-{i}', 'name': f'Group {i}', 'tags': [tag(f'Tag {i}')]}
                  for i in range(2, 8))
    unfiled = [tag('Zulu'), tag('Foxtrot')]
    ordered = first + groups[-1]['tags'] + unfiled
    group_ids = {t['id']: group['id'] for group in groups for t in group['tags']}
    sample = next(item for item in items(page) if item['topicIds'])
    papers = [dict(sample, id=f'order-{i}', title=f'Tag order fixture {i}',
                   tags={**sample['tags'], 'topic': [t['name'] for t in entry]},
                   topicIds=[t['id'] for t in entry], topicGroups=[group_ids.get(t['id']) for t in entry])
              for i, entry in enumerate((ordered, ordered[::-1]))]

    test_page = page.context.browser.new_page(base_url=page.url)
    try:
        test_page.route('**/api/items', lambda route: route.fulfill(json={'items': papers}))
        test_page.route('**/api/tags', lambda route: route.fulfill(json={'groups': groups, 'unfiled': unfiled}))
        test_page.goto('/')
        expect(test_page.locator('html')).to_have_attribute('data-app-startup', 'ready')
        complete_entry_search(test_page, keyword='Tag order fixture')
        rows = [test_page.locator(f'#papers .paper[data-id="order-{i}"] .ptags .tag') for i in range(2)]
        expected = [t['name'] for t in ordered]
        first_card = test_page.locator('#filterzone .group-card[data-shared-id="group-1"]')
        expect(first_card).to_have_attribute('data-variant', 'compact')
        expect(first_card).to_have_attribute('data-count-mode', 'contextual')
        expect(first_card.locator('.tag-option')).to_have_count(4)
        group_more = first_card.locator('[data-act="group-expand"]')
        groups_more = test_page.locator('#groupsExpand')
        expect(test_page.locator('#tag-toggle-alpha')).to_have_count(0)
        expect(test_page.locator('#tag-toggle-tag-7')).to_have_count(0)
        for row in rows:
            expect(row).to_have_text(expected)

        groups_more.click()
        group_more.click()
        sidebar_order = test_page.locator('#filterzone .tag-option').evaluate_all(
            '(buttons, ids) => buttons.map(button => button.dataset.id).filter(id => ids.includes(id))',
            [t['id'] for t in ordered],
        )
        assert sidebar_order == [t['id'] for t in ordered]
        group_more.click()
        groups_more.click()

        alpha = test_page.locator('#papers .paper[data-id="order-1"] .ptags [data-id="alpha"]')
        expect(alpha).to_have_attribute('data-group', 'group-1')
        expect(alpha).to_have_attribute('style', '--c:#123456')
        expect(alpha).to_have_text('Alpha')
        alpha.click()
        expect(alpha).to_have_attribute('aria-pressed', 'true')
        for row in rows:
            expect(row).to_have_text(expected)
    finally:
        test_page.close()
    print('Search: list tag order matches expanded filters and survives collapse and selection')


def check_ai(page, ids):
    review_id, untagged_id = ids['Review fixture'], ids['Untagged fixture']
    page.add_init_script(f"localStorage.setItem('colophon:conv', {json.dumps(json.dumps({'id': 'restored', 'ids': review_id}))})")
    page.route('**/api/settings/ai', lambda route: route.fulfill(json={'hasKey': True, 'model': 'fixture'}))
    page.route('**/api/conversations/restored', lambda route: route.fulfill(json={
        'messages': [{'role': 'assistant', 'content': 'Restored review answer'}], 'scope': {'count': 1},
    }))
    held = []
    page.route('**/api/ai/ask', lambda route: held.append(route))
    page.goto('/#organize')
    page.reload()
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    expect(page.locator('#queue-review')).to_have_attribute('aria-selected', 'true')
    page.locator('[data-act="multi-ai-open"]').click()
    panel = page.locator('#multiAiPanel')
    chat = page.locator('#chatInput')
    expect(panel).to_contain_text('Restored review answer')
    chat.fill('Old review question')
    chat.press('Enter')
    expect(chat).to_be_disabled()
    assert held[0].request.post_data_json['itemIds'] == [review_id]
    assert held[0].request.post_data_json['conversationId'] == 'restored'

    # Close the overlay to reach the queue tabs, while the review request is still in flight.
    page.keyboard.press('Escape')
    page.locator('#queue-untagged').click()
    page.locator('[data-act="multi-ai-open"]').click()
    expect(chat).to_be_enabled()
    chat.fill('New untagged question')
    chat.press('Enter')
    expect(chat).to_be_disabled()
    assert held[1].request.post_data_json['itemIds'] == [untagged_id]
    assert held[1].request.post_data_json['conversationId'] is None
    with page.expect_response('**/api/ai/ask') as old:
        held[0].fulfill(json={'answer': 'Stale review answer', 'conversationId': 'stale'})
    old.value.finished()
    expect(chat).to_be_disabled()
    expect(panel).not_to_contain_text('Stale review answer')
    held[1].fulfill(json={'answer': 'Current untagged answer', 'conversationId': 'current'})
    expect(panel).to_contain_text('Current untagged answer')
    expect(panel).not_to_contain_text('Stale review answer')
    assert json.loads(page.evaluate("localStorage.getItem('colophon:conv')")) == {'id': 'current', 'ids': untagged_id}

    page.keyboard.press('Escape')
    toggle = page.locator('[data-act="toggle-workspace"]')
    toggle.click()
    expect(page.locator('#resultsTitle')).to_be_focused()
    page.locator('[data-act="multi-ai-open"]').click()
    chat.fill('Old search question')
    chat.press('Enter')
    expect(chat).to_be_disabled()
    toggle.click()
    expect(page.locator('#organizeTitle')).to_be_focused()
    page.go_back()
    expect(page.locator('#resultsTitle')).to_be_focused()
    page.locator('[data-act="multi-ai-open"]').click()
    with page.expect_response('**/api/ai/ask') as old:
        held[2].fulfill(json={'answer': 'Stale after going back', 'conversationId': 'back-stale'})
    old.value.finished()
    expect(chat).to_be_enabled()
    expect(panel).not_to_contain_text('Stale after going back')
    page.go_forward()
    expect(page.locator('#organizeTitle')).to_be_focused()
    print('AI: direct #organize restore, stale scope responses, queue switch, and Back/Forward passed')


def check_organize_empty_states(page):
    sample = items(page)[0]
    state = {'papers': [
        dict(sample, id='empty-review', title='Empty review', needsReview=True, year=None, orgs=[], topicIds=[],
             tags={**sample['tags'], 'topic': []}),
        dict(sample, id='empty-untagged', title='Empty untagged', topicIds=[], tags={**sample['tags'], 'topic': []}),
    ]}
    test_page = page.context.browser.new_page(base_url=page.url)
    try:
        test_page.route('**/api/items', lambda route: route.fulfill(json={'items': state['papers']}))
        test_page.route('**/api/tags', lambda route: route.fulfill(json={'groups': [], 'unfiled': []}))
        test_page.goto('/')
        expect(test_page.locator('html')).to_have_attribute('data-app-startup', 'ready')
        expect(test_page.locator('#entryTitle')).to_have_text('为文献添上第一个标签')
        test_page.locator('.entry-browse-link').click()
        expect(test_page.locator('#resultsTitle')).to_be_focused()
        expect(test_page.locator('#papers .paper')).to_have_count(2)
        test_page.locator('#rail-tagged').click()
        expect(test_page.locator('#papers')).to_contain_text('书库还有 2 篇待整理')
        expect(test_page.locator('#papers [data-act="toggle-workspace"]')).to_be_visible()
        expect(test_page.locator('#papers [data-act="import"]')).to_be_visible()
        test_page.locator('.topacts [data-act="toggle-workspace"]').click()
        test_page.locator('#queue-review').click()
        state['papers'] = state['papers'][1:]
        test_page.reload()
        expect(test_page.locator('html')).to_have_attribute('data-app-startup', 'ready')
        test_page.locator('#queue-review').click()
        expect(test_page.locator('#papers')).to_contain_text('查看未打标 · 1 篇')
        state['papers'] = []
        test_page.reload()
        expect(test_page.locator('html')).to_have_attribute('data-app-startup', 'ready')
        expect(test_page.locator('#papers')).to_contain_text('书库还是空的')
        expect(test_page.locator('#papers [data-act="import"]')).to_be_visible()
        state['papers'] = [dict(sample, id='empty-done', title='Empty done', topicIds=['done-tag'],
                                tags={**sample['tags'], 'topic': ['Done tag']})]
        test_page.reload()
        expect(test_page.locator('html')).to_have_attribute('data-app-startup', 'ready')
        expect(test_page.locator('#papers')).to_contain_text('全部文献已补全并打标')
        expect(test_page.locator('#papers [data-act="toggle-workspace"]')).to_have_text('返回检索')
        test_page.goto('/')
        state['papers'] = [dict(sample, id=f'many-{index}', title=f'Many {index}', topicIds=[],
                                tags={**sample['tags'], 'topic': []}) for index in range(105)]
        test_page.reload()
        expect(test_page.locator('html')).to_have_attribute('data-app-startup', 'ready')
        expect(test_page.locator('#organizeCount')).to_have_text('99+')
    finally:
        test_page.close()
    print('Organize guidance: empty search recovery, alternate queue, completion and 99+ badge passed')


def run(page, files):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    modules = {}
    page.on('response', lambda res: modules.update({res.url.split('/static/')[-1]:
            (res.status, res.headers.get('content-type', ''))}) if '/static/' in res.url else None)
    ids = seed(page, files)
    page.goto('/')
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    complete_entry_search(page)
    check_topbar_layout(page)
    navigate(page)
    check_detail(page, ids)
    check_organize_empty_states(page)
    check_reader(page, ids)
    check_note_scope(page, ids)
    check_pdf_attachments(page, files, ids)
    check_management(page, ids)
    check_list_tag_order(page)
    check_ai(page, ids)
    for path in ('library/store.mjs', 'library/tag-color.mjs', 'features/search/model.mjs',
                 'features/search/workspace.mjs', 'features/detail/panel.mjs'):
        status, mime = modules[path]
        assert status == 200 and 'javascript' in mime, (path, status, mime)
    assert not errors, errors


if __name__ == '__main__':
    main(run, phase=3, description=__doc__)
