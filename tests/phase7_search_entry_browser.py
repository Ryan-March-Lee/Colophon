"""Verify the one-time search entry, handoff, focus and responsive behavior."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from phase2_transfer_browser import fixtures, items, main, open_import
from phase4_reader_browser import ready


def action(page, name, scope='#searchEntry'):
    return page.locator(f'{scope} [data-act="{name}"]')


def startup_id(page):
    return page.request.get('/api/health').json()['startupId']


def tag_id(page, name):
    tree = page.request.get('/api/tags').json()
    tags = [tag for group in tree['groups'] for tag in group['tags']] + tree['unfiled']
    return next(tag['id'] for tag in tags if tag['name'] == name)


def open_entry(page, path='/'):
    page.goto(path)
    ready(page)
    expect(page.locator('#searchEntry')).to_be_visible()
    expect(page.locator('#app')).to_be_hidden()


def submit_entry(page, keyword='', tags=(), exclude_tags=()):
    if keyword:
        page.locator('#entryKeyword').fill(keyword)
    for tag_id in tags:
        page.locator(f'#entryTagResults [data-act="entry-tag"][data-id="{tag_id}"]').click()
    for tag_id in exclude_tags:
        page.locator(f'#entryTagResults [data-act="entry-exclude-tag"][data-id="{tag_id}"]').click()
    expect(page.locator('.entry-submit')).to_be_enabled()
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#app')).to_be_visible()


def seed(page, files, suffix=''):
    package = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    sample = dict(package['items'][0], orgs=['Test Lab'])
    package['groups'] = [{'id': 'entry-group', 'name': 'Entry group', 'color': '#336699'}]
    package['tags'] = [
        {'id': 'shared', 'name': 'Shared tag', 'group_id': 'entry-group'},
        {'id': 'alpha', 'name': 'Alpha tag', 'group_id': 'entry-group'},
        {'id': 'beta', 'name': 'Beta tag', 'group_id': 'entry-group'},
    ] + [{'id': f'extra-{i}', 'name': f'Extra tag {i:02}', 'group_id': 'entry-group'} for i in range(85)]
    package['items'] = [
        dict(sample, id='a' + suffix, title='Alpha paper', doi='10.1234/entry-a' + suffix,
             tag_ids=['shared', 'alpha'] + [f'extra-{i}' for i in range(85)]),
        dict(sample, id='b' + suffix, title='Beta paper', doi='10.1234/entry-b' + suffix, tag_ids=['shared', 'beta']),
        dict(sample, id='ab' + suffix, title='Alpha Beta paper', doi='10.1234/entry-ab' + suffix, tag_ids=['shared', 'alpha', 'beta']),
        dict(sample, id='review' + suffix, title='Review paper', doi='10.1234/entry-review' + suffix, year=None, orgs=[],
             tag_ids=['shared']),
        dict(sample, id='untagged' + suffix, title='Untagged paper', doi='10.1234/entry-untagged' + suffix, tag_ids=[]),
    ]
    path = files / 'phase7.colophon.json'
    path.write_text(json.dumps(package), encoding='utf-8')
    headers = {'X-Colophon-Import': '1'}
    preview = page.request.post('/api/share/import', data={'path': str(path)}, headers=headers)
    assert preview.ok, preview.text()
    result = page.request.post('/api/share/import', data={'path': str(path), 'token': preview.json()['token']}, headers=headers)
    assert result.ok, result.text()


def seed_many_groups(page):
    package = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    sample = dict(package['items'][0], orgs=['Test Lab'])
    package['groups'] = [{'id': f'many-group-{index}', 'name': f'Many group {index}', 'color': '#336699'}
                         for index in range(7)]
    package['tags'] = [{'id': f'many-tag-{index}', 'name': f'Many tag {index}', 'group_id': f'many-group-{index}'}
                       for index in range(7)] + [
        {'id': 'many-unfiled', 'name': 'Many unfiled', 'group_id': None},
    ]
    package['items'] = [dict(sample, id='many', title='Many groups paper', doi='10.1234/entry-many',
                             tag_ids=[tag['id'] for tag in package['tags']])]
    with TemporaryDirectory() as temp:
        path = Path(temp) / 'phase7-many-groups.colophon.json'
        path.write_text(json.dumps(package), encoding='utf-8')
        headers = {'X-Colophon-Import': '1'}
        preview = page.request.post('/api/share/import', data={'path': str(path)}, headers=headers)
        assert preview.ok, preview.text()
        result = page.request.post('/api/share/import', data={'path': str(path), 'token': preview.json()['token']}, headers=headers)
        assert result.ok, result.text()


def import_layout(page, name, groups, tags):
    # These cases need an isolated tag topology; server restarts deliberately
    # keep the same temporary library, so remove prior fixture tags/groups first.
    tree = page.request.get('/api/tags').json()
    for group in tree['groups']:
        assert page.request.delete(f"/api/groups/{group['id']}").ok
    existing = [tag for group in tree['groups'] for tag in group['tags']] + tree['unfiled']
    for tag in existing:
        assert page.request.delete(f"/api/tags/{tag['id']}?expected_count={tag['count']}").ok
    package = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    sample = dict(package['items'][0], orgs=['Test Lab'])
    package['groups'] = groups
    package['tags'] = tags
    package['items'] = [dict(sample, id=name, title='Layout paper', doi=f'10.1234/{name}',
                             tag_ids=[tag['id'] for tag in tags])]
    with TemporaryDirectory() as temp:
        path = Path(temp) / f'{name}.colophon.json'
        path.write_text(json.dumps(package), encoding='utf-8')
        headers = {'X-Colophon-Import': '1'}
        preview = page.request.post('/api/share/import', data={'path': str(path)}, headers=headers)
        assert preview.ok, preview.text()
        result = page.request.post('/api/share/import', data={'path': str(path), 'token': preview.json()['token']}, headers=headers)
        assert result.ok, result.text()


def check_empty_and_offline(page):
    open_entry(page)
    expect(page.locator('#entryTitle')).to_have_text('把文献带进 Colophon')
    # Guidance pages do not render the combined search form.
    expect(page.locator('[data-entry-form]')).to_have_count(0)
    expect(action(page, 'entry-import')).to_be_visible()
    expect(page.locator('#workspaceSearchSlot')).to_be_hidden()
    expect(page.locator('header [data-act="export-share"]')).to_be_disabled()

    opener = action(page, 'entry-import')
    opener.click()
    expect(page.locator('#modal')).to_be_visible()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    expect(page.locator('#searchEntry')).to_be_visible()

    page.route('**/api/items', lambda route: route.fulfill(status=503, json={'detail': 'offline fixture'}), times=1)
    page.reload()
    ready(page)
    expect(page.locator('#entryTitle')).to_have_text('暂时连不上本地服务')
    expect(page.locator('[data-entry-form]')).to_have_count(0)
    retry = action(page, 'entry-retry')
    with page.expect_response('**/api/items') as response:
        retry.click()
    assert response.value.ok
    expect(page.locator('#entryTitle')).to_have_text('把文献带进 Colophon')
    expect(page.locator('#entryTitle')).to_be_focused()
    print('Entry: empty library, import cancel focus, offline retry and export guard passed')


def check_revision_mismatch(page):
    business_requests = []
    recording = True

    def record(request):
        path = urlsplit(request.url).path
        if recording and path.startswith('/api/') and path != '/api/health':
            business_requests.append(path)

    page.on('request', record)
    page.route('**/api/health', lambda route: route.fulfill(json={
        'ok': True, 'app': 'Colophon', 'version': 'fixture', 'apiRevision': -1, 'startupId': 'stale',
    }))
    page.goto('/')
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'error')
    expect(page.locator('#entryTitle')).to_have_text('本地服务版本与页面不匹配')
    expect(page.locator('#searchEntry')).to_contain_text('请重启 Colophon 或刷新页面后重试。')
    expect(page.locator('#app')).to_be_hidden()
    assert business_requests == [], business_requests

    page.unroute('**/api/health')
    page.locator('#searchEntry [data-act="entry-retry"]').click()
    ready(page)
    expect(page.locator('#entryTitle')).to_have_text('把文献带进 Colophon')
    assert business_requests, 'retry did not resume business startup'
    recording = False
    print('Entry: revision mismatch blocks business startup and retry recovers')


def check_search_ui(page):
    open_entry(page)
    expect(page.locator('#entryTitle')).to_have_text('文献检索')
    expect(page.locator('#searchEntry .entry-description')).to_contain_text('主题标签')
    expect(page.locator('.entry-browse-link')).to_be_visible()
    expect(page.locator('.topacts .organize-btn')).to_be_visible()
    # Keyword and tag conditions are one panel; its fixed footer owns submit.
    hero = page.locator('#searchEntry [data-shared="search-field"]')
    expect(hero).to_have_attribute('data-variant', 'hero')
    expect(hero.locator('.search-field-icon svg')).to_have_count(1)
    expect(hero.locator('button')).to_have_count(0)
    expect(page.locator('.entry-query-panel #entryKeyword')).to_be_visible()
    expect(page.locator('.entry-query-panel #entryTagFilter')).to_be_visible()
    expect(page.locator('.entry-submit-bar .entry-submit')).to_be_visible()
    expect(page.locator('.entry-total')).to_have_count(0)
    entry_field_box = page.locator('#entryKeyword').bounding_box()
    topbar_box = page.locator('.topbar').bounding_box()
    assert entry_field_box and topbar_box
    assert entry_field_box['y'] > topbar_box['y'] + topbar_box['height'], (entry_field_box, topbar_box)
    submit = page.locator('.entry-submit')
    expect(submit).to_be_disabled()
    expect(page.locator('#entryMatchSummary')).to_contain_text('输入关键词或选择标签')
    page.locator('#entryKeyword').fill('   ')
    expect(submit).to_be_disabled()
    page.locator('#entryKeyword').fill('draft only')
    expect(submit).to_be_enabled()
    expect(page.locator('#entryMatchSummary')).to_contain_text('0')
    expect(page.locator('#search')).to_have_value('')
    page.locator('.entry-clear').click()
    expect(page.locator('#entryKeyword')).to_have_value('')
    expect(submit).to_be_disabled()
    expect(page.locator('#entryMatchSummary')).to_contain_text('输入关键词或选择标签')

    card = page.locator('#entryTagResults .group-card')
    expect(card).to_have_count(1)
    expect(card).to_have_attribute('data-shared', 'tag-group')
    expect(card).to_have_attribute('data-variant', 'wide')
    expect(card).to_have_attribute('data-count-mode', 'absolute')
    # The topic card keeps the group colour on its marker and a neutral border.
    expect(card).to_have_css('border-top-style', 'solid')
    expect(card).to_have_css('border-top-color', 'rgb(232, 229, 220)')
    expect(card).to_have_css('--gc', '#336699')
    expect(card).to_have_css('border-radius', '10px')
    group_id = card.get_attribute('data-shared-id')
    assert group_id
    expect(page.locator('#entryTagResults .entry-tag-group')).to_have_count(0)
    expect(page.locator('#entryTagResults #entryTray')).to_have_count(0)
    expect(page.locator('#entryTray .group-card')).to_have_count(0)

    page.locator('#entryTagFilter').fill('Shared')
    expect(card).to_have_attribute('data-shared-id', group_id)
    shared = page.locator('[data-act="entry-tag"]').filter(has_text='Shared tag')
    shared_id = tag_id(page, 'Shared tag')
    expect(shared).to_contain_text('Shared tag')
    expect(shared.locator('.tag-count')).to_have_text('3')
    expect(shared).to_have_attribute('data-shared', 'tag')
    expect(shared).to_have_attribute('data-shared-id', shared_id)
    expect(shared).to_have_css('height', '29px')
    exclude = page.locator(
        f'.group-card-options .tag-controls:has([data-id="{shared_id}"]) [data-act="entry-exclude-tag"]')
    expect(exclude).to_have_css('height', '24px')
    expect(exclude).to_have_css('width', '24px')
    expect(shared).to_have_attribute('data-variant', 'wide')
    page.locator('#entryKeyword').fill('Alpha')
    expect(page.locator('#entryMatchSummary')).to_contain_text('2')
    shared.click()
    expect(page.locator('#entryMatchSummary')).to_contain_text('2')
    expect(page.locator('#entryTray')).to_contain_text('Shared tag')
    expect(page.locator('#entryTray .tag-chip')).to_have_attribute('data-shared-id', shared_id)
    expect(shared).to_have_attribute('aria-pressed', 'true')
    exclude.click()
    expect(exclude).to_have_attribute('aria-pressed', 'true')
    expect(shared).to_have_attribute('data-selection', 'exclude')
    expect(page.locator('#entryMatchSummary')).to_contain_text('0')
    exclude.click()
    expect(exclude).to_have_attribute('aria-pressed', 'false')
    expect(shared).to_have_attribute('data-selection', '')
    expect(page.locator('#entryMatchSummary')).to_contain_text('2')
    shared.click()
    expect(shared).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('#entryMatchSummary')).to_contain_text('2')
    page.locator('#entryTagFilter').fill('')
    expect(page.locator('[data-act="entry-tag"]').filter(has_text='Alpha tag').locator('.tag-count')).to_have_text('2')
    page.locator('#entryTagFilter').fill('Alpha')
    expect(page.locator('#entryTagResults .entry-tag-option')).to_have_count(1)
    expect(page.locator('#entryTray')).to_contain_text('Shared tag')
    page.locator('[data-act="entry-remove-tag"]').filter(has_text='Shared tag').click()
    expect(page.locator('#entryTray')).to_be_hidden()
    expect(page.locator('#entryMatchSummary')).to_contain_text('2')
    page.locator('#entryTagFilter').fill('Alpha tag')
    page.locator('#entryTagFilter').press('Enter')
    expect(page.locator('#entryTray')).to_contain_text('Alpha tag')
    expect(page.locator('#entryMatchSummary')).to_contain_text('2')
    page.locator('.entry-clear').click()
    expect(page.locator('#entryKeyword')).to_have_value('')
    expect(page.locator('#entryTagFilter')).to_have_value('')
    expect(page.locator('#entryTray')).to_be_hidden()
    expect(submit).to_be_disabled()
    page.locator('#entryTagFilter').fill('')
    beta_id = tag_id(page, 'Beta tag')
    beta_exclude = page.locator(f'[data-act="entry-exclude-tag"][data-id="{beta_id}"]')
    beta_exclude.click()
    expect(beta_exclude).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('#entryTray')).to_contain_text('排除')
    expect(page.locator('#entryTray')).to_contain_text('− Beta tag')
    beta_exclude.click()
    expect(beta_exclude).to_have_attribute('aria-pressed', 'false')
    expect(page.locator('#entryTray')).to_be_hidden()

    expect(page.locator('#entryTagResults .entry-tag-option')).to_have_count(80)
    more = action(page, 'entry-more')
    more.click()
    expect(page.locator('#entryTagResults .entry-tag-option')).to_have_count(88)
    expect(more).to_be_hidden()

    page.locator('#entryTitle').focus()
    page.keyboard.press('/')
    expect(page.locator('#entryKeyword')).to_be_focused()
    page.locator('#entryKeyword').fill('Alpha')
    cdp = page.context.new_cdp_session(page)
    try:
        cdp.send('Input.imeSetComposition', {'text': 'zhongwen', 'selectionStart': 8, 'selectionEnd': 8})
        page.locator('#entryKeyword').dispatch_event('keydown', {'key': 'Enter', 'code': 'Enter', 'isComposing': True})
        expect(page.locator('#searchEntry')).to_be_visible()
    finally:
        cdp.detach()
    page.locator('#entryKeyword').fill('Alpha')
    page.locator('#entryKeyword').press('Enter')
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    expect(page.locator('#searchEntry')).to_be_hidden()
    compact = page.locator('.topbar [data-shared="search-field"]')
    expect(compact).to_have_attribute('data-variant', 'compact')
    expect(compact.locator('.search-field-icon svg')).to_have_count(1)
    expect(compact.locator('button')).to_have_count(0)
    expect(compact.locator('.search-field-shortcut')).to_have_text('/')
    post_box = page.locator('#search').bounding_box()
    assert post_box and post_box['y'] < entry_field_box['y'], (entry_field_box, post_box)
    page.locator('#search').evaluate("el => el.dataset.instance = 'original'")
    page.locator('#search').fill('Beta')
    expect(page.locator('#papers .paper')).to_have_count(2)
    expect(page.locator('#search')).to_have_attribute('data-instance', 'original')
    page.locator('#resultsTitle').focus()
    page.keyboard.press('/')
    expect(page.locator('#search')).to_be_focused()
    print('Entry: draft isolation, counts, tag filter/tray, render limit, shortcuts and IME passed')


def check_lifecycle(page, controller):
    controller['restart']()
    open_entry(page)
    page.reload()
    ready(page)
    expect(page.locator('#searchEntry')).to_be_visible()
    first = startup_id(page)
    submit_entry(page, 'Alpha')
    page.reload()
    ready(page)
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#app')).to_be_visible()
    expect(page.locator('#papers .paper')).to_have_count(5)
    expect(page.locator('#rail-library')).to_have_attribute('aria-current', 'page')

    page.route('**/api/items', lambda route: route.fulfill(status=503), times=1)
    page.reload()
    ready(page)
    expect(page.locator('#entryTitle')).to_have_text('暂时连不上本地服务')
    with page.expect_response('**/api/items') as response:
        page.locator('#searchEntry [data-act="entry-retry"]').click()
    assert response.value.ok
    ready(page)
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    expect(page.locator('#resultsTitle')).to_be_visible()

    controller['restart']()
    assert startup_id(page) != first
    open_entry(page)
    expect(page.locator('#entryKeyword')).to_have_value('')
    expect(page.locator('#entryTray')).to_be_hidden()
    submit_entry(page, 'Alpha')
    print('Entry: unsubmitted reload, consumed reload and real server restart passed')


def check_collection_navigation(page):
    page.locator('.brand').click()
    page.locator('.entry-browse-link').click()
    expect(page.locator('#resultsTitle')).to_be_focused()
    expect(page.locator('#papers .paper')).to_have_count(5)
    page.reload()
    ready(page)
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#navLibraryCount')).to_have_text('5')
    expect(page.locator('#railTaggedCount')).to_have_text('3')
    expect(page.locator('#railPendingCount')).to_have_text('2')
    row = page.locator('#papers .paper').filter(has_text='Untagged paper')
    star = row.locator('.paper-star')
    with page.expect_response(lambda r: r.request.method == 'PATCH' and '/api/items/' in r.url):
        star.click()
    page.locator('#rail-starred').click()
    expect(page.locator('#papers .paper')).to_have_count(1)
    expect(star).to_have_attribute('aria-pressed', 'true')
    page.locator('#rail-organize').click()
    page.locator('#rail-organize').click()
    expect(page.locator('#organizeTitle')).to_be_visible()
    page.locator('.organize-btn').click()
    expect(page.locator('#rail-starred')).to_have_attribute('aria-current', 'page')
    with page.expect_response(lambda r: r.request.method == 'PATCH' and '/api/items/' in r.url):
        star.click()
    expect(page.locator('#railStarCount')).to_have_text('0')
    expect(page.locator('#papers')).to_contain_text('还没有星标文献')
    page.locator('#rail-tagged').click()
    expect(page.locator('#papers .paper')).to_have_count(3)
    print('Collection: browse, reload, star an untagged item, queue return and tagged scope passed')


def check_organize_deep_link(page):
    page.goto('/#organize')
    ready(page)
    # A direct organize destination is the existing workspace, not an entry mode.
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#organizeTitle')).to_be_visible()
    page.reload()
    ready(page)
    expect(page.locator('#searchEntry')).to_be_hidden()
    page.goto('/')
    ready(page)
    expect(page.locator('#searchEntry')).to_be_hidden()
    print('Entry: #organize deep link skips and consumes the startup entry')


def check_submissions(browser, base_url):
    cases = [
        ('keyword', 'Alpha', (), {'Alpha paper', 'Alpha Beta paper'}),
        ('tag', '', ('Alpha tag',), {'Alpha paper', 'Alpha Beta paper'}),
        ('and', 'Beta', ('Alpha tag',), {'Alpha Beta paper'}),
        ('exclude', '', (), {'Alpha paper'}, ('Beta tag',)),
    ]
    for case in cases:
        name, keyword, tags, expected = case[:4]
        exclude_tags = case[4] if len(case) > 4 else ()
        with browser.new_context(base_url=base_url) as context:
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            open_entry(page)
            ids = [tag_id(page, name) for name in tags]
            exclude_ids = [tag_id(page, tag) for tag in exclude_tags]
            submit_entry(page, keyword, ids, exclude_ids)
            titles = {paper['id']: paper['title'] for paper in items(page)}
            actual = {titles[paper_id] for paper_id in page.locator('#papers .paper').evaluate_all(
                'els => els.map(el => el.dataset.id)')}
            assert actual == expected, (name, actual, expected)
            expect(page.locator('#search')).to_have_value(keyword)
            alpha_id = tag_id(page, 'Alpha tag')
            expect(page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{alpha_id}"]')).to_have_attribute(
                'aria-pressed', str('Alpha tag' in tags).lower())
            for excluded_id in exclude_ids:
                expect(page.locator(f'#filterzone [data-act="tag-exclude"][data-id="{excluded_id}"]')).to_have_attribute(
                    'aria-pressed', 'true')
            expect(page.locator('#tagTray')).to_have_count(0)
            selected_ids = [*ids, *exclude_ids]
            for selected_id in selected_ids:
                workspace_option = page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{selected_id}"]')
                expect(workspace_option).to_have_attribute('data-shared-id', selected_id)
                expect(workspace_option).to_have_css('height', '30px')
            if selected_ids:
                first_id = selected_ids[0]
                toggle = page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{first_id}"]')
                toggle.click()
                expect(toggle).to_be_focused()
                # Clicking an excluded option moves it to include; clicking an
                # included option clears it. Both paths must restore focus.
                expect(toggle).to_have_attribute('aria-pressed', str(first_id in exclude_ids).lower())
                toggle.click()
                expect(toggle).to_be_focused()
                expect(toggle).to_have_attribute('aria-pressed', str(first_id not in exclude_ids).lower())
            # Empty conditions remain legal inside the established homepage.
            page.locator('#search').fill('')
            for selected_id in ids:
                toggle = page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{selected_id}"]')
                if toggle.get_attribute('aria-pressed') == 'true':
                    toggle.click()
            for excluded_id in exclude_ids:
                toggle = page.locator(f'#filterzone [data-act="tag-exclude"][data-id="{excluded_id}"]')
                if toggle.get_attribute('aria-pressed') == 'true':
                    toggle.click()
            expect(page.locator('#papers .paper')).to_have_count(3)
            assert not errors, errors
            print(f'Entry submission: {name} passed')


def check_selected_tag_handoff(page, controller):
    controller['restart']()
    open_entry(page)
    included_id = tag_id(page, 'Extra tag 00')
    excluded_id = tag_id(page, 'Beta tag')
    page.locator(f'[data-act="entry-tag"][data-id="{included_id}"]').click()
    page.locator(f'[data-act="entry-exclude-tag"][data-id="{excluded_id}"]').click()
    expect(page.locator('#entryTray .tag-chip')).to_have_count(2)
    page.evaluate('''() => {
      window.tagSamples = [];
      const original = Element.prototype.animate;
      Element.prototype.animate = function(...args) {
        const animation = original.apply(this, args);
        if (this.hasAttribute('data-shared-tag-clone')) window.tagSamples.push({
          id:this.dataset.sharedTagClone,
          selection:this.dataset.selection,
          duration:args[1].duration,
          controls:this.querySelectorAll('button,input,select,textarea,a,[id],[tabindex],[data-act]').length,
          sourceText:this.querySelector('.shared-tag-source-content').textContent,
          targetText:this.querySelector('.shared-tag-target-content').textContent,
          sourceVisibility:getComputedStyle(document.querySelector(`#entryTray [data-shared-id="${this.dataset.sharedTagClone}"]`)).visibility,
          targetVisibility:getComputedStyle(document.querySelector(`#filterzone [data-shared-id="${this.dataset.sharedTagClone}"]`)).visibility,
        });
        return animation;
      };
    }''')
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    samples = page.evaluate('window.tagSamples')
    assert [sample['id'] for sample in samples] == [included_id, excluded_id], samples
    assert [sample['selection'] for sample in samples] == ['include', 'exclude'], samples
    assert all(sample['duration'] == 900 and sample['controls'] == 0 for sample in samples), samples
    assert all(sample['sourceVisibility'] == sample['targetVisibility'] == 'hidden' for sample in samples), samples
    assert samples[1]['sourceText'].startswith('− Beta') and samples[1]['targetText'].startswith('Beta'), samples
    card = page.locator('#filterzone .group-card').filter(has=page.locator(f'[data-shared-id="{included_id}"]'))
    expect(card).to_have_attribute('data-expanded', 'true')
    included = page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{included_id}"]')
    excluded = page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{excluded_id}"]')
    expect(included).to_have_attribute('data-selection', 'include')
    expect(excluded).to_have_attribute('data-selection', 'exclude')
    expect(page.locator(f'#filterzone [data-act="tag-exclude"][data-id="{excluded_id}"]')).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('[data-shared-transition-layer]')).to_have_count(0)
    assert page.evaluate("document.querySelector('#app').inert") is False
    print('Entry: selected include/exclude tags relocate into an expanded workspace group')


def check_many_groups_handoff_geometry(page, controller):
    seed_many_groups(page)
    controller['restart']()
    open_entry(page)
    tree = page.request.get('/api/tags').json()
    expect(page.locator('[data-act="entry-tag"]')).to_have_count(80)
    page.locator('.entry-more').click()
    expect(page.locator('[data-act="entry-tag"]')).to_have_count(96)
    selected = [tag_id(page, 'Many tag 6'), tag_id(page, 'Many unfiled')]
    selected_group = next(group['id'] for group in tree['groups'] if group['name'] == 'Many group 6')
    for selected_id in selected:
        page.locator(f'[data-act="entry-tag"][data-id="{selected_id}"]').click()
    source = page.evaluate('''async () => {
        const transition = await import('/static/ui/shared-transition.mjs');
        const visible = (root, selector) => transition.captureSharedRects(root, selector)
            .filter(item => item.visible).map(item => item.id);
        return {
            groups:visible(document.querySelector('#searchEntry'), transition.GROUP_CARD_SELECTOR),
            tags:visible(document.querySelector('#entryTray'), transition.TAG_CHIP_SELECTOR),
            groupLimit:transition.MAX_REGULAR_GROUP_TRANSITIONS,
        };
    }''')
    geometry = page.evaluate('''async () => {
        document.querySelector('.entry-submit').click();
        await new Promise(resolve => {
          const waitForLayer = () => document.querySelector('[data-shared-transition-layer]')
            ? resolve() : requestAnimationFrame(waitForLayer);
          requestAnimationFrame(waitForLayer);
        });
        const layer = document.querySelector('[data-shared-transition-layer]');
        for (const animation of layer.getAnimations({subtree:true})) {
            animation.pause();
            animation.currentTime = animation.effect.getTiming().duration;
        }
        const box = element => {
            const rect = element.getBoundingClientRect();
            return {x:rect.x, y:rect.y, width:rect.width, height:rect.height};
        };
        // The workspace stays static after the cut; account for any transform
        // only if one is present, and compare against the final layout position.
        const targetBox = element => {
            const result = box(element);
            const matrix = new DOMMatrix(getComputedStyle(document.querySelector('#sidebar')).transform);
            result.x -= matrix.m41;
            return result;
        };
        const groups = [...layer.querySelectorAll('[data-shared-group-clone]')].map(clone => {
            const id = clone.dataset.sharedGroupClone;
            const target = document.querySelector(`#filterzone [data-shared="tag-group"][data-shared-id="${CSS.escape(id)}"]`);
            const content = layer.querySelector(`[data-shared-group-content="${CSS.escape(id)}"]`);
            return {id, shell:box(clone), target:targetBox(target),
                header:box(content.querySelector('.group-card-header')),
                targetHeader:targetBox(target.querySelector('.group-card-header')),
                contentVisibility:[...content.querySelectorAll('*')].map(element => ({
                    id:element.dataset.sharedId || null, visibility:getComputedStyle(element).visibility})),
                hiddenCopies:[...content.querySelectorAll('[data-shared="tag"]')]
                    .filter(element => getComputedStyle(element).visibility === 'hidden')
                    .map(element => element.dataset.sharedId)};
        });
        const tags = [...layer.querySelectorAll('[data-shared-tag-clone]')].map(clone => {
            const id = clone.dataset.sharedTagClone;
            const target = document.querySelector(`#filterzone [data-shared="tag"][data-shared-id="${CSS.escape(id)}"]`);
            return {id, name:box(clone.querySelector('.shared-tag-target-content .tag-name')),
                target:targetBox(target.querySelector('.tag-name')),
                visibility:[...clone.querySelectorAll('*')].map(element => getComputedStyle(element).visibility)};
        });
        return {groups, tags};
    }''')
    assert geometry['groups'], geometry
    # Only cards visible in the entry scroller are eligible; overflow groups must
    # not be pulled into the overlay merely to fill the six-card budget.
    clone_group_ids = {group['id'] for group in geometry['groups']}
    assert len(clone_group_ids) == len(geometry['groups']), geometry['groups']
    assert clone_group_ids.issubset(source['groups']), (clone_group_ids, source)
    regular = [group_id for group_id in source['groups'] if group_id != '@unfiled']
    budget = len(regular[:source['groupLimit']]) + int('@unfiled' in source['groups'])
    assert len(clone_group_ids) <= budget, (clone_group_ids, budget, source)
    assert set(source['tags']) == set(selected), (source, selected)
    for group in geometry['groups']:
        for key, target_key in (('shell', 'target'), ('header', 'targetHeader')):
            for axis in ('x', 'y', 'width', 'height'):
                assert abs(group[key][axis] - group[target_key][axis]) < 1, group
        assert all(item['visibility'] == 'visible' or item['id'] in selected for item in group['contentVisibility']), group
        assert set(group['hiddenCopies']).issubset(selected), group
    clone_tag_ids = {tag['id'] for tag in geometry['tags']}
    assert clone_tag_ids and clone_tag_ids.issubset(selected), (clone_tag_ids, selected)
    for tag in geometry['tags']:
        for axis in ('x', 'y', 'width', 'height'):
            assert abs(tag['name'][axis] - tag['target'][axis]) < 1, tag
        assert all(value == 'visible' for value in tag['visibility']), tag
    page.evaluate('''async () => {
        const layer = document.querySelector('[data-shared-transition-layer]');
        for (const animation of layer.getAnimations({subtree:true})) animation.finish();
        await new Promise(resolve => requestAnimationFrame(resolve));
    }''')
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    expect(page.locator('#groupsExpand')).to_have_attribute('aria-expanded', 'true')
    expect(page.locator('#filterzone .group-card')).to_have_count(9)
    for group_id in (selected_group, '@unfiled'):
        expect(page.locator(f'#filterzone [data-shared="tag-group"][data-shared-id="{group_id}"]')).to_have_attribute(
            'data-expanded', 'true')
    print('Entry: overflow and unfiled selections expand; real group/tag geometry lands without jumps')


def check_homepage_defaults(page, controller):
    controller['restart']()
    open_entry(page)
    beta_id = tag_id(page, 'Beta tag')
    page.locator('#entryKeyword').fill('new draft')
    expect(page.locator('#search')).to_have_value('')
    submit_entry(page, 'Beta', (beta_id,))
    expect(page.locator('#search')).to_have_value('Beta')
    expect(page.locator('#yearFrom')).to_have_value('')
    expect(page.locator('#yearIncludeUnknown')).to_be_checked()
    expect(page.locator('#tagJoinOr')).to_have_attribute('aria-pressed', 'false')
    assert page.locator('#filterzone [data-act="tag-exclude"][aria-pressed="true"]').count() == 0
    expect(page.locator('#papers .paper')).to_have_count(2)
    print('Entry: handoff keeps tagged scope, AND and default metadata filters')


def check_transition_and_focus(page, controller):
    # Each block below spends the one-time startup entry, so each needs its own
    # fresh server process to see the entry again.
    controller['restart']()
    page.goto('/')
    ready(page)
    page.locator('#entryKeyword').fill('Alpha')
    page.evaluate('''() => {
      window.transitionSamples = [];
      window.handoffStartedAt = performance.now();
      window.handoffFocusedAt = null;
      document.addEventListener('focusin', event => {
        if (event.target.id === 'resultsTitle') window.handoffFocusedAt = performance.now();
      });
      const original = Element.prototype.animate;
      Element.prototype.animate = function(...args) {
        const animation = original.apply(this, args);
        const entry = document.querySelector('#searchEntry');
        const overlay = document.querySelector('[data-shared-transition-layer]');
        const sample = {
          id:this.id || this.className,
          entryInert:entry.inert,
          entryHidden:entry.hidden,
          options:args[1] || {},
          frames:args[0],
        };
        if (overlay?.contains(this)) Object.assign(sample, {
          shared:true,
          cloneText:this.textContent,
          cloneControls:this.querySelectorAll('input,button,select,textarea,a,[tabindex]').length,
          sourceVisibility:getComputedStyle(document.querySelector('#searchEntry [data-shared="search-field"]')).visibility,
          targetVisibility:getComputedStyle(document.querySelector('#workspaceSearchSlot [data-shared="search-field"]')).visibility,
          targetValue:document.querySelector('#search').value,
          targetFontSize:getComputedStyle(document.querySelector('#search')).fontSize,
          targetHeight:getComputedStyle(document.querySelector('#search')).height,
          valueFrames:(this.matches('.shared-field-value') ? this : this.querySelector('.shared-field-value'))
            ?.getAnimations?.()[0]?.effect?.getKeyframes(),
          topbarInert:document.querySelector('.topbar').hasAttribute('inert'),
          overlayPointer:getComputedStyle(overlay).pointerEvents,
        });
        window.transitionSamples.push(sample);
        return animation;
      };
    }''')
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    samples = page.evaluate('window.transitionSamples')
    # Every animation starts while the entry is inert and still mounted, so the
    # handoff cannot be interrupted and no focus lands in a half-moved page.
    assert len(samples) > 0, samples
    assert all(sample['entryInert'] for sample in samples), samples
    shared = [sample for sample in samples if sample.get('shared')]
    fields = [sample for sample in shared if sample['id'] == 'search-field']
    assert fields, shared
    field = fields[0]
    assert field['topbarInert'] is True, field
    # The central hero field settles into the compact workspace field without
    # changing height or carrying the entry submit action into the topbar.
    value_sample = next(sample for sample in shared if sample.get('valueFrames'))
    value_last = value_sample['valueFrames'][-1]
    assert value_last['fontSize'] == '12.5px' and 'height' not in value_last, value_sample
    assert 'paddingInlineEnd' not in value_sample['valueFrames'][0] and 'paddingInlineEnd' not in value_last, value_sample
    assert field['frames'][0]['transform'] != field['frames'][-1]['transform'], field
    assert field['frames'][0]['width'] != field['frames'][-1]['width'], field
    assert field['id'] == 'search-field', field
    assert field['cloneControls'] == 0 and 'Alpha' in field['cloneText'], field
    assert field['sourceVisibility'] == field['targetVisibility'] == 'hidden', field
    assert field['targetValue'] == 'Alpha' and field['overlayPointer'] == 'none', field
    assert field['options']['duration'] == 900, field
    assert field['options']['easing'] == 'cubic-bezier(.45,0,.55,1)', field
    assert [frame['width'] for frame in field['frames']][-1].endswith('px'), field
    assert all('scale' not in frame['transform'] for frame in field['frames']), field
    assert page.locator('#searchEntry [data-shared="search-field"]').count() == 0
    expect(page.locator('#search')).to_have_value('Alpha')
    # The shared motion itself lasts 0.9s; the entry and its tag grid leave
    # before landing, and the finished workspace is revealed during the flight
    # without an entrance afterwards.
    latest = max(sample['options'].get('delay', 0) + sample['options'].get('duration', 0) for sample in samples)
    assert 850 <= latest <= 1000, latest
    focused_after = page.evaluate('window.handoffFocusedAt - window.handoffStartedAt')
    assert 900 <= focused_after <= 3000, focused_after
    assert page.evaluate("document.querySelector('#searchEntry').inert") is False
    assert page.locator('#searchEntry').is_hidden()
    expect(page.locator('[data-shared-transition-layer]')).to_have_count(0)

    # Cancelling the overlay still completes the real workspace handoff and
    # restores both real fields, inert state and result-title focus.
    controller['restart']()
    page.goto('/')
    ready(page)
    page.evaluate("async () => { window.sharedLayer = await import('/static/ui/shared-transition.mjs'); }")
    page.locator('#entryKeyword').fill('Alpha')
    page.locator('.entry-submit').click()
    page.evaluate('window.sharedLayer.finishSharedTransition()')
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('[data-shared-transition-layer]')).to_have_count(0)
    expect(page.locator('.topbar [data-shared="search-field"]')).to_be_visible()
    expect(page.locator('#search')).to_have_value('Alpha')
    assert page.evaluate("document.querySelector('#app').inert") is False

    # The entry stays fully opaque while readable copy leaves; the tag grid then
    # exits before the empty sheet fades, so the workspace never double-exposes.
    # A fresh server process is needed because the startup entry is one-time.
    controller['restart']()
    page.goto('/')
    ready(page)
    page.locator('#entryKeyword').fill('Alpha')
    page.evaluate('''() => {
      window.opacitySamples = [];
      const entry = document.querySelector('#searchEntry');
      const sidebar = document.querySelector('#sidebar');
      const papers = document.querySelector('#papers');
      const t0 = performance.now();
      const tick = () => {
        const field = document.querySelector('#searchEntry [data-shared="search-field"]');
        window.opacitySamples.push({
          t:performance.now() - t0,
          entry:+getComputedStyle(entry).opacity,
          entryHidden:entry.hidden,
          entryField:field ? getComputedStyle(field).visibility : 'absent',
          overlay:Boolean(document.querySelector('[data-shared-transition-layer]')),
          sidebar:+getComputedStyle(sidebar).opacity,
          papers:+getComputedStyle(papers).opacity,
        });
        if (window.opacitySamples.length < 240) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }''')
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    opacity_samples = page.evaluate('window.opacitySamples')
    # Readable entry copy is gone before the sheet fades: no double exposure.
    clearing = [s for s in opacity_samples if 40 < s['t'] < 400]
    assert clearing, opacity_samples
    assert all(s['entry'] == 1 and not s['entryHidden'] for s in clearing), clearing
    # The empty sheet fades while the shared components are still flying, so the
    # workspace is revealed around them instead of swapped in after landing.
    assert any(0 < s['entry'] < 1 for s in opacity_samples), opacity_samples
    assert any(s['entryHidden'] and s['overlay'] for s in opacity_samples), opacity_samples
    # Regression: the old cut removed the overlay first, restored the entry's
    # field and left the entry mounted for a frame, which flashed the search box
    # back before the list page appeared.
    assert not any(not s['entryHidden'] and not s['overlay'] and s['t'] > 1000 for s in opacity_samples), opacity_samples
    assert not any(not s['overlay'] and not s['entryHidden'] and s['t'] > 1000 for s in opacity_samples), opacity_samples
    # The workspace is complete underneath from the moment the entry leaves.
    cut_frames = [s for s in opacity_samples if s['entryHidden']]
    assert cut_frames, opacity_samples
    first_cut = cut_frames[0]
    assert first_cut['sidebar'] > 0.95, first_cut
    assert first_cut['papers'] > 0.95, first_cut
    assert all(s['sidebar'] > 0.95 and s['papers'] > 0.95 for s in cut_frames), cut_frames

    controller = page.context.browser.new_context(base_url=page.url, reduced_motion='reduce')
    try:
        reduced = controller.new_page()
        open_entry(reduced)
        reduced.evaluate('''() => {
          window.transitionSamples = [];
          const nativeAnimate = Element.prototype.animate;
          Element.prototype.animate = function(...args) {
            window.transitionSamples.push({
              id:this.id || this.className,
              frames:args[0],
              options:args[1],
            });
            return nativeAnimate.apply(this, args);
          };
        }''')
        reduced.locator('#entryKeyword').fill('Alpha')
        reduced.locator('.entry-submit').click()
        expect(reduced.locator('#resultsTitle')).to_be_focused(timeout=10000)
        samples = reduced.evaluate('window.transitionSamples')
        assert samples == [], samples
        expect(reduced.locator('[data-shared-transition-layer]')).to_have_count(0)
        expect(reduced.locator('.topbar [data-shared="search-field"]')).to_be_visible()
        assert reduced.evaluate("document.querySelector('#app').inert") is False
    finally:
        controller.close()

    opener = page.locator('header [data-act="open-settings"]')
    opener.click()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    expect(page.locator('#resultsTitle')).to_be_visible()
    print('Entry: inert handoff, opaque surface, reduced motion and settings focus passed')


def check_identity_and_group_fallbacks(page, controller):
    # Rename through the real API, then reload: the draft and transition must use
    # the unchanged ID, never the old or new display name as identity.
    alpha_id = tag_id(page, 'Alpha tag')
    preview = page.request.post(f'/api/tags/{alpha_id}/rename/preview', data={'name': 'Renamed Alpha'})
    assert preview.ok, preview.text()
    renamed = page.request.patch(f'/api/tags/{alpha_id}/rename',
                                 data={'name': 'Renamed Alpha', 'token': preview.json()['token']})
    assert renamed.ok, renamed.text()
    controller['restart']()
    open_entry(page)
    page.locator('#entryTagFilter').fill('Renamed')
    option = page.locator(f'[data-act="entry-tag"][data-id="{alpha_id}"]')
    expect(option).to_contain_text('Renamed Alpha')
    expect(option).to_have_attribute('data-shared-id', alpha_id)
    option.click()
    page.locator('#entryTagFilter').fill('')
    expect(page.locator(f'#entryTray [data-shared-id="{alpha_id}"]')).to_contain_text('Renamed Alpha')
    page.evaluate('''() => {
        window.renamedTagSamples = [];
        const original = Element.prototype.animate;
        Element.prototype.animate = function(...args) {
            const animation = original.apply(this, args);
            if (this.hasAttribute('data-shared-tag-clone')) window.renamedTagSamples.push({
                id:this.dataset.sharedTagClone,
                source:this.querySelector('.shared-tag-source-content').textContent,
                target:this.querySelector('.shared-tag-target-content').textContent,
            });
            return animation;
        };
    }''')
    submit_entry(page)
    samples = page.evaluate('window.renamedTagSamples')
    assert len(samples) == 1 and samples[0]['id'] == alpha_id, samples
    assert 'Renamed Alpha' in samples[0]['source'] and 'Renamed Alpha' in samples[0]['target'], samples
    expect(page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{alpha_id}"]')).to_have_attribute(
        'data-selection', 'include')
    expect(page.locator('#papers .paper')).to_have_count(2)
    assert page.locator('[data-shared-transition-layer]').count() == 0
    print('Entry: renamed tag keeps stable identity through the real handoff')

    # An empty filed group must not become a transition target. The sole
    # unfiled card remains a valid single-group handoff.
    import_layout(page, 'single-unfiled', [{'id': 'empty-group', 'name': 'Empty group'}],
                  [{'id': 'only-tag', 'name': 'Only tag', 'group_id': None}])
    controller['restart']()
    open_entry(page)
    expect(page.locator('#entryTagResults .group-card')).to_have_count(1)
    expect(page.locator('#entryTagResults .group-card')).to_have_attribute('data-shared-id', '@unfiled')
    only_tag_id = tag_id(page, 'Only tag')
    page.locator(f'[data-act="entry-tag"][data-id="{only_tag_id}"]').click()
    page.evaluate('''() => {
        window.groupSamples = [];
        const original = Element.prototype.animate;
        Element.prototype.animate = function(...args) {
            const animation = original.apply(this, args);
            if (this.hasAttribute('data-shared-group-clone')) window.groupSamples.push(this.dataset.sharedGroupClone);
            return animation;
        };
    }''')
    submit_entry(page)
    assert page.evaluate('window.groupSamples') == ['@unfiled']
    expect(page.locator('#filterzone [data-shared="tag-group"]')).to_have_count(1)
    expect(page.locator('#filterzone [data-shared="tag-group"]')).to_have_attribute('data-shared-id', '@unfiled')
    assert page.locator('[data-shared-transition-layer]').count() == 0
    print('Entry: empty filed group is omitted and single unfiled group has an explicit handoff')

    # No tagged papers select guidance, not a broken search transition.
    import_layout(page, 'no-groups', [], [])
    controller['restart']()
    open_entry(page)
    expect(page.locator('#entryTitle')).to_have_text('为文献添上第一个标签')
    expect(page.locator('[data-entry-form]')).to_have_count(0)
    page.locator('[data-act="entry-organize"]').click()
    expect(page.locator('#organizeTitle')).to_be_focused(timeout=10000)
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#app')).to_be_visible()
    assert page.locator('[data-shared-transition-layer]').count() == 0
    assert page.evaluate("document.querySelector('#app').inert") is False
    print('Entry: no groups falls back to organize with focus and cleanup intact')


def check_repeated_submit_and_animation_failures(page, files, controller):
    seed(page, files, suffix='-repeat')
    controller['restart']()
    open_entry(page)
    page.locator('#entryKeyword').fill('Alpha')
    page.evaluate('''() => {
        window.resultFocuses = 0;
        document.addEventListener('focusin', event => {
            if (event.target.id === 'resultsTitle') window.resultFocuses++;
        });
        const form = document.querySelector('[data-entry-form]');
        form.dispatchEvent(new Event('submit', {bubbles:true, cancelable:true}));
        form.dispatchEvent(new Event('submit', {bubbles:true, cancelable:true}));
        document.querySelector('#entryKeyword').dispatchEvent(new KeyboardEvent('keydown', {
            key:'Enter', code:'Enter', bubbles:true, cancelable:true,
        }));
    }''')
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    expect(page.locator('#searchEntry')).to_be_hidden()
    assert page.evaluate('window.resultFocuses') == 1
    expect(page.locator('#papers .paper')).to_have_count(2)
    assert page.locator('[data-shared-transition-layer]').count() == 0
    print('Entry: repeated DOM submit/Enter commits and focuses once')

    controller['restart']()
    open_entry(page)
    page.locator('#entryKeyword').fill('Alpha')
    page.evaluate('''() => {
        window.cancelledAnimations = 0;
        const original = Element.prototype.animate;
        Element.prototype.animate = function(...args) {
            const animation = original.apply(this, args);
            if (this.hasAttribute('data-shared-transition-layer') || this.closest('[data-shared-transition-layer]')) {
                animation.cancel();
                window.cancelledAnimations++;
            }
            return animation;
        };
    }''')
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    assert page.evaluate('window.cancelledAnimations') > 0
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('.topbar [data-shared="search-field"]')).to_be_visible()
    expect(page.locator('#search')).to_have_value('Alpha')
    assert page.locator('[data-shared-transition-layer]').count() == 0
    assert page.evaluate("document.querySelector('#app').inert") is False
    print('Entry: cancelled WAAPI animations settle to a usable focused workspace')

    controller['restart']()
    open_entry(page)
    page.locator('#entryKeyword').fill('Alpha')
    page.evaluate('''() => {
        window.animationFailures = 0;
        const original = Element.prototype.animate;
        window.restoreAnimate = () => { Element.prototype.animate = original; };
        Element.prototype.animate = function(...args) {
            if (this.matches('.entry-heading')) {
                window.animationFailures++;
                throw new Error('animation fixture failure');
            }
            return original.apply(this, args);
        };
    }''')
    page.locator('.entry-submit').click()
    expect(page.locator('#toast')).to_contain_text('进入工作区失败，请重试')
    expect(page.locator('#searchEntry')).to_be_visible()
    focus_state = page.evaluate('''() => ({
        active:document.activeElement?.id || document.activeElement?.tagName,
        activeFocus:document.activeElement?.dataset?.entryFocus || null,
        entryInert:document.querySelector('#searchEntry').inert,
        entryInertAttribute:document.querySelector('#searchEntry').hasAttribute('inert'),
        appHidden:document.querySelector('#app').hidden,
    })''')
    assert focus_state['activeFocus'] == 'submit', focus_state
    expect(page.locator('.entry-submit')).to_be_focused()
    expect(page.locator('#entryKeyword')).to_have_value('Alpha')
    expect(page.locator('.entry-submit')).to_be_enabled()
    assert page.evaluate('window.animationFailures') == 1
    assert page.locator('[data-shared-transition-layer]').count() == 0
    assert page.evaluate("document.querySelector('#searchEntry').inert") is False
    assert page.evaluate("document.querySelector('#app').inert") is False
    page.evaluate('window.restoreAnimate()')
    submit_entry(page)
    expect(page.locator('#papers .paper')).to_have_count(2)
    print('Entry: animation exception restores draft/focus and allows a successful retry')


def check_responsive(page, controller):
    controller['restart']()
    open_entry(page)
    for theme in ('light', 'dark'):
        page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
        for width in (320, 480, 620, 960, 1280):
            page.set_viewport_size({'width': width, 'height': 800})
            box = page.locator('#searchEntry .search-entry').bounding_box()
            assert box and box['width'] <= width + 1, (theme, width, box)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), (theme, width)
            scroller = page.locator('.entry-tag-scroll')
            metrics = scroller.evaluate('el => ({overflow:getComputedStyle(el).overflowY, height:el.clientHeight, scroll:el.scrollHeight})')
            assert metrics['overflow'] == 'auto' and metrics['height'] > 0 and metrics['scroll'] > metrics['height']
            scroller.evaluate('el => el.scrollTop = 120')
            page.locator('#entryTagFilter').fill('Extra')
            assert scroller.evaluate('el => el.scrollTop') == 120
            page.locator('#entryTagFilter').fill('')
    page.set_viewport_size({'width': 320, 'height': 480})
    footer = page.locator('.entry-submit-bar')
    footer.scroll_into_view_if_needed()
    expect(page.locator('.entry-submit')).to_be_visible()
    print('Entry: 320/480/620/960/1280px, both themes, no overflow and independent scrolling passed')


def check_resources(page, resources):
    for path in ('features/search/entry.mjs', 'features/search/entry-state.mjs', 'features/search/entry.css',
                 'features/search/workspace.mjs', 'ui/search-field.mjs', 'ui/search-field.css',
                 'ui/tag-option.mjs', 'ui/tag-option.css', 'ui/tag-chip.mjs', 'ui/tag-chip.css',
                 'ui/group-card.mjs', 'ui/group-card.css', 'ui/shared-transition.mjs'):
        assert path in resources, path
        status, mime = resources[path]
        assert status == 200, (path, status)
        assert ('javascript' in mime) if path.endswith('.mjs') else ('text/css' in mime), (path, mime)


def run(page, files, controller):
    resources = {}
    errors = []
    page.on('response', lambda response: resources.update({response.url.split('/static/')[-1]:
        (response.status, response.headers.get('content-type', ''))}) if '/static/' in response.url else None)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(10000)
    check_revision_mismatch(page)
    check_empty_and_offline(page)
    seed(page, files)
    check_search_ui(page)
    check_lifecycle(page, controller)
    check_collection_navigation(page)
    check_organize_deep_link(page)
    check_submissions(page.context.browser, page.url)
    check_selected_tag_handoff(page, controller)
    check_many_groups_handoff_geometry(page, controller)
    check_homepage_defaults(page, controller)
    check_transition_and_focus(page, controller)
    check_identity_and_group_fallbacks(page, controller)
    check_repeated_submit_and_animation_failures(page, files, controller)
    check_responsive(page, controller)
    check_resources(page, resources)
    assert not errors, errors
    print('Search entry browser regression passed with no page errors')


def main_phase7():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser-path')
    parser.add_argument('--temp-dir', type=Path)
    args = parser.parse_args()
    controller = {}
    main(run, phase=7, description=__doc__, args=args, server_controller=controller)


if __name__ == '__main__':
    main_phase7()
