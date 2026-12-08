import assert from 'node:assert/strict';
import {test} from 'node:test';
import {captureSharedRects, pairSharedElements, pairGroupTransitions, pairTagTransitions,
  MAX_REGULAR_GROUP_TRANSITIONS, MAX_SELECTED_TAG_TRANSITIONS} from '../web/ui/shared-transition.mjs';
import {GROUP_PREVIEW_LIMIT} from '../web/ui/group-card.mjs';

class FakeElement {
  constructor({type, id = null, variant = null, rect = {x:10, y:20, width:100, height:40}, visible = true, display = 'block', style = ''} = {}) {
    this.attributes = new Map([['data-shared', type]]);
    if (id !== null) this.attributes.set('data-shared-id', id);
    if (variant !== null) this.attributes.set('data-variant', variant);
    this.rect = rect;
    this.display = display;
    this.visibility = visible ? 'visible' : 'hidden';
    this.inlineStyle = style;
    this.isConnected = true;
    this.ownerDocument = {defaultView:{
      innerWidth:1000,
      innerHeight:800,
      getComputedStyle:element => ({display:element.display, visibility:element.visibility}),
    }};
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  getBoundingClientRect() {
    return {x:this.rect.x, y:this.rect.y, width:this.rect.width, height:this.rect.height,
      left:this.rect.x, top:this.rect.y, right:this.rect.x + this.rect.width, bottom:this.rect.y + this.rect.height};
  }
  getClientRects() { return this.rect.width && this.rect.height ? [this.rect] : []; }
  closest() { return null; }
}

class FakeRoot {
  constructor(elements = []) {
    this.elements = elements;
    this.ownerDocument = elements[0]?.ownerDocument;
  }
  matches() { return false; }
  querySelectorAll(selector) {
    if (selector === '[data-shared]') return this.elements;
    const match = selector.match(/^\[data-shared="([^"]+)"\]$/);
    const chipMatch = selector.match(/^\[data-shared="([^"]+)"\]\[data-variant="([^"]+)"\]$/);
    if (chipMatch) return this.elements.filter(element => element.getAttribute('data-shared') === chipMatch[1] &&
      element.getAttribute('data-variant') === chipMatch[2]);
    return match ? this.elements.filter(element => element.getAttribute('data-shared') === match[1]) : [];
  }
}

const rect = (x, y, width = 100, height = 40) => ({x, y, width, height});

test('captureSharedRects measures only the requested root and reports visibility', () => {
  const source = new FakeElement({type:'tag-group', id:'g1', rect:rect(10, 20, 200, 80)});
  const hidden = new FakeElement({type:'tag', id:'t1', display:'none'});
  const offscreen = new FakeElement({type:'tag', id:'t2', rect:rect(10, 900)});
  const records = captureSharedRects(new FakeRoot([source, hidden, offscreen]));
  assert.equal(records.length, 3);
  assert.deepEqual(records[0].rect, {x:10, y:20, top:20, left:10, right:210, bottom:100, width:200, height:80});
  assert.equal(records[0].visible, true);
  assert.equal(records[1].visible, false);
  assert.equal(records[2].visible, false);
  assert.equal(records[0].element, source);
  assert.deepEqual(captureSharedRects(null), []);
});

test('pairing uses stable identity rather than names or order', () => {
  const a1 = new FakeElement({type:'tag-group', id:'a'});
  const b1 = new FakeElement({type:'tag-group', id:'b'});
  const a2 = new FakeElement({type:'tag-group', id:'a', rect:rect(200, 0)});
  const b2 = new FakeElement({type:'tag-group', id:'b', rect:rect(400, 0)});
  const pairs = pairSharedElements(captureSharedRects(new FakeRoot([a1, b1])), captureSharedRects(new FakeRoot([b2, a2])));
  assert.deepEqual(pairs.map(pair => pair.id), ['a', 'b']);
  assert.equal(pairs[0].source, a1);
  assert.equal(pairs[0].target, a2);
  assert.equal(pairs[0].sourceRect.x, 10);
  assert.equal(pairs[0].targetRect.x, 200);
});

test('the workspace preview and group handoff budget share one limit', () => {
  assert.equal(MAX_REGULAR_GROUP_TRANSITIONS, GROUP_PREVIEW_LIMIT);
});

test('group pairing caps regular cards, allows one unfiled extra, and does not spend budget on absent or hidden targets', () => {
  const ids = ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', '@unfiled'];
  const sources = ids.map((id, index) => new FakeElement({type:'tag-group', id, rect:rect(index * 120, 0)}));
  const targets = [...sources].reverse().map(source => new FakeElement({
    type:'tag-group', id:source.getAttribute('data-shared-id'), rect:rect(600, 300),
  }));
  const pairs = pairGroupTransitions(captureSharedRects(new FakeRoot(sources)), captureSharedRects(new FakeRoot(targets)),
    {extraIds:['@unfiled']});
  assert.deepEqual(pairs.map(pair => pair.id), ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', '@unfiled']);
  assert.equal(pairs[0].source, sources[0]);
  assert.equal(pairs[0].target, targets.at(-1));
  assert.equal(pairs[0].visible, true);
  assert.equal(pairs[0].sourceVisible, true);
  assert.equal(pairs[0].targetVisible, true);

  const withoutTargets = targets.filter(target => !['g0', 'g5'].includes(target.getAttribute('data-shared-id')));
  withoutTargets.find(target => target.getAttribute('data-shared-id') === 'g1').visibility = 'hidden';
  const refilled = pairGroupTransitions(captureSharedRects(new FakeRoot(sources)), captureSharedRects(new FakeRoot(withoutTargets)),
    {extraIds:['@unfiled']});
  assert.deepEqual(refilled.map(pair => pair.id), ['g2', 'g3', 'g4', 'g6', '@unfiled']);
});

test('selected tag pairing uses stable IDs, skips unavailable targets and caps the fixed timeline', () => {
  const ids = Array.from({length:MAX_SELECTED_TAG_TRANSITIONS + 4}, (_, index) => 'tag-' + index);
  const sources = ids.map((id, index) => new FakeElement({type:'tag', id, rect:rect(index * 50, 0, 40, 24)}));
  const targets = [...sources].reverse().map(source => new FakeElement({
    type:'tag', id:source.getAttribute('data-shared-id'), rect:rect(300, 100, 120, 30),
  }));
  const unavailable = targets.filter(target => !['tag-0', 'tag-1', 'tag-9'].includes(target.getAttribute('data-shared-id')));
  unavailable.find(target => target.getAttribute('data-shared-id') === 'tag-2').visibility = 'hidden';
  const pairs = pairTagTransitions(captureSharedRects(new FakeRoot(sources)), captureSharedRects(new FakeRoot(unavailable)));
  assert.equal(pairs.length, MAX_SELECTED_TAG_TRANSITIONS);
  assert.deepEqual(pairs.map(pair => pair.id), ids.filter(id => !['tag-0', 'tag-1', 'tag-2', 'tag-9'].includes(id))
    .slice(0, MAX_SELECTED_TAG_TRANSITIONS));
  assert.equal(pairs[0].target.getAttribute('data-shared-id'), 'tag-3');
  assert.ok(pairs.every(pair => pair.sourceRect.width === 40 && pair.targetRect.width === 120));
});

test('search-field is an ID-less singleton and duplicates never fall back to order', () => {
  const source = new FakeElement({type:'search-field'});
  const target = new FakeElement({type:'search-field'});
  assert.equal(pairSharedElements(captureSharedRects(new FakeRoot([source])), captureSharedRects(new FakeRoot([target]))).length, 1);
  assert.equal(pairSharedElements(captureSharedRects(new FakeRoot([source, new FakeElement({type:'search-field'})])), captureSharedRects(new FakeRoot([target]))).length, 0);
  assert.equal(pairSharedElements(captureSharedRects(new FakeRoot([source])), captureSharedRects(new FakeRoot([]))).length, 0);
});

test('missing IDs, duplicate IDs, invisible targets and missing targets are skipped', () => {
  const valid = new FakeElement({type:'tag', id:'valid'});
  const duplicate = new FakeElement({type:'tag', id:'duplicate'});
  const missing = new FakeElement({type:'tag'});
  const sources = captureSharedRects(new FakeRoot([valid, duplicate, duplicate, missing]));
  const targets = captureSharedRects(new FakeRoot([
    new FakeElement({type:'tag', id:'valid', visible:false}),
    new FakeElement({type:'tag', id:'duplicate'}),
    new FakeElement({type:'tag', id:'missing'}),
  ]));
  assert.deepEqual(pairSharedElements(sources, targets), []);
  assert.equal(pairSharedElements(sources.slice(0, 1), captureSharedRects(new FakeRoot([new FakeElement({type:'tag', id:'valid'})]))).length, 1);
});

test('zero-sized and non-finite rectangles cannot become animations', () => {
  for (const value of [rect(0, 0, 0, 40), rect(0, 0, NaN, 40), rect(0, 0, Infinity, 40), rect(0, 0, 100, -1)]) {
    const element = new FakeElement({type:'search-field', rect:value});
    assert.equal(pairSharedElements([{type:'search-field', id:null, element, rect:value, visible:true}],
      [{type:'search-field', id:null, element, rect:value, visible:true}]).length, 0);
  }
});

test('renamed tags and reordered groups pair by identity and carry destination content', () => {
  const renamedSource = new FakeElement({type:'tag', id:'stable', variant:'chip', style:'name:Old name'});
  const renamedTarget = new FakeElement({type:'tag', id:'stable', variant:'compact', style:'name:New name'});
  const [pair] = pairTagTransitions(
    captureSharedRects(new FakeRoot([renamedSource])), captureSharedRects(new FakeRoot([renamedTarget])));
  assert.equal(pair.id, 'stable');
  assert.equal(pair.source, renamedSource);
  assert.equal(pair.target, renamedTarget);
  assert.notEqual(pair.source.getAttribute('data-variant'), pair.target.getAttribute('data-variant'));
  assert.notEqual(pair.source.inlineStyle, pair.target.inlineStyle);

  const sourceGroup = new FakeElement({type:'tag-group', id:'g'});
  const targetGroup = new FakeElement({type:'tag-group', id:'g', variant:'compact', style:'name:Renamed group'});
  const [groupPair] = pairGroupTransitions(captureSharedRects(new FakeRoot([sourceGroup])),
    captureSharedRects(new FakeRoot([targetGroup])));
  assert.equal(groupPair.target, targetGroup);
});

test('zero, single and many groups have explicit fallback budgets', () => {
  const capture = ids => captureSharedRects(new FakeRoot(ids.map(id => new FakeElement({type:'tag-group', id}))));
  assert.deepEqual(pairGroupTransitions(capture([]), capture([])), []);
  assert.deepEqual(pairGroupTransitions(capture(['only']), capture(['only'])).map(pair => pair.id), ['only']);
  const ids = Array.from({length:MAX_REGULAR_GROUP_TRANSITIONS * 3}, (_, index) => 'g' + index);
  const pairs = pairGroupTransitions(capture(ids), capture(ids));
  assert.equal(pairs.length, MAX_REGULAR_GROUP_TRANSITIONS);
  assert.deepEqual(pairs.map(pair => pair.id), ids.slice(0, MAX_REGULAR_GROUP_TRANSITIONS));
  assert.deepEqual(pairGroupTransitions(capture(ids), capture(ids), {maxRegularGroups:0}), []);
  assert.equal(pairGroupTransitions(capture(ids), capture(ids), {extraIds:ids}).length, ids.length,
    'caller-supplied extra identities may exceed the regular budget');
});

test('malformed capture collections are ignored instead of breaking the handoff', () => {
  const element = new FakeElement({type:'tag-group', id:'g'});
  const record = {type:'tag-group', id:'g', element, rect:rect(0, 0), visible:true};
  for (const invalid of [null, undefined, {}, [null], [undefined], [{}], [{type:''}], [{type:'tag-group'}],
    [{type:'tag-group', id:42}]]) {
    assert.deepEqual(pairSharedElements(invalid, [record]), []);
    assert.deepEqual(pairSharedElements([record], invalid), []);
  }
  assert.equal(pairSharedElements(new Set([record]), new Map()).length, 0);
  assert.deepEqual(pairGroupTransitions([record], [record], {maxRegularGroups:-1}).map(pair => pair.id), ['g']);
});
