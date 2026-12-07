import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHealthApi} from '../web/api/health.mjs';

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

test('startup health leaves failure handling to the existing best-effort caller', async () => {
  const cause = new TypeError('offline');
  const api = createHealthApi({fetchImpl:async () => { throw cause; }});

  await assert.rejects(api.getHealth(), error => error === cause);
});
