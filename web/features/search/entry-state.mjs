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

export function buildEntrySubmission({q = '', tagIds = []} = {}, validIds) {
  const keyword = normalizeKeyword(q);
  const tags = pruneTagIds(tagIds, validIds);
  if (!keyword && !tags.length) return null;
  return {q:keyword, tagIds:tags};
}

export function createEntryState(initial = {}) {
  const tagIdSet = validIds => validIds instanceof Set ? new Set(validIds) : new Set(validIds || []);
  let validIds = tagIdSet(initial.validTagIds);
  let draft = {
    q:normalizeKeyword(initial.q),
    tagIds:pruneTagIds(initial.tagIds, validIds),
  };

  const snapshot = () => Object.freeze({q:draft.q, tagIds:Object.freeze(draft.tagIds.slice())});
  const submission = () => buildEntrySubmission(draft, validIds);
  const api = {
    get:snapshot,
    setKeyword(q) { draft.q = normalizeKeyword(q); return snapshot(); },
    addTag(id) {
      if (validIds.has(id) && !draft.tagIds.includes(id)) draft.tagIds.push(id);
      return snapshot();
    },
    removeTag(id) {
      draft.tagIds = draft.tagIds.filter(tagId => tagId !== id);
      return snapshot();
    },
    toggleTag(id) {
      return draft.tagIds.includes(id) ? api.removeTag(id) : api.addTag(id);
    },
    prune(nextValidIds) {
      validIds = tagIdSet(nextValidIds);
      draft.tagIds = pruneTagIds(draft.tagIds, validIds);
      return snapshot();
    },
    canSubmit:() => submission() !== null,
    submit() { return submission(); },
    clear() {
      draft = {q:'', tagIds:[]};
      return snapshot();
    },
  };
  return Object.freeze(api);
}

// Destinations are entry modes, not routes: offline always wins over stale/empty library data.
export function resolveInitialDestination({online = false, organize = false, startupConsumed = false,
  itemCount = 0, taggedCount = 0} = {}) {
  if (!online) return 'offline';
  if (organize) return 'workspace';
  if (startupConsumed) return 'workspace';
  if (itemCount === 0) return 'import';
  if (taggedCount === 0) return 'organize';
  return 'search';
}
