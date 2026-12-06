import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSearchEntry, entryTagData, filterEntryTags} from '../web/features/search/entry.mjs';

const tree = {groups:[
  {id:'g1', name:'方法', tags:[{id:'a', name:'Alpha'}, {id:'b', name:' Beta '}]},
  {id:'empty', name:'空组', tags:[]},
], unfiled:[{id:'c', name:'中文标签'}]};
const papers = [
  {topicIds:['a', 'a', 'c'], tags:{topic:['Alpha', '中文标签']}},
  {topicIds:['b'], tags:{topic:['Beta']}},
  {topicIds:['a'], tags:{topic:['Alpha']}, needsReview:true},
  {topicIds:[], tags:{topic:[]}},
];

test('entry counts use tagged papers once, excluding review and untagged items', () => {
  const data = entryTagData(tree, papers);
  assert.equal(data.taggedCount, 2);
  assert.deepEqual(data.groups.map(group => group.id), ['g1', '@unfiled']);
  assert.deepEqual(data.groups[0].tags.map(tag => [tag.id, tag.count]), [['a', 1], ['b', 1]]);
  assert.equal(data.groups[1].tags[0].count, 1);
  assert.equal(tree.groups[0].tags[0].count, undefined, 'the tag tree is not mutated');
});

test('tag-name filtering is case-insensitive, keeps groups, and does not mutate input', () => {
  const data = entryTagData(tree, papers);
  assert.deepEqual(filterEntryTags(data.groups, ' alpha ').map(group => group.tags.map(tag => tag.id)), [['a']]);
  assert.deepEqual(filterEntryTags(data.groups, '标签').map(group => group.tags.map(tag => tag.id)), [['c']]);
  assert.equal(filterEntryTags(data.groups, 'missing').length, 0);
  assert.equal(data.groups[0].tags.length, 2);
});

function controllerHarness(t, {hooks = {}} = {}) {
  const listeners = new Map();
  const root = {
    hidden:true,
    innerHTML:'',
    addEventListener(type, listener) { listeners.set(type, listener); },
    querySelector() { return null; },
    contains() { return false; },
    replaceChildren() { this.innerHTML = ''; },
  };
  const library = {
    getPapers:() => papers,
    getTagTree:() => tree,
    isOnline:() => true,
    subscribe:() => () => {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = {activeElement:null};
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const entry = createSearchEntry({root, library, escapeHTML:String, hooks});
  return {entry, root, listeners};
}

test('entry controller declines workspace destinations without rendering an entry mode', t => {
  const activeChanges = [];
  const {entry, root} = controllerHarness(t, {hooks:{onActiveChange:value => activeChanges.push(value)}});
  assert.equal(entry.show({online:true, organize:true, itemCount:1, taggedCount:1}), false);
  assert.equal(entry.show({online:true, startupConsumed:true, itemCount:1, taggedCount:1}), false);
  assert.equal(entry.isActive(), false);
  assert.equal(entry.mode(), null);
  assert.equal(root.hidden, true);
  assert.equal(root.innerHTML, '');
  assert.deepEqual(activeChanges, []);
});

test('keyword Enter leaves IME composition alone and submits a committed draft once', async t => {
  const submissions = [];
  const {entry, listeners} = controllerHarness(t, {hooks:{onSubmit:payload => submissions.push(payload)}});
  assert.equal(entry.show({online:true}), true);
  listeners.get('input')({target:{id:'entryKeyword', value:' needle '}});
  const keydown = listeners.get('keydown');
  const event = {
    target:{id:'entryKeyword'}, key:'Enter', isComposing:true, keyCode:229,
    defaultPrevented:false,
    preventDefault() { this.defaultPrevented = true; },
  };
  keydown(event);
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(submissions, []);
  event.isComposing = false;
  keydown(event);
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(submissions, []);
  event.keyCode = 13;
  keydown(event);
  await Promise.resolve();
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(submissions, [{q:'needle', tagIds:[]}]);
});
