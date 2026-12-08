import assert from 'node:assert/strict';
import {test} from 'node:test';
import {API_REVISION} from '../web/api/generated/revision.mjs';
import {compatibleStartupId, createHealthApi} from '../web/api/health.mjs';

const healthy = {ok:true, app:'Colophon', apiRevision:API_REVISION, startupId:'startup-1'};

test('startup health keeps the lightweight GET and response object unchanged', async () => {
  let call;
  const response = {ok:true, json:async () => ({startupId:'startup-1'})};
  const api = createHealthApi({fetchImpl:async (...args) => {
    call = args;
    return response;
  }});

  assert.equal(await api.getHealth(), response);
  assert.deepEqual(call, ['/api/health']);
});

test('startup health uses the configured API base address', async () => {
  let url;
  const api = createHealthApi({apiBaseUrl:'/backend', fetchImpl:async path => {
    url = path;
    return {ok:true};
  }});

  await api.getHealth();
  assert.equal(url, '/backend/api/health');
});

test('startup health leaves network failure handling to the retryable offline state', async () => {
  const cause = new TypeError('offline');
  const api = createHealthApi({fetchImpl:async () => { throw cause; }});

  await assert.rejects(api.getHealth(), error => error === cause);
  assert.deepEqual(await api.getStartup(), {status:'offline'});
});

test('compatible startup requires exact identity, revision type and startup id', () => {
  assert.equal(compatibleStartupId(healthy, API_REVISION), 'startup-1');
  for (const payload of [
    null,
    [],
    {...healthy, ok:false},
    {...healthy, app:'Other'},
    {...healthy, apiRevision:API_REVISION + 1},
    {...healthy, apiRevision:API_REVISION - 1},
    {...healthy, apiRevision:String(API_REVISION)},
    {...healthy, apiRevision:API_REVISION + 0.5},
    {...healthy, apiRevision:true},
    {...healthy, startupId:''},
    {...healthy, startupId:null},
  ]) {
    assert.equal(compatibleStartupId(payload, API_REVISION), null, JSON.stringify(payload));
  }
  const {startupId, ...missingStartupId} = healthy;
  assert.equal(compatibleStartupId(missingStartupId, API_REVISION), null);
});

test('startup classifies matching health as ready', async () => {
  const api = createHealthApi({fetchImpl:async () => new Response(JSON.stringify(healthy), {status:200})});
  assert.deepEqual(await api.getStartup(), {status:'ready', startupId:'startup-1'});
});

test('startup classifies revision and identity mismatches as incompatible', async () => {
  for (const payload of [
    {...healthy, apiRevision:API_REVISION + 1},
    {...healthy, apiRevision:String(API_REVISION)},
    {...healthy, app:'Other'},
    {...healthy, ok:false},
    {...healthy, startupId:''},
  ]) {
    const api = createHealthApi({fetchImpl:async () => new Response(JSON.stringify(payload), {status:200})});
    assert.deepEqual(await api.getStartup(), {status:'incompatible'}, JSON.stringify(payload));
  }
});

test('startup treats malformed health JSON as incompatible, not a silent start', async () => {
  const api = createHealthApi({fetchImpl:async () => new Response('not json', {status:200})});
  assert.deepEqual(await api.getStartup(), {status:'incompatible'});
});

test('startup keeps HTTP failures retryable as offline', async () => {
  const api = createHealthApi({fetchImpl:async () => new Response('unavailable', {status:503})});
  assert.deepEqual(await api.getStartup(), {status:'offline'});
});
