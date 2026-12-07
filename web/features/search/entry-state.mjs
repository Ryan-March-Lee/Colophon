// The search entry owns only a temporary draft. It never reads or writes the workspace model.
const normalizeKeyword = value => typeof value === 'string' ? value.trim() : '';

export function validTagIds(tagTree) {
  const ids = new Set((tagTree?.groups || []).flatMap(group => group.tags || []).map(tag => tag.id));
  for (const tag of tagTree?.unfiled || []) ids.add(tag.id);
  return ids;
}

export function pruneTagIds(ids, validIds) {
  const valid = validIds instanceof Set ? validIds : new Set(validIds || []);
  return [...new Set((Array.isArray(ids) ? ids : []).filter(id => valid.has(id)))];
}

export function buildEntrySubmission({q = '', tagIds = [], excludeTagIds = []} = {}, validIds) {
  const keyword = normalizeKeyword(q);
  const excluded = pruneTagIds(excludeTagIds, validIds);
  const tags = pruneTagIds(tagIds, validIds).filter(id => !excluded.includes(id));
  if (!keyword && !tags.length && !excluded.length) return null;
  return {q:keyword, tagIds:tags, excludeTagIds:excluded};
}

export function createEntryState(initial = {}) {
  const tagIdSet = validIds => validIds instanceof Set ? new Set(validIds) : new Set(validIds || []);
  let validIds = tagIdSet(initial.validTagIds);
  const excluded = pruneTagIds(initial.excludeTagIds, validIds);
  let draft = {
    q:normalizeKeyword(initial.q),
    tagIds:pruneTagIds(initial.tagIds, validIds).filter(id => !excluded.includes(id)),
    excludeTagIds:excluded,
  };

  const snapshot = () => Object.freeze({q:draft.q,
    tagIds:Object.freeze(draft.tagIds.slice()), excludeTagIds:Object.freeze(draft.excludeTagIds.slice())});
  const submission = () => buildEntrySubmission(draft, validIds);
  const api = {
    get:snapshot,
    setKeyword(q) { draft.q = normalizeKeyword(q); return snapshot(); },
    addTag(id) {
      if (validIds.has(id) && !draft.tagIds.includes(id)) {
        draft.tagIds.push(id);
        draft.excludeTagIds = draft.excludeTagIds.filter(tagId => tagId !== id);
      }
      return snapshot();
    },
    excludeTag(id) {
      if (validIds.has(id) && !draft.excludeTagIds.includes(id)) {
        draft.excludeTagIds.push(id);
        draft.tagIds = draft.tagIds.filter(tagId => tagId !== id);
      }
      return snapshot();
    },
    removeTag(id, field = 'include') {
      const key = field === 'exclude' ? 'excludeTagIds' : 'tagIds';
      draft[key] = draft[key].filter(tagId => tagId !== id);
      return snapshot();
    },
    toggleTag(id, exclude = false) {
      const field = exclude ? 'exclude' : 'include';
      const selected = exclude ? draft.excludeTagIds : draft.tagIds;
      return selected.includes(id) ? api.removeTag(id, field) : (exclude ? api.excludeTag(id) : api.addTag(id));
    },
    prune(nextValidIds) {
      validIds = tagIdSet(nextValidIds);
      draft.tagIds = pruneTagIds(draft.tagIds, validIds);
      draft.excludeTagIds = pruneTagIds(draft.excludeTagIds, validIds);
      return snapshot();
    },
    canSubmit:() => submission() !== null,
    submit() { return submission(); },
    clear() {
      draft = {q:'', tagIds:[], excludeTagIds:[]};
      return snapshot();
    },
  };
  return Object.freeze(api);
}

// Destinations are entry modes, not routes: incompatibility wins over all library data.
export function resolveInitialDestination({online = false, incompatible = false, organize = false, startupConsumed = false,
  itemCount = 0, taggedCount = 0} = {}) {
  if (incompatible) return 'incompatible';
  if (!online) return 'offline';
  if (organize) return 'workspace';
  if (startupConsumed) return 'workspace';
  if (itemCount === 0) return 'import';
  if (taggedCount === 0) return 'organize';
  return 'search';
}
