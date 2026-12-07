import assert from 'node:assert/strict';
import {test} from 'node:test';
import {prepareStartup} from '../web/startup.mjs';

function harness(status) {
  const calls = [];
  let online = false;
  return {
    calls,
    options:{
      health:{getStartup:async () => { calls.push('health'); return status; }},
      refreshPapers:async () => { calls.push('papers'); online = true; },
      refreshGroups:async () => { calls.push('groups'); },
      loadSettings:async () => { calls.push('settings'); },
      isOnline:() => online,
    },
  };
}

test('startup checks compatibility before any business request', async () => {
  const {options, calls} = harness({status:'ready', startupId:'startup-1'});
  assert.deepEqual(await prepareStartup(options), {status:'ready', startupId:'startup-1'});
  assert.deepEqual(calls, ['health', 'papers', 'groups', 'settings']);
});

test('revision mismatch blocks papers, groups and settings loading', async () => {
  const {options, calls} = harness({status:'incompatible'});
  assert.deepEqual(await prepareStartup(options), {status:'incompatible'});
  assert.deepEqual(calls, ['health']);
});

test('offline startup does not issue business requests', async () => {
  const {options, calls} = harness({status:'offline'});
  assert.deepEqual(await prepareStartup(options), {status:'offline'});
  assert.deepEqual(calls, ['health']);
});

test('a failed paper refresh keeps the existing empty-library retry path', async () => {
  const calls = [];
  const result = await prepareStartup({
    health:{getStartup:async () => ({status:'ready', startupId:'startup-1'})},
    refreshPapers:async () => { calls.push('papers'); throw new Error('offline'); },
    refreshGroups:async () => { calls.push('groups'); },
    loadSettings:async () => { calls.push('settings'); },
    isOnline:() => false,
  });
  assert.deepEqual(result, {status:'ready', startupId:'startup-1'});
  assert.deepEqual(calls, ['papers']);
});
