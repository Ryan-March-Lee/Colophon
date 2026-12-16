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


def assert_completed_handoff(page):
    expect(page.locator('#resultsTitle')).to_be_focused()
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#app')).to_be_visible()
    expect(page.locator('.topbar [data-shared="search-field"]')).to_be_visible()
    expect(page.locator('.entry-handoff-rule')).to_have_count(0)
    assert page.evaluate("document.querySelector('#app').inert") is False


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


def observe_handoff(page, selector='.entry-submit'):
    page.evaluate('''() => {
      window.handoffSamples = [];
      window.handoffAnimations = [];
      const started = performance.now();
      const rect = element => {
        if (!element) return null;
        const box = element.getBoundingClientRect();
        return {x:box.x, y:box.y, width:box.width, height:box.height};
      };
      const opacity = element => element ? parseFloat(getComputedStyle(element).opacity) : 0;
      const describeTarget = element => element.id ? `#${element.id}` :
        `${element.tagName.toLowerCase()}${typeof element.className === 'string' && element.className.trim()
          ? '.' + element.className.trim().split(/\s+/).join('.') : ''}`;
      const staticWorkspace = () => {
        const app = document.querySelector('#app');
        if (app.hidden) return {animations:[], elements:[]};
        const roots = ['#sidebar', '#papers', '#papers .paper', '#filterzone'];
        const elements = roots.flatMap(selector => [...app.querySelectorAll(selector)]).map(element => {
          const style = getComputedStyle(element);
          return {target:describeTarget(element), display:style.display, opacity:+style.opacity,
            transform:style.transform, rect:rect(element)};
        });
        const animations = document.getAnimations().flatMap(animation => {
          const target = animation.effect?.target;
          if (!target?.closest?.('#sidebar, #papers, #filterzone')) return [];
          return [{target:describeTarget(target), name:animation.animationName || '',
            property:animation.transitionProperty || '', playState:animation.playState}];
        });
        return {animations, elements};
      };
      const sample = () => {
        const entry = document.querySelector('#searchEntry');
        const surface = entry.querySelector('.search-entry');
        const app = document.querySelector('#app');
        const topbar = document.querySelector('.topbar');
        const slot = document.querySelector('#workspaceSearchSlot');
        const source = entry.querySelector('.entry-keyword-row .search-field');
        const target = slot.querySelector('.search-field');
        const slotStyle = getComputedStyle(slot);
        window.handoffSamples.push({
          time:performance.now() - started,
          entryHidden:entry.hidden,
          entryOpacity:opacity(entry),
          surfaceOpacity:opacity(surface),
          sourceOpacity:entry.hidden ? 0 : opacity(entry) * opacity(surface),
          targetOpacity:!app.hidden && slotStyle.visibility === 'visible' ? opacity(slot) : 0,
          source:rect(source),
          target:rect(target),
          barHeight:rect(topbar)?.height,
          appTop:rect(app)?.y,
          workspace:staticWorkspace(),
        });
        if (performance.now() - started < 1550) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      const nativeAnimate = Element.prototype.animate;
      Element.prototype.animate = function(frames, options) {
        const className = typeof this.className === 'string' ? this.className : this.className?.baseVal || '';
        window.handoffAnimations.push({
          target:this.id ? `#${this.id}` : className,
          frames,
          options,
          entryInert:document.querySelector('#searchEntry').inert,
          appInert:document.querySelector('#app').inert,
        });
        return nativeAnimate.call(this, frames, options);
      };
    }''')
    page.locator(selector).click()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    page.wait_for_timeout(350)
    return page.evaluate('''() => ({samples:window.handoffSamples, animations:window.handoffAnimations})''')


def assert_handoff_motion(result, width):
    samples = result['samples']
    animations = result['animations']
    assert len(samples) >= 20, len(samples)
    assert animations, animations
    targets = [animation['target'] for animation in animations]
    assert all(animation['entryInert'] and animation['appInert'] for animation in animations), animations
    assert any('entry-submit' in target for target in targets), targets
    assert any('entry-handoff-rule' in target for target in targets), targets
    assert any('search-entry' in target for target in targets), targets
    assert '#searchEntry' in targets, targets
    assert any('#workspaceSearchSlot' in target for target in targets), targets
    forbidden = ('search-field', 'group-card', 'tag-chip', 'sidebar', 'paper')
    assert not any(any(token in target for token in forbidden) for target in targets), targets

    action_out = next(animation for animation in animations
                      if 'topacts' in animation['target'] and animation['frames'][0].get('opacity') == 1)
    action_in = next(animation for animation in animations
                     if 'topacts' in animation['target'] and animation['frames'][0].get('opacity') == 0)
    field_in = next(animation for animation in animations
                    if animation['target'] == '#workspaceSearchSlot')
    assert action_out['options']['duration'] == 120 and action_out['options']['delay'] == 90, action_out
    assert action_in['options']['duration'] == 240 and action_in['options']['delay'] == 30, action_in
    assert field_in['options']['duration'] == 240 and field_in['options']['delay'] == 30, field_in

    press = next(animation for animation in animations if 'entry-submit' in animation['target'])
    assert press['options']['duration'] == 170, press
    assert [frame.get('transform') for frame in press['frames']] == ['scale(1)', 'scale(.955)', 'scale(1)'], press
    surface = next(animation for animation in animations if 'search-entry' in animation['target'])
    assert surface['options']['duration'] == 220 and surface['options']['delay'] == 60, surface
    assert surface['frames'][-1]['transform'] == 'translateY(-10px)', surface
    sheet = next(animation for animation in animations if animation['target'] == '#searchEntry')
    assert sheet['options']['delay'] + sheet['options']['duration'] == 460, sheet
    assert sheet['frames'] == [{'opacity': 1}, {'opacity': 0}], sheet

    assert not [sample for sample in samples
                if sample['sourceOpacity'] > .03 and sample['targetOpacity'] > .03], samples
    source_rects = [sample['source'] for sample in samples if sample['sourceOpacity'] > .1 and sample['source']]
    if source_rects:
        for key in ('x', 'width'):
            assert max(rect[key] for rect in source_rects) - min(rect[key] for rect in source_rects) < 1.5, source_rects
        assert max(rect['y'] for rect in source_rects) - min(rect['y'] for rect in source_rects) <= 12, source_rects
    target_rects = [sample['target'] for sample in samples if sample['targetOpacity'] > .1 and sample['target']]
    assert target_rects, samples
    for key in ('x', 'y', 'width', 'height'):
        assert max(rect[key] for rect in target_rects) - min(rect[key] for rect in target_rects) < 1.5, target_rects

    cut = [sample for sample in samples if sample['entryHidden']]
    assert cut, samples
    workspace_samples = [sample['workspace'] for sample in samples if not sample['entryHidden']]
    assert workspace_samples, samples
    assert not [animation for state in workspace_samples for animation in state['animations']], workspace_samples
    for state in workspace_samples:
        for element in state['elements']:
            if element['display'] == 'none':
                continue
            assert element['opacity'] == 1 and element['transform'] == 'none', element
    if width <= 620:
        heights = [sample['barHeight'] for sample in cut]
        tops = [sample['appTop'] for sample in cut]
        assert heights[0] < 65 and heights[-1] >= 100, heights
        assert all(after >= before - 1 for before, after in zip(heights, heights[1:])), heights
        assert all(abs(after - before) <= 16 for before, after in zip(heights, heights[1:])), heights
        assert max(abs(top - height) for top, height in zip(tops, heights)) <= 2, (tops, heights)
        assert any(animation['target'] == 'topbar' and animation['options']['duration'] == 300
                   for animation in animations), animations
        assert any(animation['target'] == '#app' and animation['options']['duration'] == 300
                   for animation in animations), animations
    else:
        assert max(sample['barHeight'] for sample in cut) - min(sample['barHeight'] for sample in cut) < 1.5, cut
        assert not any(animation['target'] in ('topbar', '#app') for animation in animations), animations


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
    # The topic card keeps its accent on the marker and uses a square hairline.
    expect(card).to_have_css('border-top-style', 'solid')
    expect(card).to_have_css('border-top-color', 'rgb(206, 197, 177)')
    expect(card).to_have_css('--gc', '#336699')
    expect(card).to_have_css('border-radius', '0px')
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
    expect(shared).to_have_css('height', '30px')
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
                expect(workspace_option).to_have_css('height', '28px')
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
    samples = observe_handoff(page)
    assert_handoff_motion(samples, page.viewport_size['width'])
    assert_completed_handoff(page)
    card = page.locator('#filterzone .group-card').filter(has=page.locator(f'[data-shared-id="{included_id}"]'))
    expect(card).to_have_attribute('data-expanded', 'true')
    included = page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{included_id}"]')
    excluded = page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{excluded_id}"]')
    expect(included).to_have_attribute('data-selection', 'include')
    expect(excluded).to_have_attribute('data-selection', 'exclude')
    expect(page.locator(f'#filterzone [data-act="tag-exclude"][data-id="{excluded_id}"]')).to_have_attribute('aria-pressed', 'true')
    assert page.evaluate("document.querySelector('#app').inert") is False
    print('Entry: selected include/exclude tags remain applied across the static workspace reveal')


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
    samples = observe_handoff(page)
    assert_handoff_motion(samples, page.viewport_size['width'])
    assert_completed_handoff(page)
    expect(page.locator('#groupsExpand')).to_have_attribute('aria-expanded', 'true')
    expect(page.locator('#filterzone .group-card')).to_have_count(9)
    for group_id in (selected_group, '@unfiled'):
        expect(page.locator(f'#filterzone [data-shared="tag-group"][data-shared-id="{group_id}"]')).to_have_attribute(
            'data-expanded', 'true')
    print('Entry: overflow and unfiled selections expand under a static workspace reveal')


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
    controller['restart']()
    page.goto('/')
    ready(page)
    page.locator('#entryKeyword').fill('Alpha')
    page.evaluate('''() => {
      window.handoffStartedAt = performance.now();
      window.handoffFocusedAt = null;
      document.addEventListener('focusin', event => {
        if (event.target.id === 'resultsTitle') window.handoffFocusedAt = performance.now();
      });
    }''')
    result = observe_handoff(page)
    assert_handoff_motion(result, page.viewport_size['width'])
    assert_completed_handoff(page)
    expect(page.locator('#search')).to_have_value('Alpha')
    elapsed = page.evaluate('window.handoffFocusedAt - window.handoffStartedAt')
    assert 650 <= elapsed <= 1800, elapsed

    reduced_context = page.context.browser.new_context(base_url=page.url, reduced_motion='reduce')
    try:
        reduced = reduced_context.new_page()
        open_entry(reduced)
        reduced.evaluate('''() => {
          window.transitionSamples = [];
          const nativeAnimate = Element.prototype.animate;
          Element.prototype.animate = function(...args) {
            window.transitionSamples.push({frames:args[0], options:args[1]});
            return nativeAnimate.apply(this, args);
          };
        }''')
        reduced.locator('#entryKeyword').fill('Alpha')
        reduced.locator('.entry-submit').click()
        expect(reduced.locator('#resultsTitle')).to_be_focused(timeout=10000)
        assert reduced.evaluate('window.transitionSamples') == []
        assert_completed_handoff(reduced)
        expect(reduced.locator('#search')).to_have_value('Alpha')
    finally:
        reduced_context.close()

    opener = page.locator('header [data-act="open-settings"]')
    opener.click()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    expect(page.locator('#resultsTitle')).to_be_visible()
    print('Entry: inert handoff, still workspace, reduced motion and settings focus passed')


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
    result = observe_handoff(page)
    assert_handoff_motion(result, page.viewport_size['width'])
    assert_completed_handoff(page)
    expect(page.locator(f'#filterzone [data-act="tag-toggle"][data-id="{alpha_id}"]')).to_have_attribute(
        'data-selection', 'include')
    expect(page.locator('#papers .paper')).to_have_count(2)
    print('Entry: renamed tag keeps stable identity through the static workspace reveal')

    # Empty filed groups stay omitted while the sole unfiled group remains usable.
    import_layout(page, 'single-unfiled', [{'id': 'empty-group', 'name': 'Empty group'}],
                  [{'id': 'only-tag', 'name': 'Only tag', 'group_id': None}])
    controller['restart']()
    open_entry(page)
    expect(page.locator('#entryTagResults .group-card')).to_have_count(1)
    expect(page.locator('#entryTagResults .group-card')).to_have_attribute('data-shared-id', '@unfiled')
    only_tag_id = tag_id(page, 'Only tag')
    page.locator(f'[data-act="entry-tag"][data-id="{only_tag_id}"]').click()
    result = observe_handoff(page)
    assert_handoff_motion(result, page.viewport_size['width'])
    assert_completed_handoff(page)
    expect(page.locator('#filterzone [data-shared="tag-group"]')).to_have_count(1)
    expect(page.locator('#filterzone [data-shared="tag-group"]')).to_have_attribute('data-shared-id', '@unfiled')
    print('Entry: empty filed group is omitted and the unfiled group remains selectable')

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
    expect(page.locator('.entry-handoff-rule')).to_have_count(0)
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
    expect(page.locator('.entry-handoff-rule')).to_have_count(0)
    print('Entry: repeated DOM submit/Enter commits and focuses once')

    controller['restart']()
    open_entry(page)
    page.locator('#entryKeyword').fill('Alpha')
    page.evaluate('''() => {
        window.cancelledAnimations = 0;
        const original = Element.prototype.animate;
        Element.prototype.animate = function(...args) {
            const animation = original.apply(this, args);
            animation.cancel();
            window.cancelledAnimations++;
            return animation;
        };
    }''')
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    assert page.evaluate('window.cancelledAnimations') > 0
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('.topbar [data-shared="search-field"]')).to_be_visible()
    expect(page.locator('#search')).to_have_value('Alpha')
    expect(page.locator('.entry-handoff-rule')).to_have_count(0)
    assert page.evaluate("document.querySelector('#app').inert") is False
    print('Entry: cancelled WAAPI animations still settle to a usable workspace')

    controller['restart']()
    open_entry(page)
    page.locator('#entryKeyword').fill('Alpha')
    page.evaluate('''() => {
        window.animationFailures = 0;
        Element.prototype.animate = function(...args) {
            window.animationFailures++;
            throw new Error('animation fixture failure');
        };
    }''')
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused(timeout=10000)
    assert page.evaluate('window.animationFailures') > 0
    assert_completed_handoff(page)
    expect(page.locator('#papers .paper')).to_have_count(2)
    expect(page.locator('#toast')).to_have_text('')
    print('Entry: unavailable WAAPI falls back to a usable static workspace')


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
                 'ui/group-card.mjs', 'ui/group-card.css'):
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
