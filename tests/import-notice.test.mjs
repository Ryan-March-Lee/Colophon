import test from 'node:test';
import assert from 'node:assert/strict';
import {createImportNotice} from '../web/features/transfer/import-notice.mjs';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem:key => values.get(key) ?? null,
    setItem:(key, value) => values.set(key, value),
    removeItem:key => values.delete(key),
  };
}

function element() {
  return {
    hidden:true, innerHTML:'', dataset:{}, handlers:{},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    contains() { return true; },
    closest() { return this; },
    focus() {},
    replaceChildren() { this.innerHTML = ''; },
  };
}

function setup({session = memoryStorage(), local = memoryStorage()} = {}) {
  const root = element();
  const counts = {review:3, untagged:12, total:15};
  let organizing = false, opened = 0, organized = 0;
  const notice = createImportNotice({root, getPendingCounts:() => counts,
    isOrganizing:() => organizing, openOrganize:() => organized++, openImport:() => opened++,
    escapeHTML:String, sessionStorage:session, localStorage:local});
  return {notice, root, counts, session, local,
    organize:value => { organizing = value; if(organizing) notice.clear(); notice.sync(); }, clicks:() => [opened, organized]};
}

const click = (root, act) => root.handlers.click({target:{closest:() => ({dataset:{act}})}, stopPropagation() {}});

test('first import stays visible, renders counts, and persists across sync', () => {
  const {notice, root, counts} = setup();
  assert.equal(notice.show({imported:8}), true);
  assert.equal(root.hidden, false);
  assert.match(root.innerHTML, /已导入 8 篇文献，书库还有 15 篇待整理/);
  assert.match(root.innerHTML, /待补全 3 · 未打标 12/);
  assert.match(root.innerHTML, /补全信息并添加标签后/);
  counts.total = 16;
  notice.sync();
  assert.match(root.innerHTML, /还有 16 篇待整理/);
  assert.equal(root.hidden, false);
});

test('later imports omit the explanation and update the same notice', () => {
  const {notice, root} = setup();
  notice.show({imported:8});
  notice.show({imported:2});
  assert.match(root.innerHTML, /已导入 2 篇/);
  assert.doesNotMatch(root.innerHTML, /补全信息并添加标签后/);
});

test('actions organize, continue import, and dismiss without auto-expiry', () => {
  const {notice, root, clicks} = setup();
  notice.show({imported:8});
  click(root, 'import-continue');
  click(root, 'import-start-organize');
  click(root, 'import-dismiss');
  assert.deepEqual(clicks(), [1, 1]);
  assert.equal(root.hidden, true);
});

test('organizing hides and clears the notice; zero pending hides it', () => {
  const {notice, root, counts, organize, session} = setup();
  notice.show({imported:8});
  organize(true);
  assert.equal(root.hidden, true);
  organize(false);
  assert.equal(root.hidden, true);
  assert.equal(session.getItem('colophon:import-notice'), null);
  notice.show({imported:2});
  counts.total = 0;
  notice.sync();
  assert.equal(root.hidden, true);
});

test('session notice restores after reload, but storage failures fall back to memory', () => {
  const session = memoryStorage();
  const first = setup({session});
  first.notice.show({imported:8});
  const restored = setup({session});
  restored.notice.sync();
  assert.equal(restored.notice.visible(), true);
  assert.match(restored.root.innerHTML, /已导入 8 篇/);

  const unavailable = {getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); }};
  const fallback = setup({session:unavailable, local:unavailable});
  assert.equal(fallback.notice.show({imported:1}), true);
  assert.equal(fallback.notice.visible(), true);
  fallback.notice.clear();
  assert.equal(fallback.notice.visible(), false);
});

test('imports made while organizing are hidden there and restored on return', () => {
  const {notice, root, organize} = setup();
  organize(true);
  assert.equal(notice.show({imported:2}), true);
  assert.equal(root.hidden, true);
  organize(false);
  assert.equal(root.hidden, false);
  assert.match(root.innerHTML, /已导入 2 篇/);
});

test('restored notice survives construction before the library has loaded', () => {
  const session = memoryStorage();
  setup({session}).notice.show({imported:8});
  const root = element();
  const counts = {review:0, untagged:0, total:0};
  const notice = createImportNotice({root, getPendingCounts:() => counts,
    isOrganizing:() => false, openOrganize() {}, openImport() {}, escapeHTML:String, sessionStorage:session});
  counts.total = 2;
  notice.sync();
  assert.equal(root.hidden, false);
  assert.match(root.innerHTML, /已导入 8 篇/);
});

test('zero imports and already-complete libraries do not show a notice', () => {
  const {notice, root, counts} = setup();
  assert.equal(notice.show({imported:0}), false);
  counts.total = 0;
  assert.equal(notice.show({imported:8}), false);
  assert.equal(root.hidden, true);
});
