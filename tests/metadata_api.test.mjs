import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError, createApiClient} from '../web/api/client.mjs';
import {createMetadataApi} from '../web/api/metadata.mjs';

const response = body => new Response(JSON.stringify(body), {
  status:200, headers:{'Content-Type':'application/json'},
});
const httpError = (status, data) => new ApiError('HTTP ' + status, {kind:'http', status, data});

function wireApi(body = {}) {
  const calls = [];
  const client = createApiClient({fetchImpl:async (...args) => {
    calls.push(args);
    return response(body);
  }});
  return {api:createMetadataApi({request:client.request}), calls};
}

test('fetchMetadata encodes the item id and preserves the empty JSON POST body', async () => {
  const result = {ok:true, item:{id:'paper/one'}, report:{status:'ok'}};
  const {api, calls} = wireApi(result);

  assert.deepEqual(await api.fetchMetadata('paper/one'), result);
  assert.equal(calls[0][0], '/api/items/paper%2Fone/metadata');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, '{}');
  assert.equal(calls[0][1].headers.get('Content-Type'), 'application/json');
});

test('metadata refresh preview keeps its POST path and response payload', async () => {
  const plan = {changes:[], candidate:{title:'Title'}, token:'token', found:true};
  const {api, calls} = wireApi(plan);

  assert.deepEqual(await api.previewMetadataRefresh('paper/one'), plan);
  assert.equal(calls[0][0], '/api/items/paper%2Fone/metadata/refresh/preview');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, undefined);
});

test('metadata refresh confirmation keeps candidate, token, method, and path', async () => {
  const {api, calls} = wireApi({updated:2});
  const candidate = {title:'Title', year:2024};

  assert.deepEqual(await api.applyMetadataRefresh('paper/one', candidate, 'token'), {updated:2});
  assert.equal(calls[0][0], '/api/items/paper%2Fone/metadata/refresh');
  assert.equal(calls[0][1].method, 'PATCH');
  assert.equal(calls[0][1].body, JSON.stringify({candidate, token:'token'}));
});

test('field saves preserve partial payloads and return the updated item', async () => {
  const item = {id:'paper/one', title:'Saved'};
  const {api, calls} = wireApi(item);
  const payload = {title:'Saved', year:null};

  assert.deepEqual(await api.saveFields('paper/one', payload), item);
  assert.equal(calls[0][0], '/api/items/paper%2Fone/fields');
  assert.equal(calls[0][1].method, 'PATCH');
  assert.equal(calls[0][1].body, JSON.stringify(payload));
});

test('batch metadata completion keeps the queue endpoint, item id, and limit', async () => {
  const result = {total:1, completed:1, results:[{complete:true}]};
  const {api, calls} = wireApi(result);

  assert.deepEqual(await api.fetchQueueMetadata('paper/one', 1), result);
  assert.equal(calls[0][0], '/api/import/queue/fetch');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, JSON.stringify({itemId:'paper/one', limit:1}));
});

test('field save conflicts preserve the server detail and other HTTP failures keep their message', async () => {
  const conflict = createMetadataApi({request:async () => { throw httpError(409, {detail:'DOI 已在另一条上'}); }});
  await assert.rejects(conflict.saveFields('p', {doi:'10/x'}), error => {
    assert.equal(error.message, 'DOI 已在另一条上');
    assert.ok(error.cause instanceof ApiError);
    return true;
  });

  const failed = createMetadataApi({request:async () => { throw httpError(500, {detail:'failed'}); }});
  await assert.rejects(failed.saveFields('p', {}), /保存失败，请重试/);
});

test('refresh conflicts and missing items return semantic results for the editor', async () => {
  const plan = {token:'new', changes:[{field:'title'}]};
  const conflict = createMetadataApi({request:async () => { throw httpError(409, {detail:plan}); }});
  assert.deepEqual(await conflict.applyMetadataRefresh('p', {}, 'old'), {conflict:plan});

  const missing = createMetadataApi({request:async () => { throw httpError(404, {detail:'item not found'}); }});
  assert.deepEqual(await missing.applyMetadataRefresh('p', {}, 'old'), {missing:true});
});

test('other refresh HTTP errors and transport errors remain distinguishable', async () => {
  const failed = createMetadataApi({request:async () => { throw httpError(500, {}); }});
  await assert.rejects(failed.applyMetadataRefresh('p', {}, 't'), /apply metadata/);

  const cause = new ApiError('网络请求失败', {kind:'network'});
  const offline = createMetadataApi({request:async () => { throw cause; }});
  await assert.rejects(offline.fetchMetadata('p'), error => error === cause);
});
