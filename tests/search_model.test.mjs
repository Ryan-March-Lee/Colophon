import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSearchModel} from '../web/features/search/model.mjs';
import {createLibrary} from '../web/library/store.mjs';
import {YEAR_GROUP} from '../web/retrieval.mjs';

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
