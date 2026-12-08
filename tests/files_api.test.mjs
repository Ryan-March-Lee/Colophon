import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError, createApiClient} from '../web/api/client.mjs';
import {createFilesApi} from '../web/api/files.mjs';

const response = body => new Response(JSON.stringify(body), {
  status:200, headers:{'Content-Type':'application/json'},
});

test('file listing preserves kind, encoded path, and import header', async () => {
  let call;
  const listing = {path:'C:\\papers', dirs:[], files:[], roots:[]};
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response(listing);
  }});
  const api = createFilesApi({request:client.request});

  assert.deepEqual(await api.list('pdf', 'C:\\my papers\\一.pdf'), listing);
  assert.equal(call[0], '/api/fs/list?kind=pdf&path=C%3A%5Cmy%20papers%5C%E4%B8%80.pdf');
  assert.equal(call[1].method, 'GET');
  assert.equal(call[1].headers.get('X-Colophon-Import'), '1');
  assert.equal(call[1].body, undefined);
});

test('root listing omits the path parameter', async () => {
  let url;
  const api = createFilesApi({request:async path => {
    url = path;
    return {roots:[]};
  }});

  await api.list('share');
  assert.equal(url, '/api/fs/list?kind=share');
});

test('itemFileUrl encodes the id for the PDF.js stream resource', () => {
  const api = createFilesApi({request:async () => { throw new Error('must not request'); }});

  assert.equal(api.itemFileUrl('paper/one'), '/api/items/paper%2Fone/file');
});

test('PDF file stream uses the configured API base address and keeps the id encoded', () => {
  const api = createFilesApi({apiBaseUrl:'https://api.example.test', request:async () => { throw new Error('must not request'); }});

  assert.equal(api.itemFileUrl('paper/one'), 'https://api.example.test/api/items/paper%2Fone/file');
});

test('file listing HTTP errors preserve server details', async () => {
  const cause = new ApiError('HTTP 404', {kind:'http', status:404, data:{detail:'文件夹不存在或不可读'}});
  const api = createFilesApi({request:async () => { throw cause; }});

  await assert.rejects(api.list('pdf', 'C:\\missing'), error => {
    assert.equal(error.message, '文件夹不存在或不可读');
    assert.equal(error.cause, cause);
    return true;
  });
});
