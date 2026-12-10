"""Run phase 5.1 responsive, theme, reduced-motion and WebView2 acceptance.

Every case uses a temporary library and submits the real startup form. The
WebView2 mode hosts that same frontend in an isolated pywebview EdgeChromium
window, not in the installed Colophon executable.
"""

import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
from importlib.metadata import version
import json
import os
from pathlib import Path
import platform
import re
import socket
import subprocess
import sys
import traceback
from time import monotonic, sleep
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from phase2_transfer_browser import fixtures, main
from phase7_search_entry_browser import open_entry, seed


def add_groups(page, files):
    """Add compact groups so the workspace drawer is not a single-group fixture."""
    package = {
        'format': 'colophon-library-share',
        'version': 1,
        'groups': [
            {'id': 'acceptance-second', 'name': 'Second group', 'color': '#7757a6'},
            {'id': 'acceptance-third', 'name': 'Third group', 'color': '#346e69'},
        ],
        'tags': [
            {'id': 'acceptance-second-a', 'name': 'Second A', 'group_id': 'acceptance-second'},
            {'id': 'acceptance-second-b', 'name': 'Second B', 'group_id': 'acceptance-second'},
            {'id': 'acceptance-third-a', 'name': 'Third A', 'group_id': 'acceptance-third'},
            {'id': 'acceptance-third-b', 'name': 'Third B', 'group_id': 'acceptance-third'},
            {'id': 'acceptance-unfiled', 'name': 'Unfiled extra', 'group_id': None},
        ],
        'items': [],
    }
    source = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    sample = dict(source['items'][0], orgs=['Acceptance Lab'])
    package['items'] = [
        dict(sample, id='acceptance-extra', title='Acceptance extra paper', doi='10.1234/acceptance-extra',
             tag_ids=['acceptance-second-a', 'acceptance-second-b', 'acceptance-third-a',
                      'acceptance-third-b', 'acceptance-unfiled']),
    ]
    # The caller supplies the temporary fixture directory; user library settings
    # are never read.
    fixture_path = files / 'acceptance-extra.colophon.json'
    fixture_path.write_text(json.dumps(package), encoding='utf-8')
    headers = {'X-Colophon-Import': '1'}
    preview = page.request.post('/api/share/import', data={'path': str(fixture_path)}, headers=headers)
    assert preview.ok, preview.text()
    result = page.request.post('/api/share/import', data={'path': str(fixture_path), 'token': preview.json()['token']}, headers=headers)
    assert result.ok, result.text()


WIDTHS = (1440, 960, 620, 320)
THEMES = ('light', 'dark')
ROOT = Path(__file__).resolve().parents[1]
REPORT = {}
COLOR_FUNCTION = '''const normalizeColor = value => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const data = context.getImageData(0, 0, 1, 1).data;
    return `rgba(${data[0]}, ${data[1]}, ${data[2]}, ${data[3] / 255})`;
};'''


def computed_palette(locator, text_selector=None):
    return locator.evaluate('''(element, selector) => {
        ''' + COLOR_FUNCTION + '''
        const colors = element => {
            const style = getComputedStyle(element);
            return {background:normalizeColor(style.backgroundColor), color:normalizeColor(style.color),
                    border:normalizeColor(style.borderTopColor), shadow:style.boxShadow,
                    borderVisible:parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none'};
        };
        const text = selector ? colors(element.querySelector(selector)) : null;
        return {...colors(element), text};
    }''', text_selector)


def source_metadata():
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()
    revision = re.search(r'API_REVISION\s*=\s*(\d+)', (ROOT / 'app' / '__init__.py').read_text(encoding='utf-8'))
    source_diff = subprocess.check_output(['git', 'diff', '--binary', 'HEAD', '--', 'web', 'tests', 'app'], cwd=ROOT)
    return {
        'commit': git('rev-parse', 'HEAD'),
        'dirty': bool(git('status', '--porcelain')),
        'sourceDiffSha256': hashlib.sha256(source_diff).hexdigest(),
        'scriptSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        'apiRevision': int(revision.group(1)),
    }


def browser_executable(args, product):
    if args.browser_path:
        return str(Path(args.browser_path).resolve())
    if not args.webview2:
        return None
    match = re.search(r'(?:Edg|Chrome)/([\d.]+)', product or '')
    if not match:
        return None
    roots = [Path(os.environ.get('PROGRAMFILES(X86)', '')) / 'Microsoft' / 'EdgeWebView' / 'Application',
             Path(os.environ.get('PROGRAMFILES', '')) / 'Microsoft' / 'EdgeWebView' / 'Application']
    for root in roots:
        candidate = root / match.group(1) / 'msedgewebview2.exe'
        if candidate.is_file():
            return str(candidate)
    return None


def reset_report(args):
    REPORT.clear()
    REPORT.update({
        'widths': WIDTHS,
        'themes': THEMES,
        'cases': [],
        'source': source_metadata(),
        'executedAt': datetime.now(timezone.utc).isoformat(),
        'command': [sys.executable, str(Path(__file__).resolve()), *sys.argv[1:]],
        'environment': {
            'os': platform.platform(),
            'python': platform.python_version(),
            'playwright': version('playwright'),
        },
        'viewportMode': 'cdp-emulated',
    })
    if args.webview2:
        REPORT['nativeWindow'] = {'width': 1280, 'height': 900, 'host': 'pywebview-edgechromium'}


def write_report(path):
    if not path:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(json.dumps(REPORT, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(path)


def no_overflow(page, selectors):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    for selector in selectors:
        for index in range(page.locator(selector).count()):
            box = page.locator(selector).nth(index).bounding_box()
            if not box:
                continue
            assert box['x'] >= -1 and box['x'] + box['width'] <= page.viewport_size['width'] + 1, (selector, box)


def card_and_field_geometry(page, view):
    if view == 'searchEntry':
        # The entry keyword field lives in the topbar slot shared with the
        # workspace, so geometry is checked there instead of inside #searchEntry.
        selectors = ['#entrySearchSlot [data-shared="search-field"]', '#entrySearchSlot .entry-keyword-row',
                     '#searchEntry .group-card']
    else:
        selectors = ['#workspaceSearchSlot [data-shared="search-field"]', '.topbar .search']
    no_overflow(page, selectors)
    if view == 'searchEntry':
        expected = {1440: 3, 960: 3, 620: 2, 320: 1}[page.viewport_size['width']]
        columns = page.locator('#entryTagResults .group-card-options').first.evaluate(
            'el => getComputedStyle(el).gridTemplateColumns.split(" ").length')
        assert columns == expected, (page.viewport_size, columns)


def freeze_transition(page):
    """Stop when the shared layer appears, after the entry copy clears."""
    return page.evaluate('''async () => {
        const layer = await new Promise(resolve => {
            const started = performance.now();
            const waitForLayer = () => {
                const found = document.querySelector('[data-shared-transition-layer]');
                if (found) return resolve(found);
                if (performance.now() - started > 2000) return resolve(null);
                requestAnimationFrame(waitForLayer);
            };
            requestAnimationFrame(waitForLayer);
        });
        if (!layer) return null;
        for (const animation of document.getAnimations()) {
            animation.pause();
            animation.currentTime = 0;
        }
        return true;
    }''')


def clone_colors(page, included_id):
    return page.evaluate('''includedId => {
        ''' + COLOR_FUNCTION + '''
        const layer = document.querySelector('[data-shared-transition-layer]');
        const colors = element => {
            const style = getComputedStyle(element);
            return {background:normalizeColor(style.backgroundColor), color:normalizeColor(style.color),
                    border:normalizeColor(style.borderTopColor), shadow:style.boxShadow,
                    borderVisible:parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none'};
        };
        const group = layer?.querySelector('[data-shared-group-clone]');
        const tag = layer?.querySelector(`[data-shared-tag-clone="${CSS.escape(includedId)}"]`);
        return {
            field:colors(layer.querySelector('.search-field[data-shared="search-field"]')),
            group:group ? colors(group) : null,
            groupTitle:group ? colors(layer.querySelector('[data-shared-group-content] .group-card-name')) : null,
            tag:tag ? colors(tag) : null,
            tagSource:tag ? colors(tag.querySelector('.shared-tag-source-content')) : null,
            tagTarget:tag ? colors(tag.querySelector('.shared-tag-target-content')) : null,
        };
    }''', included_id)


def assert_dark_clone_colors(colors):
    def channels(value):
        parts = [float(part) for part in value[value.index('(') + 1:value.index(')')].split(',')]
        return parts[:3] + ([parts[3] if len(parts) > 3 else 1])
    def over(value, background):
        parts = channels(value)
        color, alpha = parts[:3], parts[3]
        back = channels(background)
        return tuple(color[index] * alpha + back[index] * (1 - alpha) for index in range(3))
    def luminance(value):
        rgb = [channel / 255 for channel in value]
        linear = [channel / 12.92 if channel <= .04045 else ((channel + .055) / 1.055) ** 2.4 for channel in rgb]
        return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2]
    def contrast(foreground, background):
        back = over(background, 'rgb(0, 0, 0)')
        front = over(foreground, background)
        lighter, darker = sorted((luminance(front), luminance(back)), reverse=True)
        return (lighter + .05) / (darker + .05)
    def dark(value, background):
        return max(over(value, background)) < 100
    def check(name, shell, text=None, text_background=None):
        assert dark(shell['background'], 'rgb(0, 0, 0)'), (name, shell)
        if shell.get('borderVisible'):
            assert max(over(shell['border'], shell['background'])) < 220, (name, shell)
        assert 'rgb(255, 255, 255)' not in shell['shadow'], (name, shell)
        if text:
            assert contrast(text['color'], text_background or shell['background']) >= 4.5, (name, text, shell)
    check('field', colors['field'])
    if colors.get('group'):
        check('group', colors['group'])
        check('groupTitle', colors['group'], colors['groupTitle'])
    if colors.get('tag'):
        check('tag', colors['tag'])
        check('tagSource', colors['tag'], colors['tagSource'])
        check('tagTarget', colors['tag'], colors['tagTarget'])


def assert_completed_handoff(page):
    expect(page.locator('#resultsTitle')).to_be_focused()
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#app')).to_be_visible()
    expect(page.locator('[data-shared-transition-layer]')).to_have_count(0)
    expect(page.locator('.topbar [data-shared="search-field"]')).to_be_visible()
    assert page.evaluate("document.querySelector('#app').inert") is False


def resume_transition(page):
    """Resume sampled animations and let their real finished promises settle."""
    page.evaluate('''async () => {
        for (const animation of document.getAnimations()) animation.play();
        await new Promise(resolve => requestAnimationFrame(resolve));
    }''')


def check_normal_motion(page, controller, width, theme):
    controller['restart']()
    page.set_viewport_size({'width': width, 'height': 900})
    open_entry(page)
    page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
    page.locator('#entryKeyword').fill('Alpha')
    tag_options = page.locator('#entryTagResults [data-act="entry-tag"]')
    expect(tag_options.nth(1)).to_be_visible()
    included_id, excluded_id = tag_options.evaluate_all(
        '(elements) => elements.slice(0, 2).map(element => element.dataset.id)')
    page.locator(f'#entryTagResults [data-act="entry-tag"][data-id="{included_id}"]').click()
    page.locator(f'#entryTagResults [data-act="entry-exclude-tag"][data-id="{excluded_id}"]').click()
    source_colors = computed_palette(page.locator('#entrySearchSlot [data-shared="search-field"]'))
    source_tag = computed_palette(page.locator(f'#entryTray [data-shared="tag"][data-shared-id="{included_id}"]'))
    assert source_tag['color'] != source_colors['color'], (source_tag, source_colors)
    group = page.locator('#searchEntry .group-card').first
    source_group = computed_palette(group, '.group-card-name')
    page.locator('.entry-submit').click()
    frozen = freeze_transition(page)
    assert frozen
    colors = clone_colors(page, included_id)
    target_tag = computed_palette(page.locator(f'#filterzone [data-shared="tag"][data-shared-id="{included_id}"]'))
    assert colors['field']['background'] == source_colors['background'], colors
    if width > 960:
        assert colors['tag'], colors
        assert colors['tagSource']['color'] == source_tag['color'], (colors, source_tag)
        assert colors['group']['background'] == source_group['background'], colors
        assert colors['groupTitle']['color'] == source_group['text']['color'], colors
        expect(page.locator('[data-shared-group-clone]')).not_to_have_count(0)
    else:
        # The workspace sidebar is a closed drawer at these widths: its clipped
        # targets cannot participate in a cross-screen group flight.
        assert colors['group'] is None, colors
        expect(page.locator('[data-shared-group-clone]')).to_have_count(0)
        expect(page.locator('#sidebar')).to_be_hidden()
    if theme == 'dark':
        assert_dark_clone_colors(colors)
        assert_dark_clone_colors({'field': source_tag})
        assert_dark_clone_colors({'field': target_tag})
    resume_transition(page)
    assert_completed_handoff(page)
    expect(page.locator('#search')).to_have_value('Alpha')
    expect(page.locator(f'#filterzone [data-shared="tag"][data-shared-id="{included_id}"]')).to_have_attribute(
        'data-selection', 'include')
    expect(page.locator(f'#filterzone [data-shared="tag"][data-shared-id="{excluded_id}"]')).to_have_attribute(
        'data-selection', 'exclude')
    card_and_field_geometry(page, 'app')
    if width <= 960:
        page.locator('#filterToggle').click()
        expect(page.locator('#sidebar')).to_be_visible()
        expect(page.locator('#filterzone .group-card').first).to_be_visible()
        no_overflow(page, ['#sidebar .group-card', '#sidebar [data-shared="tag"]'])
        page.keyboard.press('Escape')
        expect(page.locator('#filterToggle')).to_be_focused()


def check_reduced_motion(page, controller, width, theme):
    controller['restart']()
    page.set_viewport_size({'width': width, 'height': 900})
    open_entry(page)
    page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
    card_and_field_geometry(page, 'searchEntry')
    page.evaluate('''() => {
        window.acceptanceAnimations = [];
        const native = Element.prototype.animate;
        Element.prototype.animate = function(...args) {
            window.acceptanceAnimations.push(args);
            return native.apply(this, args);
        };
    }''')
    page.locator('#entryKeyword').fill('Alpha')
    page.locator('.entry-submit').click()
    expect(page.locator('#resultsTitle')).to_be_focused()
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#app')).to_be_visible()
    expect(page.locator('.topbar [data-shared="search-field"]')).to_be_visible()
    expect(page.locator('#search')).to_have_value('Alpha')
    expect(page.locator('[data-shared-transition-layer]')).to_have_count(0)
    assert page.evaluate('window.acceptanceAnimations') == []
    motion = page.evaluate('''async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const spatial = ['transform', 'translate', 'scale', 'width', 'height', 'left', 'top'];
        const active = document.getAnimations().filter(animation => animation.playState === 'running');
        const describe = animation => ({
            constructor:animation.constructor.name,
            name:animation.animationName,
            property:animation.transitionProperty,
            duration:animation.effect?.getComputedTiming?.().duration,
            playState:animation.playState,
            target:animation.effect?.target?.outerHTML?.slice(0, 240),
        });
        return {
            spatial:active.filter(animation => {
                const frames = animation.effect?.getKeyframes?.() || [];
                return frames.some(frame => spatial.some(property => property in frame));
            }).map(describe),
            meaningful:active.filter(animation => {
                const duration = animation.effect?.getComputedTiming?.().duration;
                return typeof duration !== 'number' || duration > 1;
            }).map(describe),
        };
    }''')
    assert motion == {'spatial': [], 'meaningful': []}, motion
    assert_completed_handoff(page)
    card_and_field_geometry(page, 'app')


def run_case(kind, theme, width, check, page, *args):
    case = {'kind': kind, 'width': width, 'theme': theme, 'status': 'passed'}
    REPORT['cases'].append(case)
    try:
        check(page, *args, width, theme)
    except Exception as error:
        case.update(status='failed', error=f'{type(error).__name__}: {error}', traceback=traceback.format_exc())
        print(f'Acceptance: {kind} {theme} {width}px failed: {case["error"]}', file=sys.stderr)
        return False
    print(f'Acceptance: {kind} {theme} {width}px passed')
    return True


def run_acceptance(page, files, controller, args):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(10000)
    cdp = page.context.new_cdp_session(page)
    try:
        REPORT['browser'] = cdp.send('Browser.getVersion')
    finally:
        cdp.detach()
    product = REPORT['browser'].get('product', '')
    REPORT['mode'] = ('webview2-runtime' if args.webview2 else
                      'edge-chromium' if 'Edg/' in product else
                      'chromium' if 'Chrome/' in product else 'unknown')
    REPORT['browserExecutable'] = browser_executable(args, product)
    seed(page, files)
    add_groups(page, files)
    for theme in THEMES:
        for width in WIDTHS:
            run_case('normal', theme, width, check_normal_motion, page, controller)
    # Each normal case consumed startup eligibility. Reuse one reduced-motion
    # context without restarting the host; page.goto still exercises the real UI.
    context = page.context.browser.new_context(
        base_url=page.url, reduced_motion='reduce', viewport={'width': 1440, 'height': 900})
    try:
        reduced = context.new_page()
        reduced.on('pageerror', lambda error: errors.append(str(error)))
        reduced.set_default_timeout(10000)
        for theme in THEMES:
            for width in WIDTHS:
                run_case('reduced-motion', theme, width, check_reduced_motion, reduced, controller)
    finally:
        context.close()
    if errors:
        REPORT['pageErrors'] = errors
    failed = [case for case in REPORT['cases'] if case['status'] == 'failed']
    assert not failed and not errors, {'failedCases': failed, 'pageErrors': errors}
    print('Phase 5.1: both pages, both themes, four widths, natural completion, direct reduced-motion and focus passed')


def read_json(url):
    with urlopen(url, timeout=1) as response:
        return json.load(response)


def wait_for(process, check, description):
    deadline = monotonic() + 45
    while process.poll() is None and monotonic() < deadline:
        try:
            result = check()
            if result:
                return result
        except OSError:
            pass
        sleep(0.25)
    raise RuntimeError(f'{description} not ready (PID {process.pid}, exit {process.poll()})')


def webview_host(url, port):
    import webview
    webview.settings['REMOTE_DEBUGGING_PORT'] = port
    webview.settings['OPEN_DEVTOOLS_IN_DEBUG'] = False
    webview.create_window('Colophon phase 5.1 acceptance', url, width=1280, height=900)
    webview.start(gui='edgechromium', private_mode=True)


@contextmanager
def webview_browser(playwright, url):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    cdp = f'http://127.0.0.1:{port}'
    process = subprocess.Popen([sys.executable, str(Path(__file__).resolve()),
                                '--webview-host', '--url', url, '--debug-port', str(port)],
                               env=dict(os.environ, PYTHONIOENCODING='utf-8'))
    try:
        wait_for(process, lambda: any(target.get('url') == url + '/' for target in read_json(cdp + '/json/list')),
                 'WebView2 acceptance page')
        browser = playwright.chromium.connect_over_cdp(cdp)
        with closing(browser):
            yield browser
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=15)


def main_acceptance():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser-path', help='Path to Edge/Chromium (defaults to Playwright Chromium).')
    parser.add_argument('--webview2', action='store_true', help='Use an isolated Windows WebView2 Runtime host.')
    parser.add_argument('--temp-dir', type=Path)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--webview-host', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--url', help=argparse.SUPPRESS)
    parser.add_argument('--debug-port', type=int, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.webview_host:
        webview_host(args.url, args.debug_port)
        return
    if args.webview2 and sys.platform != 'win32':
        parser.error('--webview2 requires Windows with WebView2 Runtime')
    connector = webview_browser if args.webview2 else None
    controller = {}

    def run(page, files, ctrl):
        reset_report(args)
        try:
            run_acceptance(page, files, ctrl, args)
        except Exception as error:
            REPORT['error'] = f'{type(error).__name__}: {error}'
            raise
        finally:
            failed = REPORT.get('error') or REPORT.get('pageErrors') or any(
                case['status'] == 'failed' for case in REPORT['cases'])
            REPORT['status'] = 'failed' if failed else 'passed'
            write_report(args.output)

    # phase2's launcher owns the Playwright instance, temporary server and URL.
    main(run, phase=5, description=__doc__, args=args, server_controller=controller,
         browser_connector=connector)


if __name__ == '__main__':
    main_acceptance()
