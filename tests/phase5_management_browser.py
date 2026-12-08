"""Exercise management panels against a temporary library and a simulated desktop bridge."""

import json

from playwright.sync_api import expect

from phase2_transfer_browser import enter_workspace, fixtures, items, main
from phase4_reader_browser import action, open_pdf, ready, seed


def section(page, name):
    page.locator(f'.settings-nav [data-section="{name}"]').click()


def settings(page, name):
    action(page, 'open-settings', 'header').click()
    section(page, name)


def confirmed_read_failure(page):
    settings(page, 'tags')
    action(page, 'tag-rename').first.click()
    page.locator('#tagRenameInput').fill('Reread fixture')
    page.locator('#tagRenameInput').press('Enter')
    expect(page.get_by_role('button', name='确认改名')).to_be_visible()
    with page.expect_response(lambda response: response.url.endswith('/api/tags') and response.status == 503):
        page.route('**/api/tags', lambda route: route.fulfill(status=503), times=1)
        page.get_by_role('button', name='确认改名').click()
    warning = page.locator('#library-sync')
    expect(warning).to_be_visible()
    assert page.request.get('/api/tags').json()['unfiled'][0]['name'] == 'Reread fixture'
    action(page, 'close-settings').click()
    requests = []
    page.on('request', lambda request: requests.append(request.method) if '/api/' in request.url else None)
    action(page, 'retry-library-sync').click()
    expect(warning).to_be_hidden()
    assert requests == ['GET', 'GET'], requests
    settings(page, 'tags')
    expect(action(page, 'tag-def').first).to_have_text('Reread fixture')
    action(page, 'tag-rename').first.click()
    page.locator('#tagRenameInput').fill('Reader fixture')
    page.locator('#tagRenameInput').press('Enter')
    page.get_by_role('button', name='确认改名').click()
    expect(action(page, 'tag-def').first).to_have_text('Reader fixture')
    action(page, 'close-settings').click()


def tag_checks(page, ids):
    confirmed_read_failure(page)
    tag_id = next(paper for paper in items(page) if paper['id'] == ids['Alpha'])['topicIds'][0]
    source = f'[data-id="{tag_id}"]'
    action(page, 'tag-toggle', '#filterzone').click()
    settings(page, 'tags')
    action(page, 'new-group').click()
    page.locator('#libNewGroupName').fill('Fixture group')
    page.locator('#libNewGroupName').press('Enter')
    group = page.locator('.libgroup').filter(has_text='Fixture group')
    expect(group).to_contain_text('空组')
    group_id = group.get_attribute('data-tag-drop')

    definition = action(page, 'tag-def').and_(page.locator(source))
    definition.click()
    page.locator('#tagDefInput').fill('Fixture definition')
    action(page, 'dialog-confirm').click()
    expect(definition).to_be_focused()
    definition.click()
    expect(page.locator('#tagDefInput')).to_have_value('Fixture definition')
    page.keyboard.press('Escape')
    expect(definition).to_be_focused()

    handle = action(page, 'pick-tag-group').and_(page.locator(source))
    drag = page.evaluate_handle('new DataTransfer()')
    handle.dispatch_event('dragstart', {'dataTransfer': drag})
    expect(group).to_have_class('libgroup lib-drop-ready')
    handle.dispatch_event('dragend', {'dataTransfer': drag})
    expect(group).to_have_class('libgroup')
    handle.drag_to(group)
    expect(page.locator('#libMoveImpact')).to_contain_text('Fixture group')
    page.keyboard.press('Escape')
    expect(handle).to_be_focused()
    handle.click()
    action(page, 'dialog-pick-group').click()
    page.route('**/api/groups/assign', lambda route: route.fulfill(status=503), times=1)
    action(page, 'dialog-confirm').click()
    expect(page.get_by_role('alert')).to_contain_text('移动失败')
    with page.expect_request('**/api/groups/assign') as moved:
        action(page, 'dialog-confirm').click()
    assert moved.value.post_data_json == {'tag_id': tag_id, 'group_id': group_id, 'expected_group_id': None}
    expect(group.locator(source).first).to_be_visible()

    assert page.request.post(f'/api/items/{ids["Alpha"]}/tags', data={
        'facet': 'topic', 'name': 'Merge target', 'group_id': group_id,
    }).ok
    action(page, 'close-settings').click()
    page.reload()
    ready(page)
    page.locator('#filterzone [data-act="tag-toggle"]').filter(has_text='Reader fixture').click()
    settings(page, 'tags')

    rename = action(page, 'tag-rename').and_(page.locator(source))
    for confirm in (False, True):
        rename.click()
        page.locator('#tagRenameInput').fill('Merge target')
        page.locator('#tagRenameInput').press('Enter')
        expect(page.locator('#tagRenameTitle')).to_have_text('合并标签？')
        if confirm:
            page.get_by_role('button', name='确认合并').click()
        else:
            page.keyboard.press('Escape')
            expect(rename).to_be_focused()
    expect(rename).to_have_count(0)
    action(page, 'close-settings').click()
    expect(page.locator('#papers .paper')).to_have_count(3)
    settings(page, 'tags')
    action(page, 'del-tag').click()
    expect(page.locator('#libDeleteImpact')).to_contain_text('3 篇文献')
    page.route('**/api/tags/*?expected_count=*', lambda route: route.fulfill(status=503), times=1)
    action(page, 'dialog-confirm').click()
    expect(page.locator('#libDeleteImpact')).to_contain_text('删除失败')
    action(page, 'dialog-confirm').click()
    expect(action(page, 'del-tag')).to_have_count(0)
    action(page, 'del-group').click()
    action(page, 'dialog-confirm').click()
    expect(group).to_have_count(0)
    action(page, 'close-settings').click()
    expect(page.locator('#filterzone [data-act="tag-toggle"]')).to_have_count(0)
    search_create = action(page, 'new-group', '#filterzone')
    search_create.click()
    page.keyboard.press('Escape')
    expect(search_create).to_be_focused()
    search_create.click()
    page.locator('#libNewGroupName').fill('Created from search')
    action(page, 'dialog-confirm').click()
    expect(page.locator('#modal')).to_be_hidden()
    expect(search_create).to_be_focused()
    assert any(group['name'] == 'Created from search' for group in page.request.get('/api/tags').json()['groups'])
    print('Tags: empty group, definition, drag and cancel, move retry, merge and delete with live filters passed')


def metadata_checks(page, ids):
    item_id = ids['Alpha']
    assert page.request.post(f'/api/items/{item_id}/tags', data={'facet': 'topic', 'name': 'Metadata fixture'}).ok
    page.reload()
    ready(page)
    open_pdf(page, ids, 'Alpha')
    expect(page.locator('.reader-state-guidance')).to_contain_text('已添加')
    expect(page.locator('.reader-state-guidance')).to_contain_text('个标签')
    edit = action(page, 'reader-edit-meta')
    page.set_viewport_size({'width': 320, 'height': 680})
    assert page.locator('#reader .rtop').evaluate('el => el.scrollWidth <= el.clientWidth')
    page.set_viewport_size({'width': 1280, 'height': 720})
    edit.click()
    page.locator('#mfTitle').fill('Reader Alpha edited')
    page.route(f'**/api/items/{item_id}/fields', lambda route: route.fulfill(status=503), times=1)
    action(page, 'save-meta').click()
    expect(page.locator('#toast')).to_contain_text('保存失败')
    expect(page.locator('#mfTitle')).to_have_value('Reader Alpha edited')
    action(page, 'save-meta').click()
    expect(edit).to_be_focused()
    expect(page.locator('#readerTitle')).to_contain_text('Reader Alpha edited')

    fields_url = f'**/api/items/{item_id}/fields'
    held_save = []
    page.route(fields_url, lambda route: held_save.append(route), times=1)
    reads = []
    page.route('**/api/items', lambda route: (reads.append(route), route.fulfill(status=503)))
    edit.click()
    page.locator('#mfTitle').fill('Reader Alpha saved without reread')
    with page.expect_request(fields_url):
        action(page, 'save-meta').click()
    expect(page.locator('#mfTitle')).to_be_disabled()
    expect(page.locator('#mfAbstract')).to_be_disabled()
    page.keyboard.press('Escape')
    expect(page.locator('.meta-card')).to_be_visible()
    held_save[0].fulfill(response=held_save[0].fetch())
    expect(edit).to_be_focused()
    expect(page.locator('#readerTitle')).to_contain_text('Reader Alpha saved without reread')
    assert not reads
    page.unroute('**/api/items')

    url = f'**/api/items/{item_id}/metadata/refresh/preview'
    deferred = []
    page.route(url, lambda route: deferred.append(route), times=1)
    refresh = action(page, 'reader-refresh-meta')
    with page.expect_request(url):
        refresh.click()
    expect(page.get_by_text('正在抓取元数据…')).to_be_visible()
    page.keyboard.press('Escape')
    expect(refresh).to_be_focused()
    preview = {'candidate': {'title': 'Reader Alpha refreshed'}, 'token': '0' * 64, 'found': True,
               'changes': [{'field': 'title', 'before': 'Reader Alpha saved without reread', 'after': 'Reader Alpha refreshed'}]}
    deferred.pop().fulfill(json=preview)
    expect(page.locator('#metadataRefreshTitle')).to_have_count(0)
    action(page, 'reader-close').click()
    page.route(url, lambda route: route.fulfill(json=preview), times=1)
    page.locator('#detail .dmeta-menu summary').click()
    action(page, 'refresh-meta', '#detail').click()
    expect(page.locator('.meta-refresh-diff')).to_contain_text('Reader Alpha refreshed')
    action(page, 'refresh-meta-confirm').click()
    expect(page.get_by_role('alert')).to_contain_text('请核对更新后的差异')
    action(page, 'refresh-meta-confirm').click()
    expect(page.locator('#papers')).to_contain_text('Reader Alpha refreshed')
    expect(page.locator('#detail .dmeta-menu summary')).to_be_focused()
    assert next(paper for paper in items(page) if paper['id'] == item_id)['title'] == 'Reader Alpha refreshed'
    print('Metadata: reader edit retry, canceled delayed preview, detail conflict and real SQLite update passed')


def guidance_checks(page, ids, files):
    assert page.request.patch(f'/api/items/{ids["Missing"]}/fields', data={'year': None, 'venue': ''}).ok
    page.goto('/#organize')
    page.reload()
    ready(page)
    page.locator('#queue-review').click()
    page.locator(f'#papers [data-act="select"][data-id="{ids["Missing"]}"]').click()
    missing = next(paper for paper in items(page) if paper['id'] == ids['Missing'])['missing']
    labels = {'title':'标题', 'authors':'作者', 'year':'年份', 'venue':'期刊 / 会议', 'orgs':'单位', 'abstract':'摘要'}
    expected = '缺：' + ' · '.join(labels[field] for field in missing)
    expect(page.locator('#detail .detail-state')).to_have_text('待补全')
    expect(page.locator('#detail .dmeta-missing')).to_have_text(expected)
    expect(page.locator('#detail .detail-review-actions [data-act="fetch-meta"]')).to_be_visible()
    page.locator('#detail [data-act="open-pdf"]').click()
    expect(page.locator('.reader-review-guidance')).to_contain_text('待补全：缺 ' + ' · '.join(labels[field] for field in missing))
    page.locator('[data-act="reader-complete-meta"]').click()
    expect(page.locator('#metaEditTitle')).to_be_visible()
    page.keyboard.press('Escape')
    page.locator('#reader [data-act="reader-close"]').click()

    package = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    sample = package['items'][0]
    package['items'] = [dict(sample, id=f'guide-{index}', title=f'Guide untagged {index}',
                             doi=f'10.1234/guide-{index}', orgs=['Test Lab'], tag_ids=[]) for index in range(2)]
    package_path = files / 'guide.colophon.json'
    package_path.write_text(json.dumps(package), encoding='utf-8')
    preview = page.request.post('/api/share/import', data={'path': str(package_path)}, headers={'X-Colophon-Import': '1'})
    assert preview.ok, preview.text()
    result = page.request.post('/api/share/import', data={'path': str(package_path), 'token': preview.json()['token']},
                               headers={'X-Colophon-Import': '1'})
    assert result.ok, result.text()
    group = page.request.post('/api/groups', data={'name': 'Guide group'})
    assert group.ok, group.text()
    group_id = group.json()['id']
    page.goto('/#organize')
    page.reload()
    ready(page)
    page.locator('#queue-untagged').click()
    guide_ids = {item['title']: item['id'] for item in items(page) if item['title'].startswith('Guide untagged')}

    def tag_current():
        page.locator('#rtGroup').select_option(group_id)
        page.locator('#rtNewTag').click()
        page.locator('#rtName').fill('Guide tag')
        page.locator('#rtName').press('Enter')

    def open_guide(index):
        item_id = guide_ids[f'Guide untagged {index}']
        page.locator(f'#papers [data-act="select"][data-id="{item_id}"]').click()
        page.locator('#detail [data-act="tag-paper"]').click()
        expect(page.locator('.reader-state-guidance')).to_contain_text('读完后加几个标签')
        tag_current()

    open_guide(0)
    next_button = page.locator('[data-act="rt-next-untagged"]')
    expect(next_button).to_have_text('打开下一篇未打标')
    expect(page.locator('.reader-tagged-next')).to_contain_text('从未打标队列移除')
    next_button.click()
    expect(page.locator('#readerTitle')).to_contain_text('Reader Beta')
    tag_current()
    expect(page.locator('[data-act="rt-next-untagged"]')).to_have_text('打开下一篇未打标')
    page.locator('[data-act="rt-next-untagged"]').click()
    expect(page.locator('#readerTitle')).to_contain_text('Guide untagged 1')
    tag_current()
    expect(page.locator('[data-act="rt-next-untagged"]')).to_have_text('返回整理队列')
    page.locator('[data-act="rt-next-untagged"]').click()
    expect(page.locator('#reader')).to_be_hidden()
    expect(page.locator('#organizeTitle')).to_be_focused()
    expect(page.locator('#papers')).to_contain_text('查看待补全 · 1 篇')
    print('Guidance: detail and reader review fields, continuous tagging, next item and alternate queue passed')


def batch_checks(page, ids):
    for name in ('Beta', 'Missing'):
        assert page.request.patch(f'/api/items/{ids[name]}/fields', data={'year': None, 'venue': ''}).ok
    page.goto('/#organize')
    page.reload()
    ready(page)
    page.locator('#queue-review').click()
    beta = page.locator(f'#papers [data-act="fetch-meta"][data-id="{ids["Beta"]}"]')
    page.route(f'**/api/items/{ids["Beta"]}/metadata', lambda route: route.fulfill(status=503), times=1)
    beta.click()
    expect(page.locator('#toast')).to_contain_text('抓取失败')
    expect(beta).to_be_enabled()
    page.route(f'**/api/items/{ids["Beta"]}/metadata', lambda route: route.fulfill(
        json={'ok': False, 'report': {'message': 'Fixture single lookup completed'}}), times=1)
    beta.click()
    expect(page.locator('#toast')).to_contain_text('Fixture single lookup completed')
    page.locator('#search').fill('No matching titles')
    requests = []

    def queue(route):
        requests.append(route)
        if len(requests) > 1:
            route.fulfill(status=503)

    page.route('**/api/import/queue/fetch', queue)
    with page.expect_request('**/api/import/queue/fetch'):
        action(page, 'fetch-all').click()
    expect(page.locator('#batchProgress')).to_contain_text('补全中 0/')
    expect(action(page, 'fetch-all')).to_have_count(0)
    page.locator('#search').fill('')
    active_id = requests[0].request.post_data_json['itemId']
    duplicate_calls = []
    single_url = f'**/api/items/{active_id}/metadata'
    page.route(single_url, lambda route: (duplicate_calls.append(route), route.fulfill(json={'ok': False})))
    page.locator(f'#papers [data-act="fetch-meta"][data-id="{active_id}"]').click()
    expect(page.locator('#toast')).to_contain_text('正在更新元数据')
    assert not duplicate_calls
    page.unroute(single_url)
    settings(page, 'tags')
    action(page, 'new-group').click()
    draft = page.locator('#libNewGroupName')
    draft.fill('Draft surviving a library refresh')
    page.evaluate('window.draftInput = document.activeElement')
    requests[0].fulfill(json={'total': 1, 'completed': 1})
    expect(page.locator('#toast')).to_contain_text('批量抓取中断，已处理 1/')
    expect(draft).to_have_value('Draft surviving a library refresh')
    expect(draft).to_be_focused()
    assert page.evaluate('window.draftInput === document.activeElement')
    page.keyboard.press('Escape')
    action(page, 'close-settings').click()
    expect(action(page, 'fetch-all')).to_be_enabled()
    assert len(requests) == 2
    assert all(request.request.post_data_json['limit'] == 1 for request in requests)
    page.unroute('**/api/import/queue/fetch', queue)
    page.route('**/api/import/queue/fetch', lambda route: route.fulfill(json={'total': 1, 'completed': 0}))
    action(page, 'fetch-all').click()
    expect(page.locator('#toast')).to_contain_text('其余仍待补全')
    print('Batch: unfiltered queue snapshot, repeat guard, partial failure and retry passed')


def clean_checks(page, ids):
    author = 'fixture.author@example.test'
    for name in ('Alpha', 'Beta'):
        assert page.request.post(f'/api/items/{ids[name]}/tags', data={'facet': 'author', 'name': author}).ok
    org = 'Fixture Lab &amp; Systems'
    assert page.request.patch(f'/api/items/{ids["Alpha"]}/fields', data={'orgs': [org]}).ok
    page.goto('/')
    ready(page)
    settings(page, 'tags')
    action(page, 'open-clean').click()
    preview = page.get_by_role('button', name=f'打开 PDF：{author}')
    preview.click()
    picker = page.locator('.clean-pdf-picker')
    expect(picker).to_be_visible()
    page.keyboard.press('Escape')
    expect(preview).to_be_focused()
    for title in ('Reader Alpha refreshed', 'Reader Beta'):
        preview.click()
        picker.get_by_role('button', name=title).click()
        pdf = page.locator('#cleanPdfPreview')
        expect(pdf.locator('canvas').first).to_be_visible()
        page.keyboard.press('Shift+Tab')
        assert pdf.evaluate('el => el.contains(document.activeElement)')
        page.keyboard.press('Escape')
        expect(pdf).to_have_count(0)
        expect(preview).to_be_focused()
    action(page, 'clean-apply-all').click()
    expect(page.locator('.clean-confirm')).to_be_visible()
    page.keyboard.press('Escape')
    expect(preview).to_be_visible()
    page.route('**/api/clean/apply', lambda route: route.fulfill(status=503), times=1)
    page.get_by_role('button', name=f'应用：{org}').click()
    expect(page.locator('#toast')).to_contain_text('应用失败')
    page.get_by_role('button', name=f'应用：{org}').click()
    expect(page.get_by_role('button', name=f'应用：{org}')).to_have_count(0)
    action(page, 'clean-apply-all').click()
    page.get_by_role('button', name='确认应用').click()
    expect(preview).to_have_count(0)
    page.keyboard.press('Escape')
    expect(action(page, 'open-clean')).to_be_focused()
    action(page, 'close-settings').click()
    print('Cleanup: scan, two source PDFs, native dialog focus, cancel, individual retry and batch apply passed')


def settings_checks(page):
    opener = action(page, 'open-settings', 'header')
    opener.click()
    page.locator('.theme-option').filter(has_text='夜间').click()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    page.reload()
    ready(page)
    expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
    settings(page, 'model')
    page.locator('#setModel').fill('fixture-model')
    page.locator('#setKey').fill('sk-local-fixture')
    action(page, 'save-settings').click()
    expect(opener).to_be_focused()
    assert page.request.get('/api/settings/ai').json()['hasKey']
    settings(page, 'model')
    action(page, 'clear-key').click()
    expect(page.locator('#setKey')).to_be_focused()
    assert not page.request.get('/api/settings/ai').json()['hasKey']
    held_model = []
    page.route('**/api/settings/ai', lambda route: held_model.append(route), times=1)
    page.locator('#setModel').fill('reopened-model')
    with page.expect_request('**/api/settings/ai'):
        action(page, 'save-settings').click()
    expect(page.locator('#setModel')).to_be_disabled()
    page.keyboard.press('Escape')
    settings(page, 'model')
    expect(action(page, 'save-settings')).to_be_disabled()
    held_model[0].fulfill(response=held_model[0].fetch())
    expect(page.locator('#setModel')).to_have_value('reopened-model')
    expect(action(page, 'save-settings')).to_be_enabled()
    workspace_nav = page.locator('.settings-nav [data-section="workspace"]')
    workspace_nav.focus()
    page.keyboard.press('Enter')
    expect(workspace_nav).to_have_attribute('aria-current', 'true')
    expect(page.locator('#settings-workspace')).to_contain_text('Windows 桌面版')
    expect(action(page, 'workspace-open')).to_be_disabled()
    expect(action(page, 'workspace-choose')).to_be_disabled()
    section(page, 'update')
    expect(page.locator('#update-status')).to_have_text('仅桌面安装版提供。')
    expect(action(page, 'software-update')).to_be_disabled()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    opener.click()
    workspace_nav.focus()
    page.keyboard.press('Enter')

    page.evaluate('''() => {
      window.calls = {ready:0, status:0, start:0};
      window.workspacePath = 'fixture/library';
      window.pywebview = {api:{
        workspace_ready:async () => { window.calls.ready++; return {}; },
        workspace_info:async () => ({path:window.workspacePath}),
        workspace_choose:async () => ({target:'fixture/new', bytes:1024, files:1, free:2048}),
        workspace_start:async () => { window.calls.start++; return {error:'Fixture migration stopped'}; },
        update_status:async () => ({version:'0.1.0', ...(++window.calls.status < 2 ?
          {state:'downloading', received:50, size:100} : {state:'ready'})}),
        update_check:async () => ({}),
        update_download:async () => ({}),
        update_install:async () => ({}),
      }};
    }''')
    section(page, 'workspace')
    expect(page.locator('#settings-workspace [role="status"]')).to_have_text('正在等待桌面桥就绪…')
    expect(action(page, 'workspace-choose')).to_be_disabled()
    section(page, 'update')
    expect(page.locator('#update-status')).to_have_text('正在等待桌面桥就绪…')
    expect(action(page, 'software-update')).to_be_disabled()
    page.evaluate("window.dispatchEvent(new Event('pywebviewready'))")
    expect(action(page, 'software-update')).to_have_text('重启并更新')
    assert page.evaluate('window.calls.ready') == 1
    section(page, 'workspace')
    expect(page.locator('#settings-workspace')).to_contain_text('fixture/library')
    expect(action(page, 'workspace-open')).to_be_disabled()
    action(page, 'workspace-choose').click()
    expect(action(page, 'workspace-start')).to_be_focused()
    action(page, 'workspace-cancel').click()
    expect(action(page, 'workspace-choose')).to_be_focused()
    assert page.evaluate('window.calls.start') == 0
    action(page, 'workspace-choose').click()
    action(page, 'workspace-start').click()
    expect(page.locator('#settings-workspace')).to_contain_text('Fixture migration stopped')
    assert page.evaluate('window.calls.start') == 1
    page.evaluate("window.workspacePath = 'fixture/new'; window.dispatchEvent(new Event('colophon-workspace-updated'))")
    expect(page.locator('#settings-workspace dd').first).to_have_text('fixture/new')
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    print('Settings: theme persistence, model save/clear, browser fallback, bridge events, migration confirm and update polling passed')


def desktop_exit_checks(page, ids):
    page.goto('/')
    ready(page)
    page.evaluate('''() => {
      window.calls = {start:0, status:0, install:0};
      window.pywebview = {api:{
        workspace_info:async () => ({path:'fixture/library'}),
        workspace_choose:async () => ({target:'fixture/new', bytes:1024, files:1, free:2048}),
        workspace_start:async () => { window.calls.start++; return {}; },
        workspace_ready:async () => ({}),
        update_status:async () => {
          window.calls.status++;
          const visible = document.querySelector('#settings-update')?.checkVisibility();
          if(window.calls.start > 0 && visible && !window.calls.statusFailed) {
            window.calls.statusFailed = true;
            throw new Error('fixture status request failed');
          }
          return {version:'0.1.0', state:'ready'};
        },
        update_check:async () => ({}),
        update_download:async () => ({}),
        update_install:async () => { window.calls.install++; return {error:'Fixture install did not exit'}; },
      }};
      window.dispatchEvent(new Event('pywebviewready'));
    }''')
    open_pdf(page, ids, 'Alpha')
    note = page.locator('#readerNote')
    notes_url = f'**/api/items/{ids["Alpha"]}'
    fail_note = lambda route: route.fulfill(status=503) if route.request.method == 'PATCH' else route.continue_()
    page.route(notes_url, fail_note)
    note.fill('Pending exit check note')
    action(page, 'reader-close').click()
    settings(page, 'workspace')
    action(page, 'workspace-choose').click()
    action(page, 'workspace-start').click()
    expect(page.locator('#settings-workspace [role="status"]')).to_contain_text('仍有更改未保存')
    assert page.evaluate('window.calls.start') == 0
    expect(page.locator('#settings-workspace')).to_contain_text('fixture/new')
    page.unroute(notes_url, fail_note)
    action(page, 'workspace-start').click()
    page.wait_for_function('window.calls.start === 1')
    assert next(p for p in items(page) if p['id'] == ids['Alpha'])['note'] == 'Pending exit check note'

    section(page, 'update')
    expect(page.locator('#update-status')).to_contain_text('无法读取更新状态')
    page.keyboard.press('Escape')
    settings(page, 'update')
    expect(page.locator('#update-status')).to_contain_text('下载完成')
    page.keyboard.press('Escape')

    action(page, 'toggle-workspace').click()
    page.locator('#queue-review').click()
    pending = []
    queue_url = '**/api/import/queue/fetch'
    page.route(queue_url, lambda route: pending.append(route))
    with page.expect_request(queue_url) as first:
        action(page, 'fetch-all').click()
    total = int(page.locator('#batchProgress').inner_text().split('/')[-1])
    assert total >= 2
    progress_node = page.locator('#batchProgress').element_handle()
    with page.expect_request(queue_url):
        pending[0].fulfill(json={'total': 1, 'completed': 0})
    expect(page.locator('#batchProgress')).to_have_text(f'补全中 1/{total}')
    assert progress_node.evaluate('el => el === document.querySelector("#batchProgress")')
    assert first.value.post_data_json['itemId'] != pending[1].request.post_data_json['itemId']
    settings(page, 'update')
    action(page, 'software-update').click()
    expect(page.locator('#update-status')).to_contain_text('正在保存更改')
    page.keyboard.press('Escape')
    expect(page.locator('#settings-update')).to_be_visible()
    assert page.evaluate('window.calls.install') == 0
    for index in range(1, total - 1):
        with page.expect_request(queue_url):
            pending[index].fulfill(json={'total': 1, 'completed': 0})
        assert page.evaluate('window.calls.install') == 0
    pending[-1].fulfill(json={'total': 1, 'completed': 0})
    expect(page.locator('#update-status')).to_contain_text('Fixture install did not exit')
    assert page.evaluate('window.calls.install') == 1
    print('Desktop exits: failed note blocks migration, retry drains it, update waits for batch and recovers status')


def run(page, files):
    page.set_default_timeout(7000)
    errors = []
    modules = {}
    page.on('pageerror', lambda error: errors.append(str(error)))
    def record_module(response):
        if '/static/' in response.url and response.status == 200:
            modules[response.url.split('/static/')[-1]] = response.headers.get('content-type', '')

    page.on('response', record_module)
    page.goto('/')
    ready(page)
    ids = seed(page, files)
    page.reload()
    ready(page)
    enter_workspace(page)
    tag_checks(page, ids)
    metadata_checks(page, ids)
    guidance_checks(page, ids, files)
    batch_checks(page, ids)
    clean_checks(page, ids)
    settings_checks(page)
    desktop_exit_checks(page, ids)
    assert not errors, errors
    for name in ('tags/dialogs', 'tags/view', 'metadata/single', 'metadata/batch', 'clean/panel',
                 'clean/pdf-preview', 'settings/panel', 'settings/model', 'settings/workspace',
                 'settings/desktop', 'settings/update'):
        assert 'javascript' in modules.get(f'features/{name}.mjs', ''), name


if __name__ == '__main__':
    main(run, phase=5, description=__doc__)
