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

    immediate = page.evaluate('''async () => {
        const original = Element.prototype.animate;
        let cancelled = 0;
        Element.prototype.animate = function(...args) {
            const animation = original.apply(this, args);
            animation.cancel();
            cancelled++;
            return animation;
        };
        try {
            const result = await Promise.race([
                transition.startSharedTransition({
                    sourceRoot:document.querySelector('#source'), targetRoot:document.querySelector('#target'), duration:1000,
                }),
                new Promise(resolve => setTimeout(() => resolve({status:'timeout'}), 500)),
            ]);
            return {result, cancelled, layers:document.querySelectorAll('[data-shared-transition-layer]').length,
                targetInert:document.querySelector('#target').hasAttribute('inert'),
                sourceVisibility:getComputedStyle(document.querySelector('#source [data-shared]')).visibility,
                focus:document.activeElement.id};
        } finally {
            Element.prototype.animate = original;
        }
    }''')
    assert immediate['result']['status'] == 'cancelled', immediate
    assert immediate['cancelled'] > 0 and immediate['layers'] == 0, immediate
    assert immediate['targetInert'] is False and immediate['sourceVisibility'] == 'visible', immediate
    assert immediate['focus'] == 'target-input', immediate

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


def check_group_capture(page, base_url):
    page.goto(base_url + '/ui/shared-transition.mjs')
    page.set_content('''<!doctype html><html><head><style>
        body { margin:0; font:14px sans-serif; }
        #source, #target { position:fixed; top:20px; left:20px; width:240px; height:160px; overflow:auto; }
        #target { left:400px; }
        .group-card { height:60px; margin-bottom:12px; background:#fff; }
        #target .group-card { width:200px; }
        .spacer { height:140px; }
      </style></head><body><div id="source"></div><div id="target"></div></body>''')
    result = page.evaluate('''async () => {
        const transition = await import('/ui/shared-transition.mjs');
        const source = document.querySelector('#source');
        const target = document.querySelector('#target');
        const ids = ['g0','g1','g2','g3','g4','g5','g6','@unfiled'];
        source.innerHTML = ids.map((id, index) => `<section class="group-card" data-shared="tag-group" data-shared-id="${id}"${index === 1 ? ' style="margin-top:100px"' : ''}>${id}</section>`).join('');
        // Reordered targets; g2 and later source cards are below the source clip.
        target.innerHTML = ['@unfiled','g0','g1',...ids.slice(2)].map(id =>
            `<section class="group-card" data-shared="tag-group" data-shared-id="${id}">${id}</section>`).join('');
        sourceCaptures = transition.captureSharedRects(source, transition.GROUP_CARD_SELECTOR);
        targetCaptures = transition.captureSharedRects(target, transition.GROUP_CARD_SELECTOR);
        const pairs = transition.pairGroupTransitions(sourceCaptures, targetCaptures, {extraIds:['@unfiled']});
        const snapshot = pairs.map(pair => ({id:pair.id, sourceX:pair.sourceRect.x, targetX:pair.targetRect.x,
            visible:pair.visible, targetText:pair.target.textContent}));
        return {pairs:snapshot, g0Visible:sourceCaptures[0].visible, g1Visible:sourceCaptures[1].visible,
            clippedPairs:pairs.map(pair => pair.id)};
    }''')
    assert result['g0Visible'] is True and result['g1Visible'] is False, result
    assert result['clippedPairs'] == ['g0'], result
    assert result['pairs'][0]['targetText'] == 'g0', result
    assert all(pair['visible'] for pair in result['pairs']), result
    print('Group capture: clipping, identity pairing and reordered targets passed')


def check_group_flip(page, base_url):
    page.goto(base_url + '/ui/shared-transition.mjs')
    page.set_content('''<!doctype html><html><head><style>
        body { margin:0; font:14px sans-serif; }
        #source { position:fixed; left:60px; top:220px; }
        #target { position:fixed; left:620px; top:70px; }
        .group-card { box-sizing:border-box; background:#fff; border:2px solid #336699; padding:12px; }
        #source .group-card { width:360px; height:150px; }
        #target .group-card { width:210px; height:110px; }
        .group-card-name { font-size:24px; margin:8px; }
        #target .group-card-name { font-size:16px; margin:4px; }
        .group-card-content { padding:8px; }
        .tag { display:inline-block; margin:2px; padding:3px; border-radius:8px; background:#eee; }
      </style></head><body>
        <section id="source"><div data-shared="search-field" style="width:100px;height:20px"></div><section class="group-card" data-shared="tag-group" data-shared-id="g1" data-variant="wide" style="--gc:#336699;color:rgb(17, 34, 51)">
          <div class="group-card-header"><h3 class="group-card-name">Source group</h3></div>
          <div class="group-card-content"><button class="tag">source-only</button></div>
        </section><section class="group-card" data-shared="tag-group" data-shared-id="unpaired">Unpaired</section></section>
        <section id="target"><div data-shared="search-field" style="width:100px;height:20px"></div><section class="group-card" data-shared="tag-group" data-shared-id="g1" data-variant="compact">
          <div class="group-card-header"><h3 class="group-card-name">Target group</h3><span>3</span></div>
          <div class="group-card-content"><button class="tag">alpha</button><button class="tag">beta</button></div>
        </section></section>
      </body></html>''')
    page.evaluate('''async () => {
        window.transition = await import('/ui/shared-transition.mjs');
        const sourceRoot = document.querySelector('#source');
        const targetRoot = document.querySelector('#target');
        window.sourceCard = sourceRoot.querySelector('[data-shared-id="g1"]');
        window.targetCard = targetRoot.querySelector('[data-shared-id="g1"]');
        window.originalStyle = sourceCard.getAttribute('style');
        const box = element => {
          const rect = element.getBoundingClientRect();
          return {x:rect.x, y:rect.y, width:rect.width, height:rect.height};
        };
        window.targetCardBox = box(targetCard);
        window.targetHeaderBox = box(targetCard.querySelector('.group-card-header'));
        window.pairs = transition.pairGroupTransitions(
            transition.captureSharedRects(sourceRoot, transition.GROUP_CARD_SELECTOR),
            transition.captureSharedRects(targetRoot, transition.GROUP_CARD_SELECTOR));
        window.pending = transition.startSharedTransition({sourceRoot, targetRoot, groupPairs:pairs,
            duration:400, focusTarget:null});
        const layer = document.querySelector('[data-shared-transition-layer]');
        window.clone = layer.querySelector('[data-shared-group-clone]');
        window.content = layer.querySelector('[data-shared-group-content]');
        for (const animation of layer.getAnimations({subtree:true})) {
            animation.pause();
            animation.currentTime = 0;
        }
    }''')
    state = page.evaluate('''() => ({
        layers:document.querySelectorAll('[data-shared-transition-layer]').length,
        sourceText:clone.textContent, targetText:content.textContent,
        controls:content.querySelectorAll('input,button,select,textarea,a,[id],[name],[tabindex]').length,
        source:getComputedStyle(sourceCard).visibility, target:getComputedStyle(targetCard).visibility,
        inert:[document.querySelector('#source').hasAttribute('inert'), document.querySelector('#target').hasAttribute('inert')],
        radius:getComputedStyle(clone).borderRadius, color:clone.style.getPropertyValue('--gc'),
    })''')
    assert state == {'layers':1, 'sourceText':'', 'targetText':'Target group3alphabeta',
                     'controls':0, 'source':'hidden', 'target':'hidden', 'inert':[True, True], 'radius':'0px',
                     'color':'#336699'}, state
    midpoint = page.evaluate('''() => {
        for (const animation of document.querySelector('[data-shared-transition-layer]').getAnimations({subtree:true})) animation.currentTime = 100;
        const shell = clone.getAnimations()[0].effect.getKeyframes();
        const contentFrames = content.getAnimations()[0].effect.getKeyframes();
        const name = content.querySelector('.group-card-name');
        return {opacity:getComputedStyle(content).opacity, transform:getComputedStyle(clone).transform,
            fontSize:getComputedStyle(name).fontSize, visibility:getComputedStyle(name).visibility,
            renderedWidth:content.querySelector('.group-card-header').getBoundingClientRect().width,
            targetWidth:targetHeaderBox.width,
            frames:shell, contentFrames};
    }''')
    assert midpoint['opacity'] == '0', midpoint
    assert midpoint['fontSize'] == '16px' and midpoint['visibility'] == 'visible', midpoint
    assert abs(midpoint['renderedWidth'] - midpoint['targetWidth']) < 1, midpoint
    assert all('scale' not in frame['transform'] for frame in midpoint['frames']), midpoint
    assert [frame['width'] for frame in midpoint['frames']] == ['360px', '210px'], midpoint
    assert [float(frame['opacity']) for frame in midpoint['contentFrames']] == [0, 0, 1], midpoint
    late = page.evaluate('''() => {
        for (const animation of document.querySelector('[data-shared-transition-layer]').getAnimations({subtree:true})) animation.currentTime = 300;
        return {opacity:getComputedStyle(content).opacity,
            transform:getComputedStyle(content.querySelector('.group-card-name')).transform};
    }''')
    assert 0 < float(late['opacity']) < 1, late
    assert late['transform'] in ('', 'none'), late
    landed = page.evaluate('''async () => {
        for (const animation of document.querySelector('[data-shared-transition-layer]').getAnimations({subtree:true})) animation.currentTime = 400;
        const box = element => {
          const rect = element.getBoundingClientRect();
          return {x:rect.x, y:rect.y, width:rect.width, height:rect.height};
        };
        return {shell:box(clone), header:box(content.querySelector('.group-card-header')),
            targetShell:targetCardBox, targetHeader:targetHeaderBox};
    }''')
    for key in ('shell', 'header'):
        for axis in ('x', 'y', 'width', 'height'):
            assert abs(landed[key][axis] - landed['target' + key.capitalize()][axis]) < 1, landed
    result = page.evaluate('''async () => {
        for (const animation of document.querySelector('[data-shared-transition-layer]').getAnimations({subtree:true})) animation.finish();
        const result = await pending;
        return {result, layers:document.querySelectorAll('[data-shared-transition-layer]').length,
            style:sourceCard.getAttribute('style'), source:getComputedStyle(sourceCard).visibility,
            target:getComputedStyle(targetCard).visibility,
            inert:[document.querySelector('#source').hasAttribute('inert'), document.querySelector('#target').hasAttribute('inert')]};
    }''')
    assert result == {'result':{'status':'completed', 'reason':None, 'paired':1, 'animated':True, 'reducedMotion':False},
                      'layers':0, 'style':'--gc:#336699;color:rgb(17, 34, 51)', 'source':'visible', 'target':'visible',
                      'inert':[False, False]}, result

    cancelled = page.evaluate('''async () => {
        const pending = transition.startSharedTransition({sourceRoot:document.querySelector('#source'),
            targetRoot:document.querySelector('#target'), groupPairs:pairs, duration:400, focusTarget:null});
        const result = await transition.finishSharedTransition();
        const settled = await pending;
        return {result, settled, layers:document.querySelectorAll('[data-shared-transition-layer]').length,
            source:getComputedStyle(sourceCard).visibility, target:getComputedStyle(targetCard).visibility,
            inert:[document.querySelector('#source').hasAttribute('inert'), document.querySelector('#target').hasAttribute('inert')]};
    }''')
    assert cancelled['result']['status'] == cancelled['settled']['status'] == 'cancelled', cancelled
    assert cancelled['layers'] == 0 and cancelled['source'] == cancelled['target'] == 'visible', cancelled
    assert cancelled['inert'] == [False, False], cancelled
    print('Group FLIP: stable shell, unscaled late content, identity pairing and cleanup passed')


def check_selected_tag_flip(page, base_url):
    page.goto(base_url + '/ui/shared-transition.mjs')
    page.set_content('''<!doctype html><html><head><meta charset="utf-8"><style>
        body { margin:0; font:14px sans-serif; }
        #source { position:fixed; left:50px; top:180px; width:420px; }
        #target { position:fixed; left:620px; top:60px; width:220px; }
        .tag { box-sizing:border-box; display:inline-flex; align-items:center; gap:4px; height:24px;
               padding:0 8px; border:1px solid #ccc; border-radius:6px; background:#fff; color:#123; }
        .tag-chip { width:120px; }
        .tag-option { width:190px; height:30px; }
        .tag-option[data-selection="exclude"] { color:#a30; background:#fee; border-color:#a30; }
        .tag-count { margin-left:auto; font-size:10px; }
        .group-card { margin-top:330px; padding:8px; background:#fafafa; }
        #source .search-field, #target .search-field { width:100px; height:20px; }
      </style></head><body>
        <section id="source"><div class="search-field" data-shared="search-field"></div>
          <div id="tray"><button class="tag tag-chip" data-shared="tag" data-shared-id="alpha" data-variant="chip" data-field="include"><span class="tag-name">Alpha</span><span>×</span></button>
          <button class="tag tag-chip" data-shared="tag" data-shared-id="beta" data-variant="chip" data-field="exclude"><span class="tag-name">− Beta</span><span>×</span></button></div>
          <section class="group-card" data-shared="tag-group" data-shared-id="g1"><div>Source group</div></div></section>
        </section>
        <section id="target"><div class="search-field" data-shared="search-field"></div>
          <section class="group-card" data-shared="tag-group" data-shared-id="g1"><div>Target group</div>
            <button class="tag tag-option" data-shared="tag" data-shared-id="alpha" data-variant="compact" data-selection="include"><span class="tag-name">Alpha</span><span class="tag-count">7</span></button>
            <button class="tag tag-option" data-shared="tag" data-shared-id="beta" data-variant="compact" data-selection="exclude"><span class="tag-name">Beta</span><span class="tag-count">2</span></button>
          </section>
        </section>
      </body></html>''')
    page.evaluate('''async () => {
        window.transition = await import('/ui/shared-transition.mjs');
        const sourceRoot = document.querySelector('#source');
        const targetRoot = document.querySelector('#target');
        window.sourceTags = [...document.querySelectorAll('#tray [data-shared="tag"]')];
        window.targetTags = [...document.querySelectorAll('#target [data-shared="tag"]')];
        const box = element => {
          const rect = element.getBoundingClientRect();
          return {x:rect.x, y:rect.y, width:rect.width, height:rect.height};
        };
        window.sourceNameBoxes = sourceTags.map(tag => box(tag.querySelector('.tag-name')));
        window.targetNameBoxes = targetTags.map(tag => box(tag.querySelector('.tag-name')));
        window.tagPairs = transition.pairTagTransitions(
            transition.captureSharedRects(document.querySelector('#tray'), transition.TAG_CHIP_SELECTOR),
            transition.captureSharedRects(targetRoot, transition.TAG_SELECTOR));
        window.groupPairs = transition.pairGroupTransitions(
            transition.captureSharedRects(sourceRoot, transition.GROUP_CARD_SELECTOR),
            transition.captureSharedRects(targetRoot, transition.GROUP_CARD_SELECTOR));
        window.pending = transition.startSharedTransition({sourceRoot, targetRoot, groupPairs, tagPairs,
            duration:400, focusTarget:null});
        const layer = document.querySelector('[data-shared-transition-layer]');
        window.tagClones = [...layer.querySelectorAll('[data-shared-tag-clone]')];
        for (const animation of layer.getAnimations({subtree:true})) {
            animation.pause();
            animation.currentTime = 0;
        }
    }''')
    state = page.evaluate('''() => ({
        count:tagClones.length,
        ids:tagClones.map(clone => clone.dataset.sharedTagClone),
        controls:tagClones.reduce((sum, clone) => sum + clone.querySelectorAll('button,input,select,textarea,a,[id],[tabindex],[data-act]').length, 0),
        source:sourceTags.map(tag => getComputedStyle(tag).visibility),
        target:targetTags.map(tag => getComputedStyle(tag).visibility),
        groupCopies:[...document.querySelectorAll('.shared-group-content [data-shared="tag"]')].map(tag => getComputedStyle(tag).visibility),
        sourceOpacity:tagClones.map(clone => getComputedStyle(clone.querySelector('.shared-tag-source-content')).opacity),
        targetOpacity:tagClones.map(clone => getComputedStyle(clone.querySelector('.shared-tag-target-content')).opacity),
        contentVisibility:tagClones.map(clone => [...clone.querySelectorAll('.shared-tag-source-content, .shared-tag-target-content, .shared-tag-source-content *, .shared-tag-target-content *')]
            .map(element => getComputedStyle(element).visibility)),
        sourceNameBoxes:tagClones.map(clone => {
          const rect = clone.querySelector('.shared-tag-source-content .tag-name').getBoundingClientRect();
          return {x:rect.x, y:rect.y, width:rect.width, height:rect.height};
        }),
        targetText:tagClones.map(clone => clone.querySelector('.shared-tag-target-content').textContent),
        sourceText:tagClones.map(clone => clone.querySelector('.shared-tag-source-content').textContent),
        excluded:tagClones[1].dataset.selection,
    })''')
    assert state['count'] == 2 and state['ids'] == ['alpha','beta'], state
    assert state['controls'] == 0 and state['source'] == state['target'] == ['hidden','hidden'], state
    assert state['groupCopies'] == ['hidden','hidden'], state
    assert state['sourceOpacity'] == ['1','1'] and state['targetOpacity'] == ['0','0'], state
    assert all(visibility == 'visible' for group in state['contentVisibility'] for visibility in group), state
    assert state['targetText'] == ['Alpha7','Beta2'] and state['sourceText'] == ['Alpha×','− Beta×'], state
    assert state['excluded'] == 'exclude', state
    source_names = page.evaluate('sourceNameBoxes')
    for actual, expected in zip(state['sourceNameBoxes'], source_names):
        for axis in ('x', 'y', 'width', 'height'):
            assert abs(actual[axis] - expected[axis]) < 1, (actual, expected)
    middle = page.evaluate('''() => {
        for (const clone of tagClones) for (const animation of clone.getAnimations({subtree:true})) animation.currentTime = 200;
        return tagClones.map(clone => ({
            source:+getComputedStyle(clone.querySelector('.shared-tag-source-content')).opacity,
            target:+getComputedStyle(clone.querySelector('.shared-tag-target-content')).opacity,
            frames:clone.getAnimations()[0].effect.getKeyframes(),
        }));
    }''')
    assert all(item['source'] == item['target'] == 0 for item in middle), middle
    assert all('scale' not in frame['transform'] for item in middle for frame in item['frames']), middle
    late = page.evaluate('''() => {
        for (const clone of tagClones) for (const animation of clone.getAnimations({subtree:true})) animation.currentTime = 350;
        return tagClones.map(clone => +getComputedStyle(clone.querySelector('.shared-tag-target-content')).opacity);
    }''')
    assert all(0 < opacity < 1 for opacity in late), late
    landed = page.evaluate('''async () => {
        for (const clone of tagClones) for (const animation of clone.getAnimations({subtree:true})) animation.currentTime = 400;
        const box = element => {
          const rect = element.getBoundingClientRect();
          return {x:rect.x, y:rect.y, width:rect.width, height:rect.height};
        };
        return {names:tagClones.map(clone => box(clone.querySelector('.shared-tag-target-content .tag-name'))),
            targets:targetNameBoxes};
    }''')
    for actual, expected in zip(landed['names'], landed['targets']):
        for axis in ('x', 'y', 'width', 'height'):
            assert abs(actual[axis] - expected[axis]) < 1, (actual, expected)
    completed = page.evaluate('''async () => {
        for (const animation of document.querySelector('[data-shared-transition-layer]').getAnimations({subtree:true})) animation.finish();
        const result = await pending;
        return {result, layers:document.querySelectorAll('[data-shared-transition-layer]').length,
            source:sourceTags.map(tag => getComputedStyle(tag).visibility),
            target:targetTags.map(tag => getComputedStyle(tag).visibility),
            selection:targetTags.map(tag => tag.dataset.selection),
            inert:[document.querySelector('#source').hasAttribute('inert'), document.querySelector('#target').hasAttribute('inert')]};
    }''')
    assert completed == {'result':{'status':'completed','reason':None,'paired':1,'animated':True,'reducedMotion':False},
                         'layers':0,'source':['visible','visible'],'target':['visible','visible'],
                         'selection':['include','exclude'],'inert':[False,False]}, completed
    print('Selected tag FLIP: stable identity, exclusion semantics, late counts, group de-duplication and cleanup passed')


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
                check_group_capture(page, f'http://127.0.0.1:{server.server_port}')
                check_group_flip(page, f'http://127.0.0.1:{server.server_port}')
                check_selected_tag_flip(page, f'http://127.0.0.1:{server.server_port}')
                assert not errors, errors
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
