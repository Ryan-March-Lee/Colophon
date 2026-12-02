import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createWriteQueue} from '../web/library/writes.mjs';
import {createUpdateSettings} from '../web/features/settings/update.mjs';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return {promise, resolve, reject};
}

test('flush waits for the active save and writes edits queued during that request', async () => {
  const requests = [];
  const queue = createWriteQueue({
    request: (_url, options) => {
      const result = deferred();
      requests.push({body: JSON.parse(options.body), result});
      return result.promise;
    },
    isDeleted: () => false,
    onSaveError: () => {},
  });

  queue.schedulePatch('paper-1', {note_md: 'first'});
  const flush = queue.flushPendingWrites();
  await Promise.resolve();
  assert.deepEqual(requests.map(({body}) => body), [{note_md: 'first'}]);

  queue.schedulePatch('paper-1', {note_md: 'latest', starred:true});
  requests[0].result.resolve({ok: true});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests.map(({body}) => body), [
    {note_md: 'first'},
    {note_md: 'latest', starred:true},
  ]);

  requests[1].result.resolve({ok: true});
  await flush;
  assert.equal(queue.hasPendingField('paper-1', 'note_md'), false);
});

test('failed writes restore their fields so a later flush can retry them', async () => {
  let fail = true;
  const sent = [];
  const queue = createWriteQueue({
    request: async (_url, options) => {
      sent.push(JSON.parse(options.body));
      if (fail) throw new Error('offline');
      return {ok: true};
    },
    isDeleted: () => false,
    onSaveError: () => {},
  });

  queue.schedulePatch('paper-2', {note_md: 'unsaved', starred:true});
  await assert.rejects(queue.flushPendingWrites(), /offline/);
  assert.equal(queue.hasPendingField('paper-2', 'note_md'), true);

  fail = false;
  await queue.flushPendingWrites();
  assert.deepEqual(sent, [{note_md: 'unsaved', starred:true}, {note_md: 'unsaved', starred:true}]);
  assert.equal(queue.hasPendingField('paper-2', 'note_md'), false);
});

test('discarded items are not restored when an in-flight write fails', async () => {
  let deleted = false;
  const result = deferred();
  const queue = createWriteQueue({
    request: () => result.promise,
    isDeleted: () => deleted,
    onSaveError: () => {},
  });

  queue.schedulePatch('paper-3', {starred: true});
  const flush = queue.flushPendingWrites();
  queue.discardPending('paper-3');
  deleted = true;
  result.reject(new Error('offline'));
  await assert.rejects(flush, /offline/);
  assert.equal(queue.hasPendingField('paper-3', 'starred'), false);
});

test('read preservation keeps a newer field edit made after the read started', async () => {
  const queue = createWriteQueue({
    request:async () => ({ok:true}),
    isDeleted:() => false,
    onSaveError:() => {},
  });
  const read = queue.preserveDuringRead();
  queue.schedulePatch('paper-4', {starred:true});
  await queue.flushPendingWrites();
  assert.equal(read.shouldPreserve('paper-4', 'starred'), true);
  assert.equal(read.shouldPreserve('paper-4', 'note_md'), false);
  read.finish();
  read.finish();
});

test('debounced edits merge before sending a single PATCH', async () => {
  const sent = deferred();
  const queue = createWriteQueue({
    request:async (_url, options) => {
      sent.resolve(JSON.parse(options.body));
      return {ok:true};
    },
    isDeleted:() => false,
    onSaveError:() => {},
  });
  queue.schedulePatch('paper', {note_md:'first', starred:true});
  queue.schedulePatch('paper', {note_md:'latest', starred:false});
  assert.equal(queue.hasPendingField('paper', 'starred'), true);
  assert.deepEqual(await sent.promise, {note_md:'latest', starred:false});
  await queue.flushPendingWrites();
});

test('failed save blocks update install; retry drains edits made during flush', async t => {
  const requests = [];
  let installs = 0;
  t.mock.method(globalThis, 'setTimeout');
  const queue = createWriteQueue({
    request:() => {
      const request = deferred();
      requests.push(request);
      return request.promise;
    },
    isDeleted:() => false,
    onSaveError:() => {},
  });
  globalThis.document = {querySelector:() => null};
  globalThis.window = {pywebview:{api:{update_install:async () => { installs++; return {}; }}}};
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  const update = createUpdateSettings({flushPendingWrites:queue.flushPendingWrites});
  queue.schedulePatch('paper', {note_md:'first'});
  const first = update.handleAction('install');
  await Promise.resolve();
  requests[0].resolve({ok:false});
  await first;
  assert.equal(installs, 0);

  const retry = update.handleAction('install');
  await Promise.resolve();
  queue.schedulePatch('paper', {starred:true});
  requests[1].resolve({ok:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 3);
  assert.equal(installs, 0);
  requests[2].resolve({ok:true});
  await retry;
  assert.equal(installs, 1);
});
