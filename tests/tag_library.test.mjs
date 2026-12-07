import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createApiClient} from '../web/api/client.mjs';
import {createTagsApi} from '../web/api/tags.mjs';
import {createLibrary} from '../web/library/store.mjs';
import {createTagLibrary} from '../web/library/tags.mjs';
import {UNFILED} from '../web/retrieval.mjs';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers:{'Content-Type':'application/json'},
});

async function fixture({groups = [], respond} = {}) {
  const paper = {id:'paper', tags:{topic:[]}, topicIds:[], starred:false};
  const calls = [];
  let refreshCount = 0;
  const client = createApiClient({fetchImpl:async (url, options = {}) => {
    if (url === '/api/tags') return ++refreshCount === 1 ? json({groups}) : json({}, 500);
    calls.push({url, options});
    if (respond) return respond(url, options);
    if (url === '/api/groups') return json({id:'group-new', name:JSON.parse(options.body).name});
    if (url.includes('/tags')) return json({...paper,
      tags:{topic:options.method === 'DELETE' ? [] : ['tag-name']},
      topicIds:options.method === 'DELETE' ? [] : ['tag-id'],
    });
    return json({});
  }});
  const tags = createTagsApi({request:client.request});
  const library = createLibrary({items:{
    listItems:async () => [paper],
    patchItem:(id, patch) => client.request('/api/items/' + encodeURIComponent(id), {
      method:'PATCH', body:patch,
    }),
  }, tags, onSaveError:() => {}});
  await library.refreshPapers();
  await library.refreshGroups();
  return {calls, library, tagLibrary:createTagLibrary({tags, library}), get refreshCount(){return refreshCount - 1;}};
}

test('group creation trims the name and preserves the server result when refresh fails', async () => {
  const {tagLibrary, library, calls} = await fixture();
  const group = await tagLibrary.createGroup('  Methods  ');
  assert.deepEqual(group, {id:'group-new', name:'Methods'});
  assert.equal(library.getTagTree().groups[0].id, group.id);
  assert.deepEqual(JSON.parse(calls[0].options.body), {name:'Methods', color:''});
});

test('group name duplicate follows SQLite NOCASE semantics', async () => {
  const data = await fixture({groups:[{id:'existing', name:'Methods', tags:[]}]});
  await assert.rejects(data.tagLibrary.createGroup('METHODS'), {groupId:'existing', message:/Methods/});
  assert.equal(data.calls.length, 0);
});

test('reader tag add/remove keeps API contract and applies the saved paper', async () => {
  const {library, tagLibrary, calls} = await fixture({groups:[{id:'group-id', name:'Methods', tags:[]}]});
  await tagLibrary.writePaperTag('paper', 'tag-name', {groupId:'group-id'});
  assert.equal(calls[0].url, '/api/items/paper/tags');
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    facet:'topic', name:'tag-name', group_id:'group-id', require_group_match:true,
  });
  assert.deepEqual(library.getPaper('paper').tags.topic, ['tag-name']);
  assert.deepEqual(library.getPaper('paper').topicIds, ['tag-id']);
  assert.equal(library.findTag('tag-id').group.id, 'group-id');

  await tagLibrary.writePaperTag('paper', 'tag-name', {groupId:'group-id', remove:true});
  assert.match(calls[1].url, /^\/api\/items\/paper\/tags\?facet=topic&name=tag-name$/);
  assert.equal(calls[1].options.method, 'DELETE');
  assert.deepEqual(library.getPaper('paper').tags.topic, []);
});

test('tag writes enter shared serial queue and flush waits for them', async () => {
  let resolveFirst;
  const order = [];
  const {tagLibrary, library} = await fixture({
    respond:async (_url, options) => {
      const {name} = JSON.parse(options.body);
      order.push(name);
      if (name === 'first') await new Promise(resolve => { resolveFirst = resolve; });
      return json({id:'paper', tags:{topic:[name]}, topicIds:[name], needsReview:false});
    },
  });
  const first = tagLibrary.writePaperTag('paper', 'first', {groupId:'group'});
  const second = tagLibrary.writePaperTag('paper', 'second', {groupId:'group'});
  const flushing = library.flushPendingWrites();
  await Promise.resolve();
  assert.deepEqual(order, ['first']);
  resolveFirst();
  await Promise.all([first, second, flushing]);
  assert.deepEqual(order, ['first', 'second']);
});

test('conflicting group assignment provides a switch target and refreshes choices', async () => {
  const data = await fixture({
    respond:async () => json({detail:{tag_name:'topic', group_name:'Other', group_id:'other-id'}}, 409),
  });
  await assert.rejects(data.tagLibrary.writePaperTag('paper', 'topic', {groupId:'group'}), {groupId:'other-id', message:/Other/});
  assert.equal(data.refreshCount, 1);
});

test('assignment keeps expected_group_id, unfiled mapping, and stale conflict handling', async () => {
  const data = await fixture({groups:[{id:'source', name:'Source', tags:[{id:'tag', name:'Topic'}]}]});
  assert.equal(await data.tagLibrary.assignTag('tag', 'source', UNFILED), true);
  assert.deepEqual(JSON.parse(data.calls[0].options.body), {
    tag_id:'tag', group_id:null, expected_group_id:'source',
  });
  assert.equal(data.library.findTag('tag').group, null);

  const stale = await fixture({
    groups:[{id:'source', name:'Source', tags:[{id:'tag', name:'Topic'}]}],
    respond:async () => json({detail:'stale'}, 409),
  });
  assert.equal(await stale.tagLibrary.assignTag('tag', 'source', UNFILED), false);
  assert.equal(stale.library.findTag('tag').group.id, 'source');
  assert.equal(stale.refreshCount, 1);
});

test('rename previews and confirmed merges keep their result contract', async () => {
  const plan = {action:'merge', token:'token'};
  const data = await fixture({respond:async url => url.endsWith('/preview')
    ? json(plan)
    : json({action:'merge', name:'Merged', target:{id:'target'}})});
  assert.deepEqual(await data.tagLibrary.renameTag('tag', 'New'), {status:200, result:plan});
  assert.equal(data.calls[0].url, '/api/tags/tag/rename/preview');
  assert.equal(data.calls[0].options.method, 'POST');
  assert.deepEqual(await data.tagLibrary.renameTag('tag', 'New', 'token'), {
    status:200, result:{action:'merge', name:'Merged', target:{id:'target'}},
  });
  assert.equal(data.calls[1].url, '/api/tags/tag/rename');
  assert.equal(data.calls[1].options.method, 'PATCH');
  assert.deepEqual(JSON.parse(data.calls[1].options.body), {name:'New', token:'token'});
});

test('confirmed tag deletion filters local papers while count conflicts retain them', async () => {
  const saved = {id:'paper', tags:{topic:['Topic']}, topicIds:['tag'], topicGroups:[null], needsReview:false};
  const data = await fixture({
    groups:[{id:'group', name:'Group', tags:[{id:'tag', name:'Topic'}]}],
    respond:async () => json({ok:true}),
  });
  data.library.applyPaperTags('paper', saved);
  assert.deepEqual(await data.tagLibrary.deleteTag('tag', 1), {deleted:true});
  assert.equal(data.calls[0].url, '/api/tags/tag?expected_count=1');
  assert.equal(data.library.findTag('tag'), null);
  assert.deepEqual(data.library.getPaper('paper').tags.topic, []);
  assert.deepEqual(data.library.getPaper('paper').topicIds, []);

  const conflict = await fixture({respond:async () => json({detail:{affectedItems:2}}, 409)});
  conflict.library.applyPaperTags('paper', saved);
  assert.deepEqual(await conflict.tagLibrary.deleteTag('tag', 1), {affectedItems:2});
  assert.deepEqual(conflict.library.getPaper('paper').topicIds, ['tag']);
});

test('definition and group deletion still update local state after API success', async () => {
  const data = await fixture({
    groups:[{id:'group', name:'Group', tags:[{id:'tag', name:'Topic', definition:'Old'}]}],
    respond:async url => url.endsWith('/definition')
      ? json({id:'tag', definition:'New'})
      : json({ok:true, movedToUnfiled:1}),
  });
  await data.tagLibrary.setDefinition('tag', 'New');
  assert.equal(data.library.findTag('tag').tag.definition, 'New');
  assert.equal(data.calls[0].url, '/api/tags/tag/definition');
  assert.deepEqual(JSON.parse(data.calls[0].options.body), {definition:'New'});

  assert.deepEqual(await data.tagLibrary.deleteGroup('group'), {ok:true, movedToUnfiled:1});
  assert.equal(data.calls[1].url, '/api/groups/group');
  assert.equal(data.calls[1].options.method, 'DELETE');
  assert.equal(data.refreshCount, 2);
});

test('star toggle updates the snapshot and schedules the SQLite patch', async () => {
  const {tagLibrary, library, calls} = await fixture();
  tagLibrary.toggleStar('paper');
  assert.equal(library.getPaper('paper').starred, true);
  await library.flushPendingWrites();
  assert.deepEqual(JSON.parse(calls[0].options.body), {starred:true});
});
