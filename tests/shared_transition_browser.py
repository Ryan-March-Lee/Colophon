"""Exercise the shared-transition layer in Chromium without starting a library.

This isolated fixture verifies the layer's overlay, geometry, cancellation and
cleanup contracts independently of the entry submit chain.
"""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


WEB_ROOT = Path(__file__).resolve().parents[1] / 'web'


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def check_layer(page, base_url):
    page.goto(base_url + '/ui/shared-transition.mjs')
    page.set_content('''<!doctype html><html><head><style>
        body { margin:0; font:14px sans-serif; }
        #source { position:fixed; left:40px; top:120px; width:360px; height:70px; }
        #target { position:fixed; left:600px; top:20px; width:240px; height:48px; }
        .field { box-sizing:border-box; border:2px solid #336699; border-radius:12px; background:#fff; color:#123; }
        .field input { box-sizing:border-box; width:100%; height:100%; padding:0 12px; border:0; }
        #source .field input { height:44px; padding:0 20px; border-radius:9px; font-size:14px; }
        #target .field input { height:38px; padding:0 16px; border-radius:999px; font-size:13px; }
        .field button { position:absolute; right:4px; top:4px; }
        .search-field-shortcut { position:absolute; right:8px; top:8px; font-size:11px; }
      </style></head><body>
        <section id="source" inert="page-owned"><div class="field" data-shared="search-field" style="color:rgb(18, 34, 51)">
          <div class="search-field-control"><input id="source-input" value="alpha"><button data-act="submit">检索</button></div></div></section>
        <section id="target"><div class="field" data-shared="search-field">
          <div class="search-field-control"><input id="target-input" value="alpha"><span class="search-field-shortcut">/</span></div></div></section>
      </body></html>''')
    page.evaluate('''async () => {
        window.transition = await import('/ui/shared-transition.mjs');
        const source = document.querySelector('#source [data-shared]');
        const target = document.querySelector('#target [data-shared]');
        window.captures = [transition.captureSharedRects(document.querySelector('#source')), transition.captureSharedRects(document.querySelector('#target'))];
        window.pairs = transition.pairSharedElements(...window.captures);
        window.originalSourceStyle = source.getAttribute('style');
        window.originalTargetStyle = target.getAttribute('style');
        const sourceInput = document.querySelector('#source-input');
        const targetInput = document.querySelector('#target-input');
        sourceInput.value = targetInput.value = 'a long keyword whose visible tail must survive the handoff';
        sourceInput.scrollLeft = 24;
    }''')
    assert page.evaluate('captures.map(records => records.length)') == [1, 1]
    assert page.evaluate('pairs.length') == 1
    visibility = page.evaluate('''() => {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:20px;overflow:auto';
        host.innerHTML = '<div style="height:140px"><section id="clipped-root" style="margin-top:60px"><div data-shared="tag-group" data-shared-id="g1" style="height:40px"></div></section></div>';
        document.body.appendChild(host);
        const clipped = transition.captureSharedRects(host)[0].visible;
        host.style.visibility = 'hidden';
        const hiddenAncestor = transition.captureSharedRects(host)[0].visible;
        host.style.visibility = 'visible';
        host.style.opacity = '0';
        const transparentAncestor = transition.captureSharedRects(host)[0].visible;
        host.remove();
        return [clipped, hiddenAncestor, transparentAncestor];
    }''')
    assert visibility == [False, False, False], visibility

    page.evaluate('''async () => {
        window.firstPromise = transition.startSharedTransition({
            sourceRoot:document.querySelector('#source'), targetRoot:document.querySelector('#target'), duration:500,
        });
        window.samePromise = transition.startSharedTransition({
            sourceRoot:document.querySelector('#source'), targetRoot:document.querySelector('#target'), duration:500,
        }) === window.firstPromise;
        window.differentResult = await transition.startSharedTransition({
            sourceRoot:document.querySelector('#target'), targetRoot:document.querySelector('#source'), duration:500,
        });
    }''')
    expect(page.locator('[data-shared-transition-layer]')).to_have_count(1)
    assert page.evaluate('samePromise') is True
    assert page.evaluate('differentResult') == {'status': 'skipped', 'reason': 'transition-active', 'paired': 0, 'animated': False, 'reducedMotion': False}
    active_state = page.evaluate('''() => {
        const overlay = document.querySelector('[data-shared-transition-layer]');
        const clone = overlay.firstElementChild;
        const style = getComputedStyle(overlay);
        return {
            pointer:style.pointerEvents, hidden:overlay.getAttribute('aria-hidden'), inert:overlay.hasAttribute('inert'),
            hit:!overlay.contains(document.elementFromPoint(300, 150)),
            noForms:!clone.querySelector('input,button,select,textarea,a,[id],[name],[tabindex],[data-act]'),
            iconForms:!clone.querySelector('input,button'),
            source:getComputedStyle(document.querySelector('#source [data-shared]')).visibility,
            target:getComputedStyle(document.querySelector('#target [data-shared]')).visibility,
            roots:[document.querySelector('#source').hasAttribute('inert'), document.querySelector('#target').hasAttribute('inert')],
            radius:getComputedStyle(clone).borderRadius,
            value:[...clone.querySelectorAll('span')].some(el => el.textContent.includes('long keyword')),
            frames:clone.getAnimations()[0].effect.getKeyframes(),
            valueFrames:clone.querySelector('.shared-field-value').getAnimations()[0].effect.getKeyframes(),
            valueStyle:{fontSize:getComputedStyle(clone.querySelector('.shared-field-value')).fontSize,
                padding:getComputedStyle(clone.querySelector('.shared-field-value')).paddingInline,
                radius:getComputedStyle(clone.querySelector('.shared-field-value')).borderRadius},
            targetInputStyle:{fontSize:getComputedStyle(document.querySelector('#target-input')).fontSize,
                height:getComputedStyle(document.querySelector('#target-input')).height,
                padding:getComputedStyle(document.querySelector('#target-input')).paddingInline,
                radius:getComputedStyle(document.querySelector('#target-input')).borderRadius},
            targetScroll:document.querySelector('#target-input').scrollLeft,
            shortcutFrames:clone.querySelector('.search-field-shortcut').getAnimations()[0].effect.getKeyframes(),
            geometry:[pairs[0].sourceRect, pairs[0].targetRect].map(r => [r.width + 'px', r.height + 'px']),
        };
    }''')
    frames = active_state.pop('frames')
    geometry = active_state.pop('geometry')
    value_frames = active_state.pop('valueFrames')
    target_style = active_state.pop('targetInputStyle')
    target_scroll = active_state.pop('targetScroll')
    shortcut_frames = active_state.pop('shortcutFrames')
    assert float(shortcut_frames[0]['opacity']) <= 0.01 and float(shortcut_frames[-1]['opacity']) >= 0.99, shortcut_frames
    assert target_scroll == 24, target_scroll
    active_state.pop('valueStyle')
    assert active_state == {
        'pointer': 'none', 'hidden': 'true', 'inert': True, 'hit': True, 'noForms': True,
        'iconForms': True, 'source': 'hidden', 'target': 'hidden', 'roots': [True, True], 'radius': '12px', 'value': True,
    }, active_state
    assert [[frame['width'], frame['height']] for frame in frames] == geometry, frames
    assert all('scale' not in frame['transform'] for frame in frames), frames
    last_value = value_frames[-1]
    assert last_value['fontSize'] == target_style['fontSize'], value_frames
    assert last_value['height'] == target_style['height'], value_frames
    assert last_value['paddingInlineStart'] == target_style['padding'].split()[0], value_frames
    assert last_value['borderRadius'] == target_style['radius'], value_frames
    page.evaluate('transition.finishSharedTransition()')
    page.evaluate('firstPromise')
    expect(page.locator('[data-shared-transition-layer]')).to_have_count(0)
    final_state = page.evaluate('''() => ({
        sourceStyle:document.querySelector('#source [data-shared]').style.cssText,
        targetStyle:document.querySelector('#target [data-shared]').style.cssText,
        sourceInert:document.querySelector('#source').getAttribute('inert'),
        targetInert:document.querySelector('#target').hasAttribute('inert'),
        sourceVisible:getComputedStyle(document.querySelector('#source [data-shared]')).visibility,
        targetVisible:getComputedStyle(document.querySelector('#target [data-shared]')).visibility,
        focus:document.activeElement.id,
    })''')
    assert final_state == {
        'sourceStyle': 'color: rgb(18, 34, 51);', 'targetStyle': '',
        'sourceInert': 'page-owned', 'targetInert': False,
        'sourceVisible': 'visible', 'targetVisible': 'visible', 'focus': 'target-input',
    }, final_state

    # Reduced motion performs the focus handoff without creating any layer.
    result = page.evaluate('''async () => {
        document.querySelector('#target-input').blur();
        const target = document.querySelector('#target');
        target.setAttribute('inert', 'target-owned');
        const result = await transition.startSharedTransition({
            sourceRoot:document.querySelector('#source'), targetRoot:target, reducedMotion:true,
        });
        return {result, layers:document.querySelectorAll('[data-shared-transition-layer]').length,
            focus:document.activeElement.id, sourceInert:document.querySelector('#source').getAttribute('inert'),
            targetInert:target.getAttribute('inert')};
    }''')
    assert result == {'result': {'status': 'completed', 'reason': None, 'paired': 1, 'animated': False, 'reducedMotion': True},
                      'layers': 0, 'focus': 'target-input', 'sourceInert': 'page-owned', 'targetInert': 'target-owned'}
    page.evaluate("document.querySelector('#target').removeAttribute('inert')")

    # External cancellation and exceptions both settle through the same cleanup.
    result = page.evaluate('''async () => {
        const controller = new AbortController();
        const pending = transition.startSharedTransition({
            sourceRoot:document.querySelector('#source'), targetRoot:document.querySelector('#target'), signal:controller.signal,
        });
        controller.abort();
        const cancelled = await pending;
        const missing = await transition.startSharedTransition({sourceRoot:document.querySelector('#source'), targetRoot:document.createElement('section')});
        return {cancelled, layers:document.querySelectorAll('[data-shared-transition-layer]').length,
            missing, targetInert:document.querySelector('#target').hasAttribute('inert')};
    }''')
    assert result['cancelled']['status'] == 'cancelled'
    assert result['missing']['status'] == 'skipped'
    assert result['layers'] == 0
    assert result['targetInert'] is False

    failed = page.evaluate('''async () => {
        const source = document.querySelector('#source [data-shared]');
        Object.defineProperty(source, 'childNodes', {configurable:true, get() { throw new Error('clone-fixture-failure'); }});
        const result = await transition.startSharedTransition({
            sourceRoot:document.querySelector('#source'), targetRoot:document.querySelector('#target'), duration:30,
        });
        delete source.childNodes;
        return {result, layers:document.querySelectorAll('[data-shared-transition-layer]').length,
            targetInert:document.querySelector('#target').hasAttribute('inert')};
    }''')
    assert failed['result']['status'] == 'failed' and failed['result']['reason'] == 'clone-fixture-failure', failed
    assert failed['layers'] == 0 and failed['targetInert'] is False, failed

    completed = page.evaluate('''async () => {
        const result = await transition.startSharedTransition({
            sourceRoot:document.querySelector('#source'), targetRoot:document.querySelector('#target'), duration:30,
        });
        return {result, layers:document.querySelectorAll('[data-shared-transition-layer]').length,
            targetInert:document.querySelector('#target').hasAttribute('inert'),
            targetVisibility:getComputedStyle(document.querySelector('#target [data-shared]')).visibility,
            focus:document.activeElement.id};
    }''')
    assert completed == {'result': {'status': 'completed', 'reason': None, 'paired': 1, 'animated': True, 'reducedMotion': False},
                         'layers': 0, 'targetInert': False, 'targetVisibility': 'visible', 'focus': 'target-input'}
    print('Shared transition: measurement, pairing, inert overlay, cancellation, reduced motion and cleanup passed')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser-path', help='Path to a Chromium-based browser executable.')
    args = parser.parse_args()
    handler = partial(QuietHandler, directory=str(WEB_ROOT))
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=args.browser_path) if args.browser_path else playwright.chromium.launch()
            try:
                page = browser.new_page(viewport={'width': 1000, 'height': 700})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                check_layer(page, f'http://127.0.0.1:{server.server_port}')
                assert not errors, errors
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
