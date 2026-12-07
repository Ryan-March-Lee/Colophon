import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError, createApiClient} from '../web/api/client.mjs';
import {createTagsApi} from '../web/api/tags.mjs';

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers:{'Content-Type':'application/json'},
});
const httpError = (status, data) => new ApiError('HTTP ' + status, {kind:'http', status, data});

function wireApi(body = {}) {
  const calls = [];
  const client = createApiClient({fetchImpl:async (...args) => {
    calls.push(args);
    return response(body);
  }});
  return {api:createTagsApi({request:client.request}), calls};
}

test('getTagTree keeps the tag tree URL and no-store option', async () => {
  let call;
  const tree = {groups:[], unfiled:[]};
  const api = createTagsApi({request:async (...args) => {
    call = args;
    return tree;
  }});

  assert.equal(await api.getTagTree(), tree);
  assert.deepEqual(call, ['/api/tags', {cache:'no-store'}]);
});

test('createGroup keeps the group path, method, and JSON payload', async () => {
  const {api, calls} = wireApi({id:'g', name:'Methods'});
  assert.deepEqual(await api.createGroup('Methods', '#fff'), {id:'g', name:'Methods'});
  assert.equal(calls[0][0], '/api/groups');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, JSON.stringify({name:'Methods', color:'#fff'}));
});

test('paper tag add/remove keep their paths, query, and payloads', async () => {
  const {api, calls} = wireApi({id:'paper/one', tags:{topic:['A & B']}, topicIds:['t']});
  const groupId = 'group/one';

  assert.deepEqual(await api.addPaperTag('paper/one', 'A & B', groupId), {
    paper:{id:'paper/one', tags:{topic:['A & B']}, topicIds:['t']},
  });
  assert.equal(calls[0][0], '/api/items/paper%2Fone/tags');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, JSON.stringify({
    facet:'topic', name:'A & B', group_id:groupId, require_group_match:true,
  }));

  await api.removePaperTag('paper/one', 'A & B');
  assert.equal(calls[1][0], '/api/items/paper%2Fone/tags?facet=topic&name=A+%26+B');
  assert.equal(calls[1][1].method, 'DELETE');
  assert.equal(calls[1][1].body, undefined);
});

test('unfiled paper tags keep an explicit null group', async () => {
  const {api, calls} = wireApi({});
  await api.addPaperTag('p', 'topic', null);
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    facet:'topic', name:'topic', group_id:null, require_group_match:true,
  });
});

test('definition updates encode the tag id and preserve the payload', async () => {
  const {api, calls} = wireApi({id:'tag/one', definition:'Saved'});
  assert.deepEqual(await api.setDefinition('tag/one', 'Saved'), {id:'tag/one', definition:'Saved'});
  assert.equal(calls[0][0], '/api/tags/tag%2Fone/definition');
  assert.equal(calls[0][1].method, 'PATCH');
  assert.equal(calls[0][1].body, JSON.stringify({definition:'Saved'}));
});

test('assignment preserves expected_group_id and encodes neither business ids nor nulls', async () => {
  const {api, calls} = wireApi({ok:true});
  assert.deepEqual(await api.assignTag('tag', 'source', null), {moved:true});
  assert.equal(calls[0][0], '/api/groups/assign');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, JSON.stringify({
    tag_id:'tag', group_id:null, expected_group_id:'source',
  }));
});

test('rename preview and confirmed merge keep their distinct methods and token payload', async () => {
  const {api, calls} = wireApi({action:'preview', token:'token'});
  const preview = {action:'preview', token:'token'};
  assert.deepEqual(await api.renameTag('tag/one', 'New', undefined), {status:200, result:preview});
  assert.equal(calls[0][0], '/api/tags/tag%2Fone/rename/preview');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, JSON.stringify({name:'New'}));

  const merged = {action:'merge', target:{id:'target'}};
  const confirmed = createTagsApi({request:async () => merged});
  assert.deepEqual(await confirmed.renameTag('tag/one', 'New', 'token'), {status:200, result:merged});
  const client = createApiClient({fetchImpl:async (...args) => {
    calls.push(args);
    return response(merged);
  }});
  await createTagsApi({request:client.request}).renameTag('tag/one', 'New', 'token');
  assert.equal(calls[1][0], '/api/tags/tag%2Fone/rename');
  assert.equal(calls[1][1].method, 'PATCH');
  assert.equal(calls[1][1].body, JSON.stringify({name:'New', token:'token'}));
});

test('tag deletion keeps expected_count and requires an explicit success payload', async () => {
  const {api, calls} = wireApi({ok:true});
  assert.deepEqual(await api.deleteTag('tag/one', 3), {deleted:true});
  assert.equal(calls[0][0], '/api/tags/tag%2Fone?expected_count=3');
  assert.equal(calls[0][1].method, 'DELETE');

  const unconfirmed = createTagsApi({request:async () => ({ok:false})});
  await assert.rejects(unconfirmed.deleteTag('tag/one', 3), /delete tag/);
});

test('group deletion encodes the id and returns the server result', async () => {
  const {api, calls} = wireApi({ok:true, movedToUnfiled:2});
  assert.deepEqual(await api.deleteGroup('group/one'), {ok:true, movedToUnfiled:2});
  assert.equal(calls[0][0], '/api/groups/group%2Fone');
  assert.equal(calls[0][1].method, 'DELETE');
});

test('HTTP failures preserve the existing user-facing action messages', async () => {
  const cases = [
    ['createGroup', ['g', ''], '分组创建失败，请重试'],
    ['addPaperTag', ['p', 'topic', null], '标签保存失败，请重试'],
    ['removePaperTag', ['p', 'topic'], '标签保存失败，请重试'],
    ['setDefinition', ['t', 'definition'], '保存失败，请重试'],
    ['assignTag', ['t', null, 'g'], 'assign'],
    ['deleteGroup', ['g'], '删除失败，请重试'],
  ];
  for (const [action, args, message] of cases) {
    const cause = httpError(500, {detail:'failed'});
    const api = createTagsApi({request:async () => { throw cause; }});
    await assert.rejects(api[action](...args), error => {
      assert.equal(error.message, message);
      assert.equal(error.cause, cause);
      return true;
    });
  }
});

test('paper tag conflicts return server details for the existing confirmation flow', async () => {
  const detail = {tag_name:'topic', group_name:'Other', group_id:'other'};
  const api = createTagsApi({request:async () => { throw httpError(409, {detail}); }});
  assert.deepEqual(await api.addPaperTag('p', 'topic', 'g'), {conflict:detail});
});

test('assignment conflicts and missing records return a stale result without local rules', async () => {
  for (const status of [400, 404, 409]) {
    const api = createTagsApi({request:async () => { throw httpError(status, {detail:'stale'}); }});
    assert.deepEqual(await api.assignTag('t', 'source', 'target'), {moved:false});
  }
});

test('rename keeps not-found and conflict results while rejecting other HTTP errors', async () => {
  const missing = createTagsApi({request:async () => { throw httpError(404, {detail:'tag not found'}); }});
  assert.deepEqual(await missing.renameTag('t', 'New'), {status:404});

  const plan = {action:'merge', token:'token'};
  const conflict = createTagsApi({request:async () => { throw httpError(409, {detail:plan}); }});
  assert.deepEqual(await conflict.renameTag('t', 'New'), {status:409, result:plan});

  const failed = createTagsApi({request:async () => { throw httpError(500, {}); }});
  await assert.rejects(failed.renameTag('t', 'New'), /rename tag/);
});

test('tag deletion preserves count conflicts, missing endpoints, and absent tags', async () => {
  const cases = [
    [409, {detail:{affectedItems:4}}, {affectedItems:4}],
    [404, {detail:'Not Found'}, {missingEndpoint:true}],
    [404, {detail:'tag not found'}, {deleted:false}],
  ];
  for (const [status, data, expected] of cases) {
    const api = createTagsApi({request:async () => { throw httpError(status, data); }});
    assert.deepEqual(await api.deleteTag('t', 3), expected);
  }

  const failed = createTagsApi({request:async () => { throw httpError(500, {}); }});
  await assert.rejects(failed.deleteTag('t', 3), /delete tag/);
});

test('transport failures are not disguised as HTTP action failures', async () => {
  const cause = new ApiError('网络请求失败', {kind:'network'});
  const api = createTagsApi({request:async () => { throw cause; }});
  await assert.rejects(api.createGroup('g'), error => error === cause);
});
