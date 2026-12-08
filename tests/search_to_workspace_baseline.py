"""Capture the pre-refactor search-entry/workspace baseline in a temporary library.

This is a measurement tool, not a pixel snapshot test. It reuses the phase 7
fixture and server launcher and never opens the user's real library.
"""

import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import expect

from phase2_transfer_browser import fixtures, main
from phase7_search_entry_browser import open_entry, seed


WIDTHS = (1440, 960, 620, 320)
HEIGHT = 900

# The entry cut is driven by setTimeout, independently of WAAPI. Pausing only
# document.getAnimations() therefore cannot freeze a middle frame: a slow
# screenshot could let the 300ms cut hide the entry first. This page-local clock
# is armed only for the submit under test; it holds timers during capture and
# releases them in scheduling order afterwards. It does not alter production code
# or timers in the Playwright driver, server, or other pages.
CLOCK_SCRIPT = '''() => {
    if (window.__baselineClock) return;
    const nativeSetTimeout = window.setTimeout.bind(window);
    const nativeClearTimeout = window.clearTimeout.bind(window);
    let paused = false;
    let nextId = 1000000000;
    let pending = [];
    window.setTimeout = function(callback, delay = 0, ...args) {
        if (!paused) return nativeSetTimeout(callback, delay, ...args);
        if (typeof callback !== 'function') return nativeSetTimeout(callback, delay, ...args);
        const id = nextId++;
        pending.push({id, callback, args, delay:Number(delay) || 0});
        return id;
    };
    window.clearTimeout = function(id) {
        if (paused) {
            pending = pending.filter(timer => timer.id !== id);
            return;
        }
        return nativeClearTimeout(id);
    };
    window.__baselineClock = {
        arm() {
            paused = true;
            pending = [];
        },
        resume() {
            const timers = pending;
            pending = [];
            paused = false;
            for (const timer of timers) nativeSetTimeout(timer.callback, 0, ...timer.args);
            return timers.map(timer => timer.delay);
        },
        discard() {
            paused = false;
            for (const timer of pending) nativeClearTimeout(timer.id);
            pending = [];
        },
    };
}'''


def rect(page, selector):
    return page.locator(selector).first.evaluate('''el => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return {
            x:r.x, y:r.y, width:r.width, height:r.height,
            display:s.display, columns:s.gridTemplateColumns,
        };
    }''')


def metrics(page, view):
    selectors = {
        'entrySurface': '.search-entry',
        'entryKeywordRow': '.entry-keyword-row',
        'entryKeywordInput': '#entryKeyword',
        'entrySubmit': '.entry-submit',
        'entryTagScroll': '.entry-tag-scroll',
        'entryFirstGroup': '.group-card[data-variant="wide"]',
        'entryTagOptions': '.group-card-options',
        'entryFirstOption': '.tag-option',
        'workspaceSearch': '.topbar .search',
        'workspaceSearchInput': '#search',
        'workspaceSidebar': '#sidebar',
        'workspaceFirstGroup': '.group-card[data-variant="compact"]',
        'workspaceFirstGroupOptions': '.group-card-options',
        'workspaceFirstOption': '.tag-option',
    }
    if view == 'entry':
        selectors = {name:selector for name, selector in selectors.items() if name.startswith('entry')}
    else:
        selectors = {name:selector for name, selector in selectors.items() if name.startswith('workspace')}
    return {name:rect(page, selector) for name, selector in selectors.items()}


def add_groups(page, files):
    """Add compact groups so the workspace drawer is not a single-group fixture."""
    package = {
        'format': 'colophon-library-share',
        'version': 1,
        'groups': [
            {'id': 'baseline-second', 'name': 'Second group', 'color': '#7757a6'},
            {'id': 'baseline-third', 'name': 'Third group', 'color': '#346e69'},
        ],
        'tags': [
            {'id': 'baseline-second-a', 'name': 'Second A', 'group_id': 'baseline-second'},
            {'id': 'baseline-second-b', 'name': 'Second B', 'group_id': 'baseline-second'},
            {'id': 'baseline-third-a', 'name': 'Third A', 'group_id': 'baseline-third'},
            {'id': 'baseline-third-b', 'name': 'Third B', 'group_id': 'baseline-third'},
            {'id': 'baseline-unfiled', 'name': 'Unfiled baseline', 'group_id': None},
        ],
        'items': [],
    }
    source = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    sample = dict(source['items'][0], orgs=['Baseline Lab'])
    package['items'] = [
        dict(sample, id='baseline-extra', title='Baseline extra paper', doi='10.1234/baseline-extra',
             tag_ids=['baseline-second-a', 'baseline-second-b', 'baseline-third-a', 'baseline-third-b', 'baseline-unfiled']),
    ]
    # The caller supplies the temporary fixture directory; user library settings
    # are never read.
    fixture_path = files / 'baseline-extra.colophon.json'
    fixture_path.write_text(json.dumps(package), encoding='utf-8')
    headers = {'X-Colophon-Import': '1'}
    preview = page.request.post('/api/share/import', data={'path': str(fixture_path)}, headers=headers)
    assert preview.ok, preview.text()
    result = page.request.post('/api/share/import', data={'path': str(fixture_path), 'token': preview.json()['token']}, headers=headers)
    assert result.ok, result.text()


def capture(page, files, controller, output):
    seed(page, files)
    add_groups(page, files)
    report = {
        'fixture': 'phase7 seed plus one paper in two regular groups and UNFILED',
        'viewportHeight': HEIGHT,
        'widths': {},
    }
    for width in WIDTHS:
        controller['restart']()
        page.set_viewport_size({'width': width, 'height': HEIGHT})
        open_entry(page)
        page.evaluate('document.documentElement.dataset.theme = "light"')
        expect(page.locator('.group-card[data-variant="wide"]')).to_have_count(1)
        page.screenshot(path=str(output / f'entry-{width}.png'))
        entry_metrics = metrics(page, 'entry')
        page.evaluate('''() => {
            window.baselineAnimations = [];
            window.baselineFocusAt = null;
            const native = Element.prototype.animate;
            Element.prototype.animate = function(...args) {
                window.baselineAnimations.push({
                    element:this.id || this.className,
                    options:args[1] || {},
                    at:performance.now(),
                });
                return native.apply(this, args);
            };
            document.querySelector('.entry-submit').addEventListener('click', () => {
                window.baselineStartedAt = performance.now();
            }, {once:true});
            document.addEventListener('focusin', event => {
                if (event.target.id === 'resultsTitle') window.baselineFocusAt = performance.now();
            });
        }''')
        # Install directly in the open document (the entry handoff never
        # navigates). The clock remains inert until armed for this submit.
        page.evaluate(CLOCK_SCRIPT)
        page.evaluate('window.__baselineClock.arm()')
        page.locator('#entryKeyword').fill('Alpha')
        page.locator('.entry-submit').click()
        page.wait_for_timeout(120)
        # Freeze both WAAPI and the independently scheduled entry cut. Assert
        # the state before and after screenshot I/O rather than trusting elapsed
        # wall time on a potentially slow machine.
        page.evaluate('''() => {
            window.baselineFrozenAt = performance.now();
            for (const animation of document.getAnimations()) {
                animation.pause();
                animation.currentTime = 120;
            }
        }''')
        expect(page.locator('#searchEntry')).to_be_visible()
        expect(page.locator('#searchEntry')).to_have_class(re.compile(r'entry-transitioning'))
        # #app is rendered and animating behind the opaque entry before the
        # cut, so DOM visibility is not the cut signal. The transitioning class
        # plus the held 300ms timer proves the cut has not run.
        try:
            page.screenshot(path=str(output / f'transition-{width}.png'))
            expect(page.locator('#searchEntry')).to_be_visible()
            expect(page.locator('#searchEntry')).to_have_class(re.compile(r'entry-transitioning'))
        finally:
            heldTimers = page.evaluate('''() => {
                window.baselineResumedAt = performance.now();
                window.baselineHeldTimers = window.__baselineClock.resume();
                for (const animation of document.getAnimations()) animation.play();
                return window.baselineHeldTimers;
            }''')
        assert 300 in heldTimers, heldTimers
        expect(page.locator('#resultsTitle')).to_be_focused()
        expect(page.locator('#searchEntry')).to_be_hidden()
        expect(page.locator('#app')).to_be_visible()
        page.evaluate('window.__baselineClock.discard()')
        page.screenshot(path=str(output / f'workspace-{width}.png'))
        workspace_metrics = metrics(page, 'workspace')
        if width <= 960:
            page.locator('#filterToggle').click()
            expect(page.locator('#sidebar')).to_be_visible()
            page.screenshot(path=str(output / f'workspace-filters-{width}.png'))
            workspace_metrics.update({
                'workspaceSidebarOpen': rect(page, '#sidebar'),
                'workspaceFirstGroupOpen': rect(page, '.group-card[data-variant="compact"]'),
                'workspaceFirstOptionOpen': rect(page, '.tag-option'),
            })
        animations = page.evaluate('window.baselineAnimations')
        timing = page.evaluate('''() => ({
            raw:window.baselineFocusAt - window.baselineStartedAt,
            frozen:window.baselineResumedAt - window.baselineFrozenAt,
            startedAt:window.baselineStartedAt,
            focusAt:window.baselineFocusAt,
        })''')
        elapsed = round(timing['raw'] - timing['frozen'], 1)
        report['widths'][str(width)] = {
            'entry': entry_metrics,
            'workspace': workspace_metrics,
            'transition': {
                'focusElapsedMs': elapsed,
                'focusElapsedMsBeforeFrozenCapture': round(timing['raw'], 1),
                'frozenCaptureMs': round(timing['frozen'], 1),
                'heldTimerDelaysMs': heldTimers,
                'captureVerifiedBeforeCut': True,
                'animations': animations,
                'screenshotAtMs': 120,
            },
            'noHorizontalOverflow': page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),
        }
        print(f'Baseline captured: {width}px')
    (output / 'metrics.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')


def main_baseline():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser-path', help='Path to a Chromium-based browser executable.')
    parser.add_argument('--temp-dir', type=Path)
    parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parents[1] / 'docs' / 'search-to-workspace-baseline')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    controller = {}
    main(lambda page, files, ctrl: capture(page, files, ctrl, args.output),
         phase=7, description=__doc__, args=args, server_controller=controller)


if __name__ == '__main__':
    main_baseline()
