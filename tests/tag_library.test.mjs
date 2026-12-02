import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createLibrary} from '../web/library/store.mjs';
import {createTagLibrary} from '../web/library/tags.mjs';

const json = (data, status = 200) => ({ok:status < 300, status, json:async () => data});

async function fixture({groups = [], respond} = {}) {
  const paper = {id:'paper', tags:{topic:[]}, topicIds:[], starred:false};
  const calls = [];
  let refreshCount = 0;
  const request = async (url, options = {}) => {
    if (url === '/api/items') return json({items:[paper]});
    if (url === '/api/tags') return ++refreshCount === 1 ? json({groups}) : json({}, 500);
    calls.push({url, options});
    if (respond) return respond(url, options);
    if (url === '/api/groups') return json({id:'group-new', name:JSON.parse(options.body).name});
    if (url.includes('/tags')) return json({...paper,
      tags:{topic:options.method === 'DELETE' ? [] : ['tag-name']},
      topicIds:options.method === 'DELETE' ? [] : ['tag-id'],
    });
    return json({});
  };
  const library = createLibrary({request, onSaveError:() => {}});
  await library.refreshPapers();
  await library.refreshGroups();
  return {calls, library, tagLibrary:createTagLibrary({request, library}), get refreshCount(){return refreshCount - 1;}};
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

test('star toggle updates the snapshot and schedules the SQLite patch', async () => {
  const {tagLibrary, library, calls} = await fixture();
  tagLibrary.toggleStar('paper');
  assert.equal(library.getPaper('paper').starred, true);
  await library.flushPendingWrites();
  assert.deepEqual(JSON.parse(calls[0].options.body), {starred:true});
});
