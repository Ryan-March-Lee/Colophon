import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSearchModel} from '../web/features/search/model.mjs';
import {createLibrary} from '../web/library/store.mjs';
import {YEAR_GROUP} from '../web/retrieval.mjs';
import {createTagQuery} from '../web/features/search/tag-query.mjs';

const paper = (id, year, topicIds, needsReview = false) => ({
  id, title:id, year, topicIds, needsReview, authors:['Author'], tags:{topic:topicIds},
});

async function fixture() {
  const items = [paper('new', 2025, ['a', 'b']), paper('old', 2010, ['b']),
    paper('unknown', null, ['a']), paper('review paper', null, [], true), paper('untagged paper', 2025, [])];
  const library = createLibrary({request:async url => ({ok:true, json:async () => url === '/api/items'
    ? {items} : {groups:[{id:'g', tags:[{id:'a'}, {id:'b'}]}]}})});
  const search = createSearchModel({library});
  await library.refreshPapers();
  await library.refreshGroups();
  return {library, search, ids:() => search.matched().map(p => p.id)};
}

test('tag query replaces the complete query in one notification without aliasing input', () => {
  let notifications = 0;
  const query = createTagQuery(() => { notifications++; });
  const next = {op:'or', include:['a'], exclude:['b']};
  query.replace(next);
  assert.equal(notifications, 1);
  next.include.push('c');
  assert.deepEqual(query.get(), {op:'or', include:['a'], exclude:['b']});
  const snapshot = query.get();
  snapshot.include.push('d');
  assert.deepEqual(query.get().include, ['a']);
});

test('tag query replacement deduplicates ids and gives exclusions precedence', () => {
  const query = createTagQuery();
  query.replace({op:'or', include:['a', 'a', 'b', 'c'], exclude:['b', 'b', 'd']});
  assert.deepEqual(query.get(), {op:'or', include:['a', 'c'], exclude:['b', 'd']});
  assert.equal(query.selection('a'), 'include');
  assert.equal(query.selection('b'), 'exclude');
  query.replace({include:['a', 'a'], exclude:['a']});
  assert.deepEqual(query.get(), {op:'and', include:[], exclude:['a']});
});

test('tag first click, include/exclude, counts, merge and pruning update live results', async () => {
  const {library, search, ids} = await fixture();
  assert.equal(search.groupResult('g').options.find(option => option.key === 'a').count, 2);
  search.tagQuery.toggle('a', false);
  assert.deepEqual(ids(), ['new', 'unknown']);
  search.tagQuery.toggle('a', true);
  assert.deepEqual(ids(), ['old']);
  search.tagQuery.toggle('b', false);
  search.tagQuery.replace('a', 'b');
  assert.deepEqual(search.tagQuery.get(), {op:'and', include:[], exclude:['b']});
  library.removeTag('b');
  assert.deepEqual(search.tagQuery.get().exclude, []);
  assert.deepEqual(ids(), ['new', 'unknown']);
});

test('range, unknown year, per-queue filters and export snapshots are independent', async () => {
  const {search, ids} = await fixture();
  search.setSort('year-asc');
  assert.deepEqual(ids(), ['old', 'new', 'unknown']);
  search.setYearDraft('yearFrom', '2020');
  search.setYearDraft('yearTo', '2025');
  assert.equal(search.updateRange(), true);
  assert.deepEqual(ids(), ['new', 'unknown']);
  search.setUnknown(false);
  assert.deepEqual(ids(), ['new']);
  assert.deepEqual(search.counts(), {count:1, total:3});
  const snapshot = search.exportSnapshot();
  assert.throws(() => snapshot.groupFilters[YEAR_GROUP].terms[0].range.push(2026), TypeError);

  search.setScope('review');
  search.setQuery('review');
  search.setUnknown(false);
  assert.deepEqual(ids(), []);
  search.setScope('untagged');
  assert.equal(search.getQuery(), '');
  assert.deepEqual(ids(), ['untagged paper']);
  search.setQuery('no match');
  search.setScope('review');
  assert.equal(search.getQuery(), 'review');
  assert.deepEqual(ids(), []);
  search.setScope('tagged');
  search.clear();
  assert.deepEqual(ids(), ['old', 'new', 'unknown']);
  assert.deepEqual(snapshot.groupFilters[YEAR_GROUP], {includeUnknown:false, terms:[{range:[2020, 2025]}]});
});

test('start search atomically replaces all tagged conditions and preserves queue drafts', async () => {
  const {search, ids} = await fixture();
  search.setSort('year-asc');
  search.setQuery('old keyword');
  search.setYearDraft('yearFrom', '2000');
  search.setYearDraft('yearTo', '2020');
  search.setYearDraft('yearSingle', '2011');
  search.setYearDraft('adding', true);
  search.updateRange();
  search.setUnknown(false);
  search.setStar(true);
  search.addMetadata('@author', 'Author');
  search.setMetadataDraft('@org', 'draft org');
  search.tagQuery.toggle('b', true);
  search.tagQuery.setOperator('or');

  search.setScope('review');
  search.setQuery('review draft');
  search.setStar(true);
  search.setScope('untagged');
  search.setQuery('untagged draft');
  search.setYearDraft('yearFrom', '2024');

  const payload = Object.freeze({q:'  new  ', tagIds:Object.freeze(['a', 'deleted', 'a']), excludeTagIds:Object.freeze([])});
  assert.equal(search.applyStartSearch(payload), true);
  assert.deepEqual(search.tagQuery.get(), {op:'and', include:['a'], exclude:[]});
  assert.deepEqual(ids(), ['new']);
  assert.equal(search.getQuery(), 'new');
  assert.equal(search.getSort(), 'year-asc');
  assert.deepEqual(search.yearDraft(), {yearFrom:'', yearTo:'', yearSingle:'', adding:false});
  assert.equal(search.includesUnknown(), true);
  assert.deepEqual(search.terms(YEAR_GROUP), []);
  assert.deepEqual(search.terms('@star'), []);
  assert.deepEqual(search.terms('@author'), []);
  assert.equal(search.metadataDraft('@org'), '');

  search.setScope('review');
  assert.equal(search.getQuery(), 'review draft');
  assert.deepEqual(search.terms(YEAR_GROUP), []);
  search.setScope('untagged');
  assert.equal(search.getQuery(), 'untagged draft');
  assert.deepEqual(search.yearDraft(), {yearFrom:'2024', yearTo:'', yearSingle:'', adding:false});
});

test('start search carries entry exclusions into the same tagged query as the workspace', async () => {
  const {search, ids} = await fixture();
  search.tagQuery.toggle('a', false);
  assert.equal(search.applyStartSearch({q:'', tagIds:[], excludeTagIds:['b']}), true);
  assert.deepEqual(search.tagQuery.get(), {op:'and', include:[], exclude:['b']});
  assert.deepEqual(ids(), ['unknown']);
  assert.equal(search.applyStartSearch({q:'', tagIds:['a'], excludeTagIds:['a']}), true);
  assert.deepEqual(search.tagQuery.get(), {op:'and', include:[], exclude:['a']});
  assert.deepEqual(ids(), ['old']);
});

test('start search clears previous entry conditions and rejects an empty effective draft', async () => {
  const {search, ids} = await fixture();
  assert.equal(search.applyStartSearch({q:'', tagIds:['b']}), true);
  assert.deepEqual(ids(), ['new', 'old']);
  assert.equal(search.applyStartSearch({q:'  needle  ', tagIds:['missing']}), true);
  assert.deepEqual(search.tagQuery.get(), {op:'and', include:[], exclude:[]});
  assert.deepEqual(ids(), []);
  assert.equal(search.getQuery(), 'needle');

  const before = search.exportSnapshot();
  assert.equal(search.applyStartSearch({q:'  ', tagIds:['missing']}), false);
  assert.deepEqual(search.exportSnapshot(), before);
});
