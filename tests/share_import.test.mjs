import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createShareImport} from '../web/features/transfer/share-import.mjs';

test('share import exposes an opener API and returns focus to the supplied control', () => {
  const listeners = new Map();
  const documentListeners = new Map();
  const ownerDocument = {addEventListener(type, listener) { documentListeners.set(type, listener); }};
  let opened = null;
  let closed = null;
  let focusCount = 0;
  const card = {focus() { focusCount += 1; }};
  const root = {
    classList:{add() {}},
    innerHTML:'',
    querySelector(selector) { return selector === '.import-card' ? card : null; },
    addEventListener(type, listener) { listeners.set(type, listener); },
    ownerDocument,
  };
  const dialog = {
    root,
    isOpen:panel => opened === panel,
    open(panel) { opened = panel; },
    close(panel, anchor) { closed = {panel, anchor}; opened = null; },
  };
  const api = createShareImport({dialog, browser:{}, pdfImport:{}, requestJSON:() => {},
    escapeHTML:String, isOnline:() => true, notify() {}, refreshLibrary:async () => {}, onImported() {}});
  const anchor = {focus() {}};
  assert.equal(typeof api.open, 'function');
  api.open(anchor);
  const panel = opened;
  assert.ok(panel);
  assert.equal(focusCount, 1);
  listeners.get('click')({target:{closest:() => ({dataset:{act:'share-close'}})}});
  assert.deepEqual(closed, {panel, anchor});
  assert.equal(closed.anchor, anchor);
  assert.equal(typeof documentListeners.get('click'), 'function', 'existing delegated import triggers remain installed');
});
