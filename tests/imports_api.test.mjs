import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError, createApiClient} from '../web/api/client.mjs';
import {createImportsApi} from '../web/api/imports.mjs';

const response = (body, options = {}) => new Response(
  options.blob ? body : JSON.stringify(body),
  {status:options.status || 200, headers:{'Content-Type':'application/json'}},
);
const httpError = (status, data) => new ApiError('HTTP ' + status, {kind:'http', status, data});

function wireApi(body = {}, options = {}) {
  const calls = [];
  const client = createApiClient({fetchImpl:async (...args) => {
    calls.push(args);
    return response(body, options);
  }});
  return {api:createImportsApi({request:client.request}), calls};
}

test('PDF path import keeps the endpoint, import header, and payload', async () => {
  const result = {imported:1, attached:0, duplicates:0, errors:[]};
  const {api, calls} = wireApi(result);
  const payload = {paths:['C:\\papers\\one.pdf']};

  assert.deepEqual(await api.importPaths(payload), result);
  assert.equal(calls[0][0], '/api/import/paths');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].headers.get('X-Colophon-Import'), '1');
  assert.equal(calls[0][1].body, JSON.stringify(payload));
});

test('folder PDF import preserves the folder-only payload shape', async () => {
  const {api, calls} = wireApi({imported:0});
  await api.importPaths({folder:'C:\\papers'});
  assert.equal(calls[0][1].body, JSON.stringify({folder:'C:\\papers'}));
});

test('share import preserves preview and confirmed token payloads', async () => {
  const {api, calls} = wireApi({added:1, merged:0, conflicts:[]});

  await api.importShare({path:'C:\\share.colophon.json'});
  await api.importShare({path:'C:\\share.colophon.json', token:'token'});

  assert.equal(calls[0][0], '/api/share/import');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].headers.get('X-Colophon-Import'), '1');
  assert.equal(calls[0][1].body, JSON.stringify({path:'C:\\share.colophon.json'}));
  assert.equal(calls[1][1].body, JSON.stringify({path:'C:\\share.colophon.json', token:'token'}));
});

test('share export preserves its payload and returns a blob', async () => {
  const {api, calls} = wireApi('package-bytes', {blob:true});
  const payload = {item_ids:['p1', 'p2'], groups:true, notes:false};

  const blob = await api.exportShare(payload);
  assert.equal(await blob.text(), 'package-bytes');
  assert.equal(calls[0][0], '/api/share/export');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].headers.get('X-Colophon-Import'), '1');
  assert.equal(calls[0][1].body, JSON.stringify(payload));
});

test('PDF attachment keeps FormData intact and encodes the item id', async () => {
  let call;
  const form = new FormData();
  form.append('file', new Blob(['pdf']), 'paper.pdf');
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response({status:'attached'});
  }});
  const api = createImportsApi({request:client.request});

  assert.deepEqual(await api.attachPdf('paper/one', form), {status:'attached'});
  assert.equal(call[0], '/api/items/paper%2Fone/file');
  assert.equal(call[1].method, 'POST');
  assert.equal(call[1].body, form);
  assert.equal(call[1].headers.get('Content-Type'), null);
});

test('transfer HTTP errors preserve server details and status fallback messages', async () => {
  const detailed = createImportsApi({request:async () => { throw httpError(400, {detail:'请选择分享包'}); }});
  await assert.rejects(detailed.importShare({path:'bad'}), error => {
    assert.equal(error.message, '请选择分享包');
    assert.equal(error.cause.status, 400);
    return true;
  });

  const fallback = createImportsApi({request:async () => { throw httpError(502, {}); }});
  await assert.rejects(fallback.exportShare({}), /请求失败（HTTP 502）/);
});

test('transport failures are not converted into HTTP transfer messages', async () => {
  const cause = new ApiError('网络请求失败', {kind:'network'});
  const api = createImportsApi({request:async () => { throw cause; }});
  await assert.rejects(api.importPaths({paths:[]}), error => error === cause);
});
