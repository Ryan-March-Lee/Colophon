import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createWriteQueue} from '../web/library/writes.mjs';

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

  queue.schedule('paper-1', {note_md: 'first'});
  const flush = queue.flush();
  await Promise.resolve();
  assert.deepEqual(requests.map(({body}) => body), [{note_md: 'first'}]);

  queue.schedule('paper-1', {note_md: 'latest'});
  requests[0].result.resolve({ok: true});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests.map(({body}) => body), [
    {note_md: 'first'},
    {note_md: 'latest'},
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

  queue.schedule('paper-2', {note_md: 'unsaved'});
  await assert.rejects(queue.flush(), /offline/);
  assert.equal(queue.hasPendingField('paper-2', 'note_md'), true);

  fail = false;
  await queue.flush();
  assert.deepEqual(sent, [{note_md: 'unsaved'}, {note_md: 'unsaved'}]);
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

  queue.schedule('paper-3', {starred: true});
  const flush = queue.flush();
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
  queue.schedule('paper-4', {starred:true});
  await queue.flush();
  assert.equal(read.shouldPreserve('paper-4', 'starred'), true);
  assert.equal(read.shouldPreserve('paper-4', 'note_md'), false);
  read.finish();
  read.finish();
});
