import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createApiClient} from '../web/api/client.mjs';
import {createItemsApi, isItemsHttpError} from '../web/api/items.mjs';

const response = body => new Response(JSON.stringify(body), {
  status:200, headers:{'Content-Type':'application/json'},
});

test('listItems keeps the collection URL, no-store option, and item payload', async () => {
  let call;
  const items = createItemsApi({request:async (...args) => {
    call = args;
    return {items:[{id:'p'}], total:1};
  }});

  assert.deepEqual(await items.listItems(), [{id:'p'}]);
  assert.deepEqual(call, ['/api/items', {cache:'no-store'}]);
});

test('patchItem encodes the id and leaves the JSON request body unchanged', async () => {
  let call;
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response({id:'paper/one', note:'saved'});
  }});
  const items = createItemsApi({request:client.request});
  const patch = {note_md:'saved', starred:true};

  assert.deepEqual(await items.patchItem('paper/one', patch), {id:'paper/one', note:'saved'});
  assert.equal(call[0], '/api/items/paper%2Fone');
  assert.equal(call[1].method, 'PATCH');
  assert.equal(call[1].body, JSON.stringify(patch));
  assert.equal(call[1].headers.get('Content-Type'), 'application/json');
  assert.deepEqual(patch, {note_md:'saved', starred:true});
});

test('deleteItem encapsulates the permanent-delete protocol header', async () => {
  let call;
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response({ok:true});
  }});
  const items = createItemsApi({request:client.request});

  assert.deepEqual(await items.deleteItem('paper/one'), {ok:true});
  assert.equal(call[0], '/api/items/paper%2Fone');
  assert.equal(call[1].method, 'DELETE');
  assert.equal(call[1].headers.get('X-Colophon-Delete'), 'permanent');
});

test('listItems rejects a malformed collection payload', async () => {
  const items = createItemsApi({request:async () => ({items:{}})});
  await assert.rejects(items.listItems(), /bad payload/);
});

test('items API exposes an HTTP-error predicate without leaking the transport class', async () => {
  const client = createApiClient({fetchImpl:async () => new Response('{}', {status:409})});
  const items = createItemsApi({request:client.request});

  await assert.rejects(items.deleteItem('p'), error => {
    assert.equal(isItemsHttpError(error), true);
    assert.equal(isItemsHttpError(new Error('offline')), false);
    return true;
  });
});

test('items API preserves HTTP status and error details for business handling', async () => {
  const client = createApiClient({fetchImpl:async () => new Response(
    JSON.stringify({detail:'无法删除本地 PDF。若文件正在使用，请关闭后重试。'}),
    {status:409, headers:{'Content-Type':'application/json'}},
  )});
  const items = createItemsApi({request:client.request});

  await assert.rejects(items.deleteItem('p'), error => {
    assert.equal(error.kind, 'http');
    assert.equal(error.status, 409);
    assert.match(error.data.detail, /无法删除本地 PDF/);
    return true;
  });
});
