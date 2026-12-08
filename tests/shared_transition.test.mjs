import assert from 'node:assert/strict';
import {test} from 'node:test';
import {captureSharedRects, pairSharedElements} from '../web/ui/shared-transition.mjs';

class FakeElement {
  constructor({type, id = null, rect = {x:10, y:20, width:100, height:40}, visible = true, display = 'block', style = ''} = {}) {
    this.attributes = new Map([['data-shared', type]]);
    if (id !== null) this.attributes.set('data-shared-id', id);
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
  for (const value of [rect(0, 0, 0, 40), rect(0, 0, NaN, 40)]) {
    const element = new FakeElement({type:'search-field', rect:value});
    assert.equal(pairSharedElements([{type:'search-field', id:null, element, rect:value, visible:true}],
      [{type:'search-field', id:null, element, rect:value, visible:true}]).length, 0);
  }
});
