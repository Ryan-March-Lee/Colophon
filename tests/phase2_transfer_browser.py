"""Run the phase 2 transfer checks in a browser against a temporary library."""

import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
from time import monotonic, sleep
from urllib.request import urlopen
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


repo = Path(__file__).resolve().parents[1]
fixtures = Path(__file__).with_name('fixtures') / 'frontend-refactor'


def action(page, name):
    return page.locator(f'#modal [data-act="{name}"]')


def items(page):
    return page.request.get('/api/items').json()['items']


def open_import(page, kind):
    page.locator('header [data-act="import"]').click()
    page.locator(f'[data-act="share-browse"][data-kind="{kind}"]').click()


def complete_entry_search(page, keyword=None):
    """Explicitly leave the startup entry; never bypass its real submit path."""
    entry = page.locator('#searchEntry')
    if entry.is_hidden():
        return
    expect(entry).to_be_visible()
    expect(page.locator('#entryKeyword')).to_be_visible()
    if page.locator('.entry-submit').is_disabled():
        if keyword is None:
            tagged = [paper for paper in items(page) if not paper.get('needsReview') and paper.get('topicIds')]
            assert tagged, 'Expected tagged fixtures for the startup search'
            words = [paper['title'].split() for paper in tagged]
            keyword = []
            for parts in zip(*words):
                if len(set(parts)) != 1:
                    break
                keyword.append(parts[0])
            keyword = ' '.join(keyword) or tagged[0]['title']
        page.locator('#entryKeyword').fill(keyword)
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused()
    expect(entry).to_be_hidden()


def enter_workspace(page, *, allow_empty=False):
    """Enter the existing search workspace through explicit UI actions."""
    entry = page.locator('#searchEntry')
    if not entry.is_hidden():
        organize = page.locator('#searchEntry [data-act="entry-organize"]')
        if page.locator('#entryKeyword').count():
            complete_entry_search(page)
        elif organize.count():
            organize.click()
        else:
            page.locator('header [data-act="toggle-workspace"]').click()
    if page.locator('#organizeTitle').is_visible():
        page.locator('header [data-act="toggle-workspace"]').click()
    if allow_empty and not page.locator('#resultsTitle').count():
        expect(page.locator('#organizeTitle')).to_be_visible()
        expect(page.locator('#papers')).to_contain_text('书库还是空的')
    else:
        expect(page.locator('#resultsTitle')).to_be_visible()
    page.locator('#search').fill('')


def reject_directory(page, directory):
    def matches(url):
        return '/api/fs/list?' in url and parse_qs(urlsplit(url).query).get('path') == [str(directory)]

    page.route(matches, lambda route: route.fulfill(status=404, json={'detail': 'Directory retry test'}), times=1)
    page.get_by_role('button', name='nested 文件夹').click()
    expect(page.locator('.impmessage')).to_have_text('Directory retry test')
    expect(page.locator('.importpath')).to_have_attribute('title', str(directory.parent))


def share_import_check(page, files):
    package = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    sample = package['items'][0]
    sample['doi'] = '10.1234/phase2-sample'
    sample['orgs'] = ['Fixture Organization']
    base = files / 'base.colophon.json'
    base.write_text(json.dumps(package), encoding='utf-8')
    conflict = dict(sample, doi='10.1234/phase2-conflicting', title='Conflicting fixture')
    fresh = dict(sample, id='phase2-fresh', doi='10.1234/phase2-fresh', title='Tagged transfer fixture', tag_ids=['fixture-tag'], note='Initial fixture note')
    package['items'] = [conflict, fresh]
    package['tags'] = [{'id': 'fixture-tag', 'name': 'Fixture tag', 'group_id': 'fixture-group'}]
    package['groups'] = [{'id': 'fixture-group', 'name': 'Fixture group'}]
    second = files / 'second.colophon.json'
    second.write_text(json.dumps(package), encoding='utf-8')
    bad = files / 'bad.colophon.json'
    bad.write_text('broken', encoding='utf-8')

    def pick(name):
        page.locator(f'label[title="{name}"] input').check()
        action(page, 'import-selected').click()

    opener = page.locator('header [data-act="import"]')
    before = len(items(page))
    open_import(page, 'share')
    page.get_by_role('button', name='Phase 2 fixtures', exact=True).click()
    expect(page.locator('[data-import-check][type="radio"]')).to_have_count(3)
    bad_file = page.locator(f'label[title="{bad.name}"] input')
    bad_file.check()
    reject_directory(page, files / 'nested')
    expect(bad_file).to_be_checked()
    with page.expect_response(lambda res: res.url.endswith('/api/share/import')) as rejected:
        action(page, 'import-selected').click()
    expect(page.locator('.impmessage')).to_have_text(rejected.value.json()['detail'])
    expect(bad_file).to_be_checked()
    pick(base.name)
    expect(page.locator('#shareTitle')).to_have_text('预览导入')
    assert len(items(page)) == before
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    assert len(items(page)) == before

    open_import(page, 'share')
    pick(base.name)
    action(page, 'share-commit').click()
    expect(page.locator('#toast')).not_to_contain_text('新增 1 篇')
    expect(page.locator('#importNotice')).to_be_visible()
    expect(page.locator('#importNotice')).to_contain_text('已导入 1 篇文献')
    expect(opener).to_be_focused()
    assert len(items(page)) == before + 1

    open_import(page, 'share')
    pick(second.name)
    expect(page.locator('.share-body')).to_contain_text('跳过冲突 1 篇')
    expect(page.locator('.share-conflicts')).to_contain_text('Conflicting fixture')
    expect(page.locator('.share-body')).to_contain_text('仅填充本地空笔记')
    package['items'][1]['abstract'] += ' Changed after preview.'
    second.write_text(json.dumps(package), encoding='utf-8')
    action(page, 'share-commit').click()
    expect(page.locator('.impmessage')).to_contain_text('请重新预览')
    expect(action(page, 'share-commit')).to_be_disabled()
    assert len(items(page)) == before + 1
    action(page, 'share-repreview').click()
    expect(action(page, 'share-commit')).to_be_enabled()
    action(page, 'share-commit').click()
    expect(page.locator('#toast')).not_to_contain_text('分享包已导入')
    expect(page.locator('#toast')).to_contain_text('跳过冲突 1 篇')
    expect(page.locator('#importNotice')).to_contain_text('已导入 1 篇文献')
    expect(opener).to_be_focused()
    expect(page.locator('#papers')).to_contain_text('Tagged transfer fixture')
    assert len(items(page)) == before + 2
    print('Share import: single-file selection, bad file, cancel, conflict, token invalidation, retry, refresh, and focus passed')


def share_export_check(page):
    page.locator('#rail-tagged').click()
    opener = page.locator('header [data-act="export-share"]')
    paper = next(item for item in items(page) if item['title'] == 'Tagged transfer fixture')
    main_search = page.locator('#search')
    main_search.fill('Tagged transfer')
    page.locator('#sort').select_option('year-asc')
    page.locator('#advancedFilters summary').click()
    page.locator('#yearIncludeUnknown').uncheck()
    page.locator('#yearFrom').fill(str(paper['year'] - 1))
    page.locator('#yearTo').fill(str(paper['year']))
    page.locator('#tagJoinOr').click()

    opener.click()
    expect(page.locator('#shareSearch')).to_be_focused()
    action(page, 'share-close').focus()
    page.keyboard.press('Shift+Tab')
    expect(page.locator('#shareResults input')).to_be_focused()
    expect(page.locator('#shareSearch')).to_have_value('Tagged transfer')
    expect(page.locator('#shareScope')).to_have_value('tagged')
    expect(page.locator('#shareSort')).to_have_value('year-asc')
    expect(page.locator('#shareTagJoin')).to_have_value('or')
    expect(page.locator('[data-share-option="unknown"]')).not_to_be_checked()
    expect(page.locator('#shareResultCount')).to_have_text('1 篇结果')
    page.locator('.share-filter summary').first.click()
    start, end = page.locator('#shareYearFrom'), page.locator('#shareYearTo')
    year_count = page.locator('[data-share-count="@year"]')
    expect(start).to_have_value(str(paper['year'] - 1))
    expect(end).to_have_value(str(paper['year']))
    expect(year_count).to_have_text('2')  # Range plus excluded unknown years.
    end.fill(str(paper['year'] - 1))
    expect(page.locator('#shareResultCount')).to_have_text('0 篇结果')
    for invalid in ('', '10000', '-1', '2000.5', str(paper['year'] - 2)):
        end.fill(invalid)
        expect(year_count).to_have_text('1')
        expect(page.locator('#shareResultCount')).to_have_text('1 篇结果')
    page.locator('#shareSearch').focus()
    page.locator('#shareResults input').check()
    page.locator('#shareSearch').fill('does not match anything')
    expect(page.locator('#shareCount')).to_contain_text('1 篇不在当前结果')
    action(page, 'share-reset').click()
    expect(page.locator('#shareSearch')).to_have_value('')
    expect(page.locator('#shareTagJoin')).to_have_value('and')
    expect(page.locator('[data-share-option="unknown"]')).to_be_checked()
    expect(page.locator('#shareResults input')).to_be_checked()

    # Re-render the workspace through the actual history handler while the panel is open.
    page.evaluate("history.pushState({organizeQueue: 'review'}, '', '#organize'); window.dispatchEvent(new PopStateEvent('popstate'))")
    expect(page.locator('#queue-review')).to_be_visible()
    expect(page.locator('#shareScope')).to_have_value('tagged')
    expect(page.locator('#shareResults input')).to_be_checked()
    page.go_back()
    expect(page.locator('#sort')).to_be_visible()

    action(page, 'share-confirm').click()
    expect(page.locator('#shareGroups')).not_to_be_checked()
    expect(page.locator('#shareNotes')).not_to_be_checked()
    action(page, 'share-back').click()
    expect(page.locator('#shareResults input')).to_be_checked()
    action(page, 'share-confirm').click()
    page.locator('#shareGroups').check()
    page.locator('#shareNotes').check()
    held = []
    page.route('**/api/share/export', lambda route: held.append(route), times=1)
    action(page, 'share-download').click()
    expect(action(page, 'share-close')).to_be_disabled()
    for key in ('Tab', 'Shift+Tab'):
        page.keyboard.press(key)
        expect(page.locator('#modal .import-card')).to_be_focused()
    page.keyboard.press('Escape')
    expect(page.locator('#shareTitle')).to_have_text('确认导出分享包')
    request = held.pop()
    assert request.request.post_data_json == {'item_ids': [paper['id']], 'groups': True, 'notes': True}
    request.fulfill(status=503, json={'detail': 'Export retry test'})
    expect(page.locator('.impmessage')).to_contain_text('导出失败：Export retry test')
    expect(page.locator('#shareGroups')).to_be_checked()
    expect(page.locator('#shareNotes')).to_be_checked()
    with page.expect_download() as downloaded:
        action(page, 'share-download').click()
    download = downloaded.value
    expect(opener).to_be_focused()
    assert download.suggested_filename.startswith('Colophon-文献分享包-') and download.suggested_filename.endswith('.colophon.json')
    payload = json.loads(download.path().read_text(encoding='utf-8'))
    assert [item['title'] for item in payload['items']] == [paper['title']]
    assert payload['items'][0]['note'] == 'Initial fixture note'
    assert [group['name'] for group in payload['groups']] == ['Fixture group']
    assert 'starred' not in payload['items'][0]
    download.delete()
    expect(main_search).to_have_value('Tagged transfer')
    expect(page.locator('#sort')).to_have_value('year-asc')
    expect(page.locator('#tagJoinOr')).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('#yearIncludeUnknown')).not_to_be_checked()
    expect(page.locator('#yearFrom')).to_have_value(str(paper['year'] - 1))
    expect(page.locator('#yearTo')).to_have_value(str(paper['year']))

    page.locator('[data-act="toggle-workspace"]').click()
    page.locator('#queue-review').click()
    main_search.fill('two')
    expect(page.locator('#papers .paper')).to_have_count(1)
    opener.click()
    expect(page.locator('#shareScope')).to_have_value('review')
    expect(page.locator('#shareSearch')).to_have_value('two')
    expect(page.locator('#shareResults input')).to_have_count(1)
    expect(page.locator('#shareResults')).to_contain_text('two')
    action(page, 'share-all').click()
    action(page, 'share-confirm').click()
    with page.expect_download() as downloaded:
        action(page, 'share-download').click()
    assert 'note' not in json.loads(downloaded.value.path().read_text(encoding='utf-8'))['items'][0]
    assert 'groups' not in json.loads(downloaded.value.path().read_text(encoding='utf-8'))
    downloaded.value.delete()
    expect(opener).to_be_focused()
    page.locator('#queue-untagged').click()
    main_search.fill('Frontend refactor')
    opener.click()
    expect(page.locator('#shareScope')).to_have_value('untagged')
    expect(page.locator('#shareResults')).to_contain_text('Frontend refactor sample paper')
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    print('Share export: search and both queues, isolated draft, selections, focus, retry, options and actual downloads passed')


def export_order_check(page):
    # Use deterministic row order, a year tie and an unknown year in each scope.
    sample = items(page)[0]
    fixture_items = [
        dict(sample, id=f'{scope}-{index}', title=f'Order fixture {scope} {index}', year=year,
             needsReview=scope == 'review', topicIds=['order-tag'] if scope == 'tagged' else [],
             tags={**sample['tags'], 'topic': ['Order tag'] if scope == 'tagged' else []})
        for scope in ('review', 'untagged', 'tagged')
        for index, year in enumerate((None, 2001, 2024, 2001))
    ]
    page.route('**/api/items', lambda route: route.fulfill(json={'items': fixture_items}))
    page.goto('/')
    page.reload()
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    source = page.locator('#papers .paper')
    exported = page.locator('#shareResults input')
    export_sort = page.locator('#shareSort')
    opener = page.locator('header [data-act="export-share"]')

    for scope, initial_sort, order in (
        ('tagged', 'year-asc', (1, 3, 2, 0)),
        ('review', 'queue', (0, 1, 2, 3)),
        ('untagged', 'queue', (0, 1, 2, 3)),
    ):
        if scope == 'tagged':
            page.locator('#rail-tagged').click()
            page.locator('#sort').select_option('year-asc')
        if scope == 'review':
            page.locator('[data-act="toggle-workspace"]').click()
        if scope != 'tagged':
            page.locator(f'#queue-{scope}').click()
        page.locator('#search').fill('Order fixture')
        expect(source).to_have_count(4)
        expected = [f'{scope}-{index}' for index in order]
        assert source.evaluate_all('els => els.map(el => el.dataset.id)') == expected
        opener.click()
        expect(page.locator('#shareScope')).to_have_value(scope)
        expect(export_sort).to_have_value(initial_sort)
        expect(exported).to_have_count(4)
        assert exported.evaluate_all('els => els.map(el => el.value)') == expected
        export_sort.select_option('year-desc')
        assert exported.evaluate_all('els => els.map(el => el.value)') == [f'{scope}-{i}' for i in (2, 1, 3, 0)]
        export_sort.select_option(initial_sort)
        assert exported.evaluate_all('els => els.map(el => el.value)') == expected
        page.keyboard.press('Escape')
        assert source.evaluate_all('els => els.map(el => el.dataset.id)') == expected
    print('Share export: source order preserved in search and both queues')


def run(page, files):
    pdf = (fixtures / 'sample.pdf').read_bytes()
    (files / 'one.pdf').write_bytes(pdf)
    (files / 'two.pdf').write_bytes(pdf + b'\n% second test document\n')
    (files / 'nested').mkdir()
    (files / 'nested' / 'three.pdf').write_bytes(pdf + b'\n% nested test document\n')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    modules = {}
    page.on('response', lambda res: modules.update({res.url.split('/')[-1]: (res.status, res.headers.get('content-type', ''))})
            if '/features/transfer/' in res.url and res.url.endswith('.mjs') else None)
    requests = []
    page.on('request', lambda req: requests.append(req) if any(s in req.url for s in ('/api/fs/list', '/api/import/paths', '/api/share/')) else None)

    desktop_dir = files.parent / 'desktop'
    desktop_dir.mkdir()

    route_fixture_roots(page, desktop_dir, files)
    page.goto('/')
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    expect(page.locator('#entryTitle')).to_have_text('把文献带进 Colophon')
    enter_workspace(page, allow_empty=True)
    assert set(modules) == {'dialog.mjs', 'file-browser.mjs', 'pdf-import.mjs', 'share-import.mjs',
                            'share-export.mjs', 'icons.mjs', 'import-notice.mjs'}, modules
    assert all(status == 200 and 'javascript' in mime for status, mime in modules.values())
    assert 'no-store' in page.request.get('/static/features/reader/reader.mjs').headers.get('cache-control', '')
    opener = page.locator('header [data-act="import"]')
    empty_opener = page.locator('#papers [data-act="import"]')
    empty_opener.click()
    page.keyboard.press('Shift+Tab')
    expect(page.locator('#modal [data-kind="share"]')).to_be_focused()
    page.keyboard.press('Tab')
    expect(action(page, 'share-close')).to_be_focused()
    page.locator('#modal .import-card').focus()
    page.keyboard.press('Tab')
    expect(action(page, 'share-close')).to_be_focused()
    page.locator('#modal').click(position={'x': 1, 'y': 1})
    expect(empty_opener).to_be_focused()
    empty_opener.click()
    page.evaluate("history.pushState({}, '', '#organize'); window.dispatchEvent(new PopStateEvent('popstate'))")
    expect(empty_opener).to_have_count(1)
    expect(empty_opener).to_be_visible()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    page.go_back()
    empty_opener.click()
    page.locator('[data-act="share-browse"][data-kind="pdf"]').click()
    expect(action(page, 'import-roots')).to_be_enabled()
    assert 'path=' not in requests[0].url
    desktop = page.locator('.importnav button').filter(has_text='桌面')
    expect(desktop).to_have_attribute('aria-current', 'location')
    assert 'path=' in requests[1].url
    page.get_by_role('button', name='Phase 2 fixtures').click()
    expect(page.locator('[data-import-check]')).to_have_count(2)
    action(page, 'import-all').click()
    expect(page.locator('#importCount')).to_contain_text('已选 2')
    action(page, 'import-all').click()
    expect(action(page, 'import-selected')).to_be_disabled()
    for row in page.locator('[data-import-check]').all():
        row.check()
    reject_directory(page, files / 'nested')
    expect(page.locator('#importCount')).to_contain_text('已选 2')

    held = []
    def hold_import(route):
        held.append(route)
    page.route('**/api/import/paths', hold_import, times=1)
    action(page, 'import-selected').click()
    expect(action(page, 'import-close')).to_be_disabled()
    page.keyboard.press('Escape')
    expect(page.locator('#importTitle')).to_be_visible()
    held.pop().fulfill(status=503, json={'detail': 'PDF request retry test'})
    expect(page.get_by_text('导入失败：PDF request retry test')).to_be_visible()
    expect(action(page, 'import-selected')).to_have_text('导入选中的 PDF（2）')
    action(page, 'import-selected').click()
    expect(page.locator('#toast')).not_to_contain_text('2 篇已入库')
    expect(page.locator('#importNotice')).to_be_visible()
    expect(page.locator('#importNotice')).to_contain_text('已导入 2 篇文献，书库还有 2 篇待整理')
    expect(page.locator('#importNotice')).to_contain_text('补全信息并添加标签后')
    expect(page.locator('#organizeCount')).to_have_text('2')
    expect(opener).to_be_focused()
    assert len(items(page)) == 2
    page.wait_for_timeout(350)
    expect(page.locator('#importNotice')).to_be_visible()

    page.locator('#importNotice [data-act="import-continue"]').click()
    expect(page.locator('#shareTitle')).to_be_visible()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    expect(page.locator('#importNotice')).to_be_visible()
    page.reload()
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')
    expect(page.locator('#importNotice')).to_be_visible()
    expect(page.locator('#importNotice')).to_contain_text('已导入 2 篇文献')

    open_import(page, 'pdf')
    page.get_by_role('button', name='Phase 2 fixtures').click()
    expect(page.locator('[data-import-check]')).to_have_count(2)
    for row in page.locator('[data-import-check]').all():
        row.check()
    action(page, 'import-selected').click()
    expect(page.locator('#toast')).to_contain_text('2 篇重复跳过')
    expect(page.locator('#importNotice')).to_contain_text('已导入 2 篇文献')
    assert len(items(page)) == 2

    open_import(page, 'pdf')
    page.get_by_role('button', name='nested 文件夹').click()
    action(page, 'import-folder').click()
    expect(page.locator('#importNotice')).to_contain_text('已导入 1 篇文献，书库还有 3 篇待整理')
    expect(page.locator('#importNotice')).not_to_contain_text('补全信息并添加标签后')
    expect(page.locator('#organizeCount')).to_have_text('3')
    page.locator('#importNotice [data-act="import-dismiss"]').click()
    expect(page.locator('#importNotice')).to_be_hidden()
    expect(page.locator('#organizeCount')).to_have_text('3')

    open_import(page, 'pdf')
    page.get_by_role('button', name='Phase 2 fixtures').click()
    action(page, 'import-folder').click()
    expect(page.locator('#toast')).to_contain_text('2 篇重复跳过')
    expect(page.locator('#importNotice')).to_be_hidden()
    assert len(items(page)) == 3

    open_import(page, 'pdf')
    expect(page.locator('[data-import-check]')).to_have_count(2)
    delayed = []
    page.route(lambda url: '/api/fs/list?' in url and parse_qs(urlsplit(url).query).get('path') == [str(files / 'nested')], lambda route: delayed.append(route), times=1)
    page.get_by_role('button', name='nested 文件夹').click()
    expect(page.get_by_text('正在读取…').first).to_be_visible()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    open_import(page, 'pdf')
    expect(page.locator('[data-import-check]')).to_have_count(2)
    delayed.pop().fulfill(json={'path': str(files / 'nested'), 'dirs': [], 'files': [], 'roots': []})
    page.locator('.importpath').evaluate('el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    expect(page.locator('.importpath')).to_have_attribute('title', str(files))
    expect(page.locator('[data-import-check]')).to_have_count(2)
    action(page, 'import-up').click()
    expect(page.locator('.importpath')).to_have_attribute('title', str(files.parent))
    action(page, 'import-roots').click()
    expect(page.locator('.importpath')).to_have_text('常用位置')
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    actual_imports = [r.post_data_json for r in requests if r.url.endswith('/api/import/paths')]
    assert actual_imports == [
        {'paths': [str(files / 'one.pdf'), str(files / 'two.pdf')]},
        {'paths': [str(files / 'one.pdf'), str(files / 'two.pdf')]},
        {'paths': [str(files / 'one.pdf'), str(files / 'two.pdf')]},
        {'folder': str(files / 'nested')},
        {'folder': str(files)},
    ], actual_imports
    assert all(r.headers.get('x-colophon-import') == '1' for r in requests)
    assert not errors, errors
    print('PDF: first desktop, multi-select, recursive import, duplicate, retry, busy Escape, stale listing, and focus passed')
    share_import_check(page, files)
    share_export_check(page)
    export_order_check(page)
    assert all(r.headers.get('x-colophon-import') == '1' for r in requests)
    assert not errors, errors


def route_fixture_roots(page, desktop, files, label='Phase 2 fixtures'):
    def roots(route):
        params = parse_qs(urlsplit(route.request.url).query)
        if 'path' in params:
            route.continue_()
            return
        response = route.fetch()
        listing = response.json()
        listing['roots'] = [
            {'path': str(desktop), 'kind': 'desktop', 'name': '桌面'},
            {'path': str(files), 'kind': 'folder', 'name': label},
        ]
        route.fulfill(response=response, json=listing)

    page.route('**/api/fs/list?*', roots)
    return roots


def main(run_checks=run, *, phase=2, description=__doc__, args=None, server_controller=None, browser_connector=None):
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument('--browser-path', help='Path to a Chromium-based browser executable (defaults to Playwright Chromium).')
    parser.add_argument('--temp-dir', type=Path, help='Parent directory for the temporary library and fixtures.')
    if args is None:
        args = parser.parse_args()

    with tempfile.TemporaryDirectory(prefix=f'colophon-phase{phase}-', dir=args.temp_dir) as temp:
        temp = Path(temp).resolve()
        files = temp / 'inputs'
        files.mkdir()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        base_url = f'http://127.0.0.1:{port}'
        env = dict(os.environ, COLOPHON_LIBRARY=str(temp / 'library'), PYTHONIOENCODING='utf-8')
        log_path = temp / 'server.log'
        with log_path.open('w', encoding='utf-8') as log:
            def launch_server():
                server = subprocess.Popen(
                    [sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', str(port)],
                    cwd=repo, env=env, stdout=log, stderr=log,
                )
                deadline = monotonic() + 15
                while True:
                    try:
                        with urlopen(base_url + '/api/items', timeout=1):
                            return server
                    except OSError as error:
                        if monotonic() > deadline or server.poll() is not None:
                            raise RuntimeError(log_path.read_text(encoding='utf-8')) from error
                        sleep(0.1)

            server = launch_server()
            if server_controller is not None:
                def restart_server():
                    nonlocal server
                    server.terminate()
                    server.wait(timeout=10)
                    server = launch_server()
                    return server
                server_controller['restart'] = restart_server
            try:
                with sync_playwright() as playwright:
                    launch_browser = browser_connector or (lambda active_playwright, url: active_playwright.chromium.launch(
                        executable_path=args.browser_path, args=[f'--explicitly-allowed-ports={port}']))
                    with launch_browser(playwright, base_url) as browser:
                        page = browser.new_page(base_url=base_url, accept_downloads=True)
                        if server_controller is None:
                            run_checks(page, files)
                        else:
                            run_checks(page, files, server_controller)
            finally:
                server.terminate()
                server.wait(timeout=10)


if __name__ == '__main__':
    main()
