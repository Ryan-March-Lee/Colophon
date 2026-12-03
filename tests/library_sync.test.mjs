import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createLibrarySync} from '../web/library/sync.mjs';

test('an older retry cannot announce success or restore focus after a newer read fails', async () => {
  const messages = [];
  const document = {body:{}};
  let retry;
  let finishOldRead;
  let reads = 0;
  let restored = 0;
  const button = {
    ownerDocument:document,
    addEventListener(type, listener) { retry = listener; },
    set disabled(disabled) { if (disabled) document.activeElement = document.body; },
    closest:() => null,
    focus() { restored++; },
  };
  document.activeElement = button;
  const notice = {hidden:true, querySelector:() => button};
  const library = {
    isOnline:() => true,
    async refreshPapers() {
      if (++reads !== 2) throw new Error('Read failed');
      await new Promise(resolve => { finishOldRead = resolve; });
    },
    async refreshGroups() { return true; },
  };
  const {refresh} = createLibrarySync({library, notice, onRefresh() {},
    notify:message => messages.push(message), restoreFocus() { restored++; }});

  assert.equal(await refresh({committed:true}), false);
  assert.equal(notice.hidden, false);
  const oldRetry = retry();
  assert.equal(await refresh({committed:true}), false);
  finishOldRead();
  await oldRetry;
  assert.equal(notice.hidden, false);
  assert.deepEqual(messages, []);
  assert.equal(restored, 0);
});
