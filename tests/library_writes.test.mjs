import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError} from '../web/api/client.mjs';
import {createWriteQueue} from '../web/library/writes.mjs';
import {createManagementWrites} from '../web/library/management-writes.mjs';
import {createMetadataWrites} from '../web/features/metadata/writes.mjs';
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
    items: {patchItem: (_id, body) => {
      const result = deferred();
      requests.push({body, result});
      return result.promise;
    }},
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
    items: {patchItem: async (_id, body) => {
      sent.push(body);
      if (fail) throw new Error('offline');
      return {ok: true};
    }},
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

test('HTTP save failures keep the existing user-facing message and restore pending fields', async () => {
  const queue = createWriteQueue({
    items:{patchItem:async () => {
      throw new ApiError('HTTP 500', {kind:'http', status:500});
    }},
    isDeleted:() => false,
    onSaveError:() => {},
  });

  queue.schedulePatch('paper-http', {note_md:'unsaved'});
  await assert.rejects(queue.flushPendingWrites(), /保存失败，改动只在本页/);
  assert.equal(queue.hasPendingField('paper-http', 'note_md'), true);
});

test('discarded items are not restored when an in-flight write fails', async () => {
  let deleted = false;
  const result = deferred();
  const queue = createWriteQueue({
    items: {patchItem: () => result.promise},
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
    items:{patchItem:async () => ({ok:true})},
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
    items:{patchItem:async (_id, body) => {
      sent.resolve(body);
      return {ok:true};
    }},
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
    items:{patchItem:() => {
      const request = deferred();
      requests.push(request);
      return request.promise;
    }},
    isDeleted:() => false,
    onSaveError:() => {},
  });
  const root = {querySelector:() => null, addEventListener() {}};
  const desktop = {capability:() => ({available:true, status:'available', reason:''}), async installUpdate() { installs++; return {}; }};
  const update = createUpdateSettings({root, desktop, exit:createManagementWrites(queue.flushPendingWrites).exit});
  queue.schedulePatch('paper', {note_md:'first'});
  const first = update.handleAction('install');
  await new Promise(resolve => setImmediate(resolve));
  requests[0].reject(new Error('保存失败，改动只在本页'));
  await first;
  assert.equal(installs, 0);

  const retry = update.handleAction('install');
  await new Promise(resolve => setImmediate(resolve));
  queue.schedulePatch('paper', {starred:true});
  requests[1].resolve({ok:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 3);
  assert.equal(installs, 0);
  requests[2].resolve({ok:true});
  await retry;
  assert.equal(installs, 1);
});

test('background checks notify without downloading and respect deferral per version', async t => {
  t.mock.timers.enable({apis:['setTimeout', 'Date']});
  const root = {querySelector:() => null, addEventListener() {}};
  const title = {textContent:''};
  let defer;
  const notice = {hidden:true, querySelector:selector => selector === '[role="status"]' ? title :
    {addEventListener:(_event, listener) => { defer = listener; }}};
  const hour = 3600000;
  let latest = '1.1.0';
  let state = 'idle';
  let checks = 0;
  const desktop = {
    capability:() => ({available:true, status:'available'}),
    async updateStatus() { return {state, latest:state === 'available' ? latest : null}; },
    async checkForUpdates() {
      checks++;
      state = 'checking';
      setTimeout(() => { state = 'available'; }, 100);
      return {state, latest:null};
    },
  };
  const update = createUpdateSettings({root, notice, desktop});
  const advance = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };

  update.startBackgroundChecks();
  update.startBackgroundChecks();
  await advance(2999);
  assert.equal(checks, 0);
  await advance(1);
  assert.equal(checks, 1);
  assert.equal(notice.hidden, true);
  await advance(500);
  assert.equal(notice.hidden, false);
  assert.match(title.textContent, /1\.1\.0/);

  defer();
  assert.equal(notice.hidden, true);
  await advance(hour - 500);
  await advance(500);
  assert.equal(checks, 2);
  assert.equal(notice.hidden, true);

  latest = '1.2.0';
  await advance(hour - 500);
  await advance(500);
  assert.equal(checks, 3);
  assert.equal(notice.hidden, false);
  assert.match(title.textContent, /1\.2\.0/);
});

test('disabled desktop builds never request a release check', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const root = {querySelector:() => null, addEventListener() {}};
  const calls = [];
  const desktop = {capability:() => ({available:true, status:'available'}), async updateStatus() {
    calls.push('update_status'); return {state:'disabled'};
  }};
  const update = createUpdateSettings({root, desktop});

  update.startBackgroundChecks();
  t.mock.timers.tick(3000);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(3600000);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['update_status']);
});

test('exit waits for the whole metadata batch and locks out new writes and exits', async () => {
  const first = deferred();
  const second = deferred();
  const calls = [];
  const management = createManagementWrites(() => { calls.push('flush'); });
  const metadata = createMetadataWrites(management.track);
  const batch = metadata.run(['p1', 'p2'], async () => {
    await first.promise;
    calls.push('first item finished');
    await second.promise;
  });
  assert.equal(metadata.isBusy('p2'), true);
  await assert.rejects(metadata.run(['p2'], () => assert.fail()), /正在更新/);
  await metadata.run(['p3'], () => calls.push('unrelated item'));
  const exit = management.exit(() => calls.push('bridge'));
  await assert.rejects(management.exit(() => assert.fail()), /准备退出/);
  await assert.rejects(metadata.run(['p3'], () => assert.fail()), /准备退出/);
  assert.equal(metadata.isBusy('p3'), false);
  first.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['unrelated item', 'first item finished']);
  second.resolve();
  await Promise.all([batch, exit]);
  assert.deepEqual(calls, ['unrelated item', 'first item finished', 'flush', 'bridge']);
  assert.equal(metadata.isBusy('p2'), false);
});

test('a pending management failure blocks exit and releases the lock for a retry', async () => {
  const result = deferred();
  const management = createManagementWrites(() => {});
  const metadata = createMetadataWrites(management.track);
  const batch = metadata.run(['p'], () => result.promise);
  const exit = management.exit(() => assert.fail('bridge called after a failed write'));
  result.reject(new Error('request failed'));
  await assert.rejects(batch, /request failed/);
  await assert.rejects(exit, /管理操作失败/);
  assert.equal(metadata.isBusy('p'), false);
  assert.equal(management.isExiting(), false);
  assert.equal(await management.exit(() => 'bridge called'), 'bridge called');
});
