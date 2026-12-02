"""Verify phase 3 search, queue navigation, detail, and AI scope in a temporary library."""

import json

from playwright.sync_api import expect

from phase2_transfer_browser import fixtures, items, main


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


def navigate(page):
    search = page.locator('#search')
    tag = page.locator('#filterzone [data-act="tag-toggle"]')
    tag.click()
    expect(tag).to_have_attribute('aria-pressed', 'true')
    expect(tag.locator('.fcount')).to_have_text('24')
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

    page.locator('[data-act="toggle-workspace"]').click()
    expect(page.locator('#organizeTitle')).to_be_focused()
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


def run(page, files):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    modules = {}
    page.on('response', lambda res: modules.update({res.url.split('/static/')[-1]:
            (res.status, res.headers.get('content-type', ''))}) if '/static/' in res.url else None)
    ids = seed(page, files)
    page.goto('/')
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    navigate(page)
    check_detail(page, ids)
    check_reader(page, ids)
    check_ai(page, ids)
    for path in ('library/store.mjs', 'features/search/model.mjs', 'features/search/workspace.mjs', 'features/detail/panel.mjs'):
        status, mime = modules[path]
        assert status == 200 and 'javascript' in mime, (path, status, mime)
    assert not errors, errors


if __name__ == '__main__':
    main(run, phase=3, description=__doc__)
