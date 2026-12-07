import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildEntrySubmission, createEntryState, pruneTagIds,
  resolveInitialDestination, validTagIds} from '../web/features/search/entry-state.mjs';

const tree = {groups:[{tags:[{id:'a'}, {id:'b'}]}], unfiled:[{id:'c'}]};

test('draft operations stay isolated and return immutable snapshots', () => {
  const state = createEntryState({q:'  topic  ', tagIds:['a', 'a', 'missing'], validTagIds:validTagIds(tree)});
  assert.deepEqual(state.get(), {q:'topic', tagIds:['a'], excludeTagIds:[]});
  assert.equal(Object.isFrozen(state.get()), true);
  assert.equal(Object.isFrozen(state.get().tagIds), true);
  state.addTag('b');
  state.toggleTag('c');
  assert.deepEqual(state.submit(), {q:'topic', tagIds:['a', 'b', 'c'], excludeTagIds:[]});
  state.removeTag('b');
  state.toggleTag('c');
  assert.deepEqual(state.get().tagIds, ['a']);
  state.setKeyword('  ');
  assert.equal(state.canSubmit(), true);
  state.prune(new Set(['b']));
  assert.deepEqual(state.get(), {q:'', tagIds:[], excludeTagIds:[]});
  assert.equal(state.canSubmit(), false);
  assert.equal(state.submit(), null);
  state.prune(new Set(['b', 'c']));
  state.addTag('b');
  assert.equal(state.canSubmit(), true);
  state.clear();
  assert.deepEqual(state.get(), {q:'', tagIds:[], excludeTagIds:[]});
});

test('entry draft rejects invalid tags and keeps submit eligibility aligned with pruning', () => {
  const state = createEntryState({validTagIds:new Set(['a'])});
  assert.deepEqual(state.addTag('gone'), {q:'', tagIds:[], excludeTagIds:[]});
  assert.equal(state.canSubmit(), false);
  assert.equal(state.submit(), null);
  assert.deepEqual(state.toggleTag('a'), {q:'', tagIds:['a'], excludeTagIds:[]});
  assert.equal(state.canSubmit(), true);
  assert.deepEqual(state.submit(), {q:'', tagIds:['a'], excludeTagIds:[]});
  assert.deepEqual(state.prune(new Set(['a'])), {q:'', tagIds:['a'], excludeTagIds:[]});
  assert.deepEqual(state.prune([]), {q:'', tagIds:[], excludeTagIds:[]});
  assert.equal(state.canSubmit(), false);
  assert.equal(state.submit(), null);
  state.setKeyword('  keyword  ');
  assert.equal(state.canSubmit(), true);
  assert.deepEqual(state.submit(), {q:'keyword', tagIds:[], excludeTagIds:[]});
});

test('submission trims keywords, prunes and deduplicates ids, and never mutates inputs', () => {
  const ids = Object.freeze(['a', 'a', 'gone', 'c']);
  const input = Object.freeze({q:'  paper  ', tagIds:ids});
  const valid = new Set(['a', 'b', 'c']);
  assert.deepEqual(buildEntrySubmission(input, valid), {q:'paper', tagIds:['a', 'c'], excludeTagIds:[]});
  assert.deepEqual(input, {q:'  paper  ', tagIds:['a', 'a', 'gone', 'c']});
  assert.deepEqual(pruneTagIds(ids, ['a', 'c']), ['a', 'c']);
  assert.deepEqual(validTagIds(tree), new Set(['a', 'b', 'c']));
});

test('only keyword and only tag drafts are submittable, double empty is not', () => {
  assert.deepEqual(buildEntrySubmission({q:' x ', tagIds:[]}), {q:'x', tagIds:[], excludeTagIds:[]});
  assert.deepEqual(buildEntrySubmission({q:' ', tagIds:['a']}, validTagIds(tree)), {q:'', tagIds:['a'], excludeTagIds:[]});
  assert.equal(buildEntrySubmission({q:' ', tagIds:['gone']}, validTagIds(tree)), null);
  assert.equal(buildEntrySubmission({q:'', tagIds:[]}), null);
  assert.equal(buildEntrySubmission(), null);
});

test('excluded tags are submittable alone, prune independently, and take precedence', () => {
  const state = createEntryState({validTagIds:validTagIds(tree)});
  assert.deepEqual(state.toggleTag('a', true), {q:'', tagIds:[], excludeTagIds:['a']});
  assert.equal(state.canSubmit(), true);
  assert.deepEqual(state.submit(), {q:'', tagIds:[], excludeTagIds:['a']});
  state.toggleTag('a');
  assert.deepEqual(state.get(), {q:'', tagIds:['a'], excludeTagIds:[]});
  state.toggleTag('a', true);
  state.addTag('b');
  state.prune(new Set(['a']));
  assert.deepEqual(state.get(), {q:'', tagIds:[], excludeTagIds:['a']});
  state.removeTag('a', 'exclude');
  assert.equal(state.canSubmit(), false);
  assert.deepEqual(buildEntrySubmission({tagIds:['a', 'b'], excludeTagIds:['a', 'gone', 'a']}, validTagIds(tree)),
    {q:'', tagIds:['b'], excludeTagIds:['a']});
});

test('initial destination prioritizes incompatibility, offline, deep links, consumption, then library guidance', () => {
  const online = {online:true, itemCount:3, taggedCount:2};
  assert.equal(resolveInitialDestination({...online, incompatible:true, organize:true, startupConsumed:true}), 'incompatible');
  assert.equal(resolveInitialDestination({incompatible:true}), 'incompatible');
  assert.equal(resolveInitialDestination(), 'offline');
  assert.equal(resolveInitialDestination({...online, online:false, organize:true, startupConsumed:true}), 'offline');
  assert.equal(resolveInitialDestination({...online, organize:true, startupConsumed:true}), 'workspace');
  assert.equal(resolveInitialDestination({...online, startupConsumed:true}), 'workspace');
  assert.equal(resolveInitialDestination({...online, itemCount:0, taggedCount:0}), 'import');
  assert.equal(resolveInitialDestination({...online, taggedCount:0}), 'organize');
  assert.equal(resolveInitialDestination(online), 'search');
});
