import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createWriteQueue} from '../web/library/writes.mjs';
import {createTagLibrary} from '../web/library/tags.mjs';

function fixture({groups = [], unfiled = [], paper = {id:'paper', tags:{topic:[]}, topicIds:[], starred:false}, refresh} = {}) {
  const tree = {groups, unfiled};
  const calls = [];
  const request = async (url, options = {}) => {
    calls.push({url, options});
    if (url === '/api/groups') return {ok:true, json:async () => ({id:'group-new', name:'New group'})};
    if (url.includes('/tags')) {
      return {
        ok:true,
        status:200,
        json:async () => ({
          ...paper,
          tags:{topic:options.method === 'DELETE' ? [] : ['tag-name']},
          topicIds:options.method === 'DELETE' ? [] : ['tag-id'],
        }),
      };
    }
    return {ok:true};
  };
  const writes = createWriteQueue({
    request,
    isDeleted:() => false,
    onSaveError:() => {},
  });
  let refreshCount = 0;
  const tagLibrary = createTagLibrary({
    request,
    enqueue:writes.enqueue,
    isOnline:() => true,
    getTagTree:() => tree,
    getPaper:itemId => itemId === paper.id ? paper : null,
    refreshGroups:async () => {
      refreshCount++;
      return refresh ? refresh() : false;
    },
    removeDeletedTags:() => {},
    findTagById:id => tree.groups.flatMap(group => group.tags).concat(tree.unfiled).find(tag => tag.id === id),
    scheduleSave:writes.schedulePatch,
    onStarChanged:() => {},
  });
  return {calls, paper, tagLibrary, tree, writes, get refreshCount(){return refreshCount;}};
}

test('group creation preserves server result and refreshes the group tree', async () => {
  const tree = {groups:[], unfiled:[]};
  const calls = [];
  const tagLibrary = createTagLibrary({
    request:async (url, options) => {
      calls.push({url, options});
      return {ok:true, json:async () => ({id:'new-id', name:'Methods'})};
    },
    enqueue:operation => operation(),
    isOnline:() => true,
    getTagTree:() => tree,
    getPaper:() => null,
    refreshGroups:async () => false,
    removeDeletedTags:() => {},
    findTagById:() => null,
    scheduleSave:() => {},
    onStarChanged:() => {},
  });

  const group = await tagLibrary.createGroup('Methods');
  assert.deepEqual(group, {id:'new-id', name:'Methods'});
  assert.equal(tree.groups[0].id, 'new-id');
  assert.deepEqual(JSON.parse(calls[0].options.body), {name:'Methods', color:''});
});

test('group name duplicate follows SQLite NOCASE semantics', async () => {
  const group = {id:'existing', name:'Methods', tags:[]};
  const data = fixture({groups:[group]});
  await assert.rejects(data.tagLibrary.createGroup('METHODS'), error => {
    assert.equal(error.groupId, 'existing');
    assert.match(error.message, /Methods/);
    return true;
  });
  assert.equal(data.calls.length, 0);
});

test('group names are trimmed before the serialized create request', async () => {
  const data = fixture();
  await data.tagLibrary.createGroup('  Methods  ');
  assert.deepEqual(JSON.parse(data.calls[0].options.body), {name:'Methods', color:''});
});

test('reader tag add/remove keeps API contract and applies the saved paper', async () => {
  const added = fixture();
  await added.tagLibrary.writePaperTag('paper', 'tag-name', {groupId:'group-id'});
  assert.equal(added.calls[0].url, '/api/items/paper/tags');
  assert.deepEqual(JSON.parse(added.calls[0].options.body), {
    facet:'topic', name:'tag-name', group_id:'group-id', require_group_match:true,
  });
  assert.deepEqual(added.paper.tags.topic, ['tag-name']);
  assert.deepEqual(added.paper.topicIds, ['tag-id']);

  const removed = fixture();
  await removed.tagLibrary.writePaperTag('paper', 'tag-name', {groupId:'group-id', remove:true});
  assert.match(removed.calls[0].url, /^\/api\/items\/paper\/tags\?facet=topic&name=tag-name$/);
  assert.equal(removed.calls[0].options.method, 'DELETE');
  assert.deepEqual(removed.paper.tags.topic, []);
});

test('tag writes enter shared serial queue and flush waits for them', async () => {
  let resolveFirst;
  const order = [];
  const tree = {groups:[], unfiled:[]};
  const writes = createWriteQueue({request:async () => ({ok:true}), isDeleted:() => false, onSaveError:() => {}});
  const tagLibrary = createTagLibrary({
    request:async (_url, options) => {
      const {name} = JSON.parse(options.body);
      order.push(name);
      if (name === 'first') await new Promise(resolve => { resolveFirst = resolve; });
      return {ok:true, json:async () => ({id:'paper', tags:{topic:[name]}, topicIds:[name], needsReview:false})};
    },
    enqueue:writes.enqueue,
    isOnline:() => true,
    getTagTree:() => tree,
    getPaper:() => ({id:'paper', tags:{topic:[]}, topicIds:[]}),
    refreshGroups:async () => false,
    removeDeletedTags:() => {},
    findTagById:() => null,
    scheduleSave:writes.schedule,
    onStarChanged:() => {},
  });
  const first = tagLibrary.writePaperTag('paper', 'first', {groupId:'group'});
  const second = tagLibrary.writePaperTag('paper', 'second', {groupId:'group'});
  const flushing = writes.flushPendingWrites();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(order, ['first']);
  resolveFirst();
  await Promise.all([first, second, flushing]);
  assert.deepEqual(order, ['first', 'second']);
});

test('conflicting group assignment provides a switch target and refreshes choices', async () => {
  let refreshCount = 0;
  const tree = {groups:[], unfiled:[]};
  const tagLibrary = createTagLibrary({
    request:async () => ({status:409, json:async () => ({detail:{tag_name:'topic', group_name:'Other', group_id:'other-id'}})}),
    enqueue:operation => operation(),
    isOnline:() => true,
    getTagTree:() => tree,
    getPaper:() => null,
    refreshGroups:async () => { refreshCount++; return true; },
    removeDeletedTags:() => {},
    findTagById:() => null,
    scheduleSave:() => {},
    onStarChanged:() => {},
  });
  await assert.rejects(tagLibrary.writePaperTag('paper', 'topic', {groupId:'group'}), error => {
    assert.equal(error.groupId, 'other-id');
    assert.match(error.message, /Other/);
    return true;
  });
  assert.equal(refreshCount, 1);
});

test('star toggle updates the existing paper and schedules the SQLite patch', async () => {
  const data = fixture();
  data.tagLibrary.toggleStar('paper');
  assert.equal(data.paper.starred, true);
  await data.writes.flushPendingWrites();
  assert.ok(data.calls.some(call => call.url === '/api/items/paper' && JSON.parse(call.options.body).starred));
});
