import * as Retrieval from '../../retrieval.mjs';
import {parseFilterYear, parseFilterYearRange} from './year-filter.mjs';
import {createTagQuery} from './tag-query.mjs';
import {buildEntrySubmission, validTagIds} from './entry-state.mjs';

export const METADATA_FACETS = [
  {key:'year', label:'年份'}, {key:'author', label:'作者'},
  {key:'org', label:'单位'}, {key:'venue', label:'期刊'},
];
export const SCOPE_LABELS = {review:'待补全', untagged:'未打标', tagged:'已打标'};
export const labelOf = key => METADATA_FACETS.find(facet => facet.key === key)?.label || key;

const emptyDraft = () => ({q:'', filters:{'@year':{terms:[], includeUnknown:true}},
  year:{yearFrom:'', yearTo:'', yearSingle:'', adding:false}, metadata:{}});

export function metadataValues(paper, key) {
  return key === 'year' ? (Number.isFinite(paper.year) ? [String(paper.year)] : []) : Retrieval.metadataValues(paper, key);
}

function metadataGroups(papers, filters = {}) {
  const {terms = [], includeUnknown = true} = filters[Retrieval.YEAR_GROUP] || {};
  const groups = [{kind:Retrieval.YEAR, group_id:Retrieval.YEAR_GROUP, terms, includeUnknown}];
  for (const {key} of METADATA_FACETS.slice(1)) {
    const id = '@' + key;
    const options = new Map();
    for (const paper of papers) for (const value of metadataValues(paper, key)) {
      const optionKey = Retrieval.termKey(Retrieval.META, value);
      if (!options.has(optionKey)) options.set(optionKey, value);
    }
    groups.push({kind:Retrieval.META, group_id:id, op:'any', terms:filters[id]?.terms || [],
      options:[...options.values()].sort((a,b) => a.localeCompare(b, 'zh'))});
  }
  return groups;
}

export function sortPapers(a, b, sort) {
  if (a.year == null) return b.year == null ? 0 : 1;
  if (b.year == null) return -1;
  return sort === 'year-asc' ? a.year - b.year : b.year - a.year;
}

function groupKind(id) {
  if (id === Retrieval.YEAR_GROUP) return Retrieval.YEAR;
  if (id === Retrieval.STAR_GROUP) return Retrieval.ATTR;
  return Retrieval.META;
}

function freezeSnapshot(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

export function createSearchModel({library, initialScope = 'tagged'}) {
  const drafts = {all:emptyDraft(), tagged:emptyDraft(), review:emptyDraft(), untagged:emptyDraft()};
  let scope = initialScope;
  let collection = initialScope;
  const inCollection = () => scope === 'all' || scope === 'tagged';
  let sort = 'year-desc';
  let cached = null;
  const draft = () => drafts[scope];
  const papersIn = key => key === 'all' ? library.getPapers() : library.getPapers().filter(paper => Retrieval.labelState(paper) === key);
  const pendingCounts = () => {
    const review = papersIn('review').length;
    const untagged = papersIn('untagged').length;
    return {review, untagged, total:review + untagged};
  };
  const invalidate = () => { cached = null; };
  const tagQuery = createTagQuery(invalidate);
  const filterFor = id => draft().filters[id] ??= {terms:[]};

  library.subscribe(change => {
    invalidate();
    if (change !== 'groups') return;
    const {groups, unfiled} = library.getTagTree();
    tagQuery.retain(new Set([...groups.flatMap(group => group.tags), ...unfiled].map(tag => tag.id)));
  });

  function evaluation() {
    if (cached) return cached.result;
    const papers = papersIn(scope);
    const {q, filters} = draft();
    const groups = metadataGroups(papers, filters);
    const filter = {q, groups};
    if (inCollection()) {
      filter.tagQuery = tagQuery.get();
      groups.push({kind:Retrieval.ATTR, group_id:Retrieval.STAR_GROUP,
        terms:filters[Retrieval.STAR_GROUP]?.terms || [], options:[{star:true}]});
      const tree = library.getTagTree();
      for (const group of [...tree.groups, {id:Retrieval.UNFILED, tags:tree.unfiled}]) {
        groups.push({kind:Retrieval.TAG, group_id:group.id, op:'any', terms:[], options:group.tags.map(tag => tag.id)});
      }
    }
    const result = freezeSnapshot(Retrieval.evaluate(papers, filter));
    cached = {papers, filter, result};
    return result;
  }

  function matched() {
    const papers = evaluation().matched.slice();
    if (inCollection()) papers.sort((a,b) => sortPapers(a, b, sort));
    return Object.freeze(papers);
  }

  function toggleTerm(id, term) {
    const filter = filterFor(id);
    const kind = groupKind(id);
    const key = Retrieval.termKey(kind, term);
    const index = filter.terms.findIndex(value => Retrieval.termKey(kind, value) === key);
    if (index >= 0) filter.terms.splice(index, 1);
    else filter.terms.push(term);
    invalidate();
  }

  function updateRange() {
    const {yearFrom, yearTo} = draft().year;
    const term = parseFilterYearRange(yearFrom, yearTo);
    const filter = filterFor(Retrieval.YEAR_GROUP);
    const current = filter.terms.find(value => value.range);
    if (term ? current && current.range[0] === term.range[0] && current.range[1] === term.range[1] : !current) return false;
    filter.terms = filter.terms.filter(Number.isInteger);
    if (term) filter.terms.unshift(term);
    invalidate();
    return true;
  }

  function groupResult(id) {
    return evaluation().groups.find(group => group.group_id === id);
  }

  return Object.freeze({
    tagQuery, papersIn, pendingCounts, matched, groupResult,
    collectionScope:() => collection,
    setScope(next) {
      if (next === scope) return;
      scope = next;
      if (inCollection()) collection = scope;
      invalidate();
    },
    getQuery:() => draft().q,
    setQuery(q) { draft().q = q; invalidate(); },
    getSort:() => sort,
    setSort(value) { sort = value; },
    counts() { const {count, total} = evaluation(); return {count, total}; },
    rescue() { evaluation(); return Retrieval.rescue(cached.papers, cached.filter, 5); },
    terms:id => structuredClone(draft().filters[id]?.terms || []),
    includesUnknown:() => draft().filters[Retrieval.YEAR_GROUP].includeUnknown,
    yearDraft:() => ({...draft().year}),
    setYearDraft(field, value) { draft().year[field] = value; },
    metadataDraft:id => draft().metadata[id] || '',
    setMetadataDraft(id, value) { draft().metadata[id] = value; },
    toggleTerm, updateRange,
    addSingleYear() {
      const year = parseFilterYear(draft().year.yearSingle);
      if (year === null) return false;
      const {terms} = filterFor(Retrieval.YEAR_GROUP);
      if (!terms.includes(year)) terms.push(year);
      draft().year.yearSingle = '';
      invalidate();
      return true;
    },
    removeSingleYear(year) {
      const filter = filterFor(Retrieval.YEAR_GROUP);
      filter.terms = filter.terms.filter(term => term !== year);
      invalidate();
    },
    setUnknown(value) { filterFor(Retrieval.YEAR_GROUP).includeUnknown = value; invalidate(); },
    setStar(value) { filterFor(Retrieval.STAR_GROUP).terms = value ? [{star:true}] : []; invalidate(); },
    addMetadata(id, text) {
      const key = Retrieval.termKey(Retrieval.META, text.trim());
      const option = groupResult(id)?.options.find(entry => entry.key === key && !entry.selected);
      if (!option) return false;
      draft().metadata[id] = '';
      filterFor(id).terms.push(option.term);
      invalidate();
      return true;
    },
    applyRescue({kind, group, key}) {
      const filter = filterFor(group);
      if (kind === 'include-unknown') filter.includeUnknown = true;
      else {
        filter.terms = filter.terms.filter(term => {
          if (Retrieval.termKey(groupKind(group), term) !== key) return true;
          if (group === Retrieval.YEAR_GROUP && term.range) {
            draft().year.yearFrom = draft().year.yearTo = '';
          }
          return false;
        });
      }
      invalidate();
    },
    applyStartSearch(payload) {
      const submission = buildEntrySubmission(payload, validTagIds(library.getTagTree()));
      if (!submission) return false;
      // Assignment is synchronous: subscribers observe one complete query and one invalidation.
      scope = collection = 'tagged';
      drafts.tagged = emptyDraft();
      drafts.tagged.q = submission.q;
      tagQuery.replace({op:'and', include:submission.tagIds, exclude:submission.excludeTagIds});
      return true;
    },
    clear() {
      drafts[scope] = emptyDraft();
      if (inCollection()) tagQuery.clear();
      invalidate();
    },
    exportSnapshot() {
      const papers = library.getPapers();
      const {groups, unfiled} = library.getTagTree();
      return freezeSnapshot({papers, scope, sort:inCollection() ? sort : 'queue',
        groupFilters:structuredClone(draft().filters),
        filter:{q:draft().q, tagQuery:inCollection() ? tagQuery.get() : {op:'and', include:[], exclude:[]}},
        choices:metadataGroups(papers).filter(group => group.kind === Retrieval.META)
          .map(group => ({...group, label:labelOf(group.group_id.slice(1))})),
        tagGroups:[...groups, {name:'未分组', tags:unfiled}],
      });
    },
  });
}
