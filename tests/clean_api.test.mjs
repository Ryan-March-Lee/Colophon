import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError, createApiClient} from '../web/api/client.mjs';
import {createCleanApi} from '../web/api/clean.mjs';

const response = body => new Response(JSON.stringify(body), {
  status:200, headers:{'Content-Type':'application/json'},
});

test('cleanup scan keeps the endpoint and no-store option', async () => {
  let call;
  const data = {authors:[], orgs:[], totals:{authors:0, orgs:0}};
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response(data);
  }});
  const api = createCleanApi({request:client.request});

  assert.deepEqual(await api.scan(), data);
  assert.equal(call[0], '/api/clean/scan');
  assert.equal(call[1].method, 'GET');
  assert.equal(call[1].cache, 'no-store');
});

test('cleanup apply preserves the operation payload and response', async () => {
  let call;
  const operations = {authors:[{id:'a', action:'rename', value:'Ada'}], orgs:[]};
  const result = {authorsRenamed:1, orgsRenamed:0, authorsDropped:0, orgsDropped:0, itemsTouched:2};
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response(result);
  }});
  const api = createCleanApi({request:client.request});

  assert.deepEqual(await api.apply(operations), result);
  assert.equal(call[0], '/api/clean/apply');
  assert.equal(call[1].method, 'POST');
  assert.equal(call[1].body, JSON.stringify(operations));
});

test('cleanup failures remain errors for the existing panel failure message', async () => {
  const cause = new ApiError('HTTP 500', {kind:'http', status:500});
  const api = createCleanApi({request:async () => { throw cause; }});
  await assert.rejects(api.apply({authors:[], orgs:[]}), error => error === cause);
});
