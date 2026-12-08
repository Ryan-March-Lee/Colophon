"""Run phase 5.1 responsive, theme, reduced-motion and WebView2 acceptance.

Every case uses a temporary library and submits the real startup form. The
WebView2 mode hosts that same frontend in an isolated pywebview EdgeChromium
window, not in the installed Colophon executable.
"""

import argparse
from contextlib import closing, contextmanager
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from phase2_transfer_browser import main
from phase7_search_entry_browser import open_entry, seed
from search_to_workspace_baseline import add_groups


WIDTHS = (1440, 960, 620, 320)
THEMES = ('light', 'dark')
REPORT = {'widths': WIDTHS, 'themes': THEMES, 'cases': []}


def no_overflow(page, selectors):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    for selector in selectors:
        for index in range(page.locator(selector).count()):
            box = page.locator(selector).nth(index).bounding_box()
            if not box:
                continue
            assert box['x'] >= -1 and box['x'] + box['width'] <= page.viewport_size['width'] + 1, (selector, box)


def card_and_field_geometry(page, view):
    selectors = [f'#{view} [data-shared="search-field"]']
    if view == 'searchEntry':
        selectors += ['#searchEntry .group-card', '#searchEntry .entry-keyword-row']
    else:
        selectors += ['.topbar .search', '.topbar [data-shared="search-field"]']
    no_overflow(page, selectors)
    if view == 'searchEntry':
        expected = {1440: 3, 960: 3, 620: 2, 320: 1}[page.viewport_size['width']]
        columns = page.locator('#entryTagResults .group-card-options').first.evaluate(
            'el => getComputedStyle(el).gridTemplateColumns.split(" ").length')
        assert columns == expected, (page.viewport_size, columns)


def freeze_transition(page):
    """Stop at the first painted frame so assertions never depend on wall time."""
    return page.evaluate('''async () => {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const layer = document.querySelector('[data-shared-transition-layer]');
        if (!layer) return null;
        for (const animation of document.getAnimations()) {
            animation.pause();
            animation.currentTime = 0;
        }
        return true;
    }''')


def clone_colors(page):
    return page.evaluate('''() => {
        const layer = document.querySelector('[data-shared-transition-layer]');
        const colors = element => {
            const style = getComputedStyle(element);
            return {background:style.backgroundColor, color:style.color,
                    border:style.borderTopColor};
        };
        const group = layer?.querySelector('[data-shared-group-clone]');
        return {
            field:colors(layer.querySelector('.search-field[data-shared="search-field"]')),
            group:group ? colors(group) : null,
            groupTitle:group ? colors(layer.querySelector('[data-shared-group-content] .group-card-name')) : null,
        };
    }''')


def assert_dark_clone_colors(colors):
    def dark(value):
        channels = [int(part) for part in value[value.index('(') + 1:value.index(')')].split(',')[:3]]
        return max(channels) < 100
    assert dark(colors['field']['background']), colors
    if colors['group']:
        assert dark(colors['group']['background']), colors
        assert dark(colors['groupTitle']['color']) is False, colors  # light ink, never a pale ghost card


def finish_transition(page):
    page.evaluate('''async () => {
        for (const animation of document.getAnimations()) animation.finish();
        await new Promise(resolve => requestAnimationFrame(resolve));
    }''')
    expect(page.locator('#resultsTitle')).to_be_focused()
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('[data-shared-transition-layer]')).to_have_count(0)
    expect(page.locator('.topbar [data-shared="search-field"]')).to_be_visible()


def check_normal_motion(page, controller, width, theme):
    controller['restart']()
    page.set_viewport_size({'width': width, 'height': 900})
    open_entry(page)
    page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
    page.locator('#entryKeyword').fill('Alpha')
    source_colors = page.locator('#searchEntry [data-shared="search-field"]').evaluate(
        'el => ({background:getComputedStyle(el).backgroundColor, color:getComputedStyle(el).color})')
    group = page.locator('#searchEntry .group-card').first
    source_group = group.evaluate(
        'el => ({background:getComputedStyle(el).backgroundColor, color:getComputedStyle(el.querySelector(".group-card-name")).color})')
    page.locator('.entry-submit').click()
    frozen = freeze_transition(page)
    assert frozen
    colors = clone_colors(page)
    assert colors['field']['background'] == source_colors['background'], colors
    if width > 960:
        assert colors['group']['background'] == source_group['background'], colors
        assert colors['groupTitle']['color'] == source_group['color'], colors
        expect(page.locator('[data-shared-group-clone]')).not_to_have_count(0)
    else:
        # The workspace sidebar is a closed drawer at these widths: its clipped
        # targets cannot participate in a cross-screen group flight.
        assert colors['group'] is None, colors
        expect(page.locator('[data-shared-group-clone]')).to_have_count(0)
        expect(page.locator('#sidebar')).to_be_hidden()
    if theme == 'dark':
        assert_dark_clone_colors(colors)
    page.evaluate('''async () => {
        for (const animation of document.getAnimations()) animation.finish();
        await new Promise(resolve => requestAnimationFrame(resolve));
    }''')
    # Resuming through the clock is unnecessary once all WAAPI animations are finished.
    finish_transition(page)
    expect(page.locator('#search')).to_have_value('Alpha')
    card_and_field_geometry(page, 'app')
    if width <= 960:
        page.locator('#filterToggle').click()
        expect(page.locator('#sidebar')).to_be_visible()
        expect(page.locator('#filterzone .group-card').first).to_be_visible()
        no_overflow(page, ['#sidebar .group-card', '#sidebar [data-shared="tag"]'])
        page.keyboard.press('Escape')
        expect(page.locator('#filterToggle')).to_be_focused()
    REPORT['cases'].append({'kind': 'normal', 'width': width, 'theme': theme, 'status': 'passed'})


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
    assert page.evaluate('document.getAnimations().length') == 0
    assert page.evaluate("document.querySelector('#app').inert") is False
    card_and_field_geometry(page, 'app')
    REPORT['cases'].append({'kind': 'reduced-motion', 'width': width, 'theme': theme, 'status': 'passed'})


def run_acceptance(page, files, controller):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(10000)
    seed(page, files)
    add_groups(page, files)
    for theme in THEMES:
        for width in WIDTHS:
            check_normal_motion(page, controller, width, theme)
            print(f'Acceptance: normal {theme} {width}px passed')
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
                check_reduced_motion(reduced, controller, width, theme)
                print(f'Acceptance: reduced-motion {theme} {width}px passed')
    finally:
        context.close()
    assert not errors, errors
    cdp = page.context.new_cdp_session(page)
    try:
        REPORT['browser'] = cdp.send('Browser.getVersion')
    finally:
        cdp.detach()
    print('Phase 5.1: both pages, both themes, four widths, direct reduced-motion and focus passed')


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
        REPORT['mode'] = 'webview2-runtime' if args.webview2 else 'edge-chromium'
        run_acceptance(page, files, ctrl)
        if args.output:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(json.dumps(REPORT, ensure_ascii=False, indent=2), encoding='utf-8')

    # phase2's launcher owns the Playwright instance, temporary server and URL.
    main(run, phase=5, description=__doc__, args=args, server_controller=controller,
         browser_connector=connector)


if __name__ == '__main__':
    main_acceptance()
