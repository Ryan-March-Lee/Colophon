import {itemsApi, isItemsHttpError} from '../api/items.mjs';
import {tagsApi} from '../api/tags.mjs';
import {UNFILED} from '../retrieval.mjs';
import {createWriteQueue} from './writes.mjs';

const PATCH_FIELDS = {note_md:'note', starred:'starred'};

// Published records contain only JSON data. Replacements keep older snapshots intact.
function freezeRecord(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeRecord(child);
    Object.freeze(value);
  }
  return value;
}

function withPaperTopics(paper, source) {
  return {...paper, tags:{...paper.tags, topic:source.tags.topic},
    topicIds:source.topicIds, topicGroups:source.topicGroups, needsReview:source.needsReview};
}

function withPaperMetadata(paper, source) {
  const {title, authors, year, venue, doi, arxivId, url, abstract, needsReview, missing} = source;
  return {...paper, title, authors, year, venue, doi, arxivId, url, abstract, needsReview, missing,
    tags:{...paper.tags, year:source.tags.year, author:source.tags.author, org:source.tags.org}};
}

export function createLibrary({items = itemsApi, tags = tagsApi, onSaveError}) {
  let online = false;
  let papers = Object.freeze([]);
  let byId = new Map();
  let tree = freezeRecord({groups:[], unfiled:[]});
  let itemRead = 0, appliedItemRead = 0;
  let tagRead = 0, appliedTagRead = 0;
  const deletedItems = new Set();
  const deletedTags = new Set();
  const listeners = new Set();
  const writes = createWriteQueue({items, onSaveError, isDeleted:id => deletedItems.has(id)});

  function publish(change) {
    for (const listener of listeners) listener(change);
  }

  function setPapers(next) {
    papers = freezeRecord(next);
    byId = new Map(papers.map(paper => [paper.id, paper]));
  }

  function replacePaper(paper, change) {
    const saved = freezeRecord(paper);
    byId.set(saved.id, saved);
    papers = Object.freeze(papers.map(entry => entry.id === saved.id ? saved : entry));
    publish(change);
  }

  function withoutDeletedTags(paper) {
    const ids = paper.topicIds;
    if (!ids?.some(id => deletedTags.has(id))) return paper;
    const keep = (_, index) => !deletedTags.has(ids[index]);
    return {...paper,
      tags:{...paper.tags, topic:paper.tags.topic.filter(keep)},
      topicIds:ids.filter(keep),
      topicGroups:paper.topicGroups?.filter(keep),
    };
  }

  async function refreshPapers() {
    const sequence = ++itemRead;
    const read = writes.preserveDuringRead();
    try {
      const freshItems = await items.listItems();
      if (sequence < appliedItemRead) return;

      setPapers(freshItems.filter(paper => !deletedItems.has(paper.id)).map(fresh => {
        const paper = withoutDeletedTags(fresh);
        const local = byId.get(paper.id);
        if (!local) return paper;
        const merged = {...paper};
        for (const [field, property] of Object.entries(PATCH_FIELDS)) {
          if (read.shouldPreserve(paper.id, field)) merged[property] = local[property];
        }
        const topics = read.shouldPreserve(paper.id, 'topics') ? withPaperTopics(merged, local) : merged;
        return read.shouldPreserve(paper.id, 'metadata') ? withPaperMetadata(topics, local) : topics;
      }));
      appliedItemRead = sequence;
      online = true;
    } finally {
      read.finish();
    }
    publish('papers');
  }

  async function refreshGroups() {
    if (!online) return false;
    const sequence = ++tagRead;
    try {
      const data = await tags.getTagTree();
      if (sequence < appliedTagRead) return true;
      const keep = tag => !deletedTags.has(tag.id);
      const groups = (data.groups || []).map(group => {
        const tags = group.tags.filter(keep);
        return {...group, tags, count:tags.length};
      });
      tree = freezeRecord({groups, unfiled:(data.unfiled || []).filter(keep)});
      appliedTagRead = sequence;
    } catch (error) {
      return false;
    }
    publish('groups');
    return true;
  }

  function findGroup(id) {
    if (id === UNFILED) return {id, name:'未分组', color:'var(--warn)', tags:tree.unfiled};
    return tree.groups.find(group => group.id === id) || null;
  }

  function findTag(id) {
    for (const group of tree.groups) {
      const tag = group.tags.find(entry => entry.id === id);
      if (tag) return {group, tag};
    }
    const tag = tree.unfiled.find(entry => entry.id === id);
    return tag ? {group:null, tag} : null;
  }

  function replaceTree(next) {
    tree = freezeRecord(next);
    // A read started before this confirmed mutation cannot undo its local fallback.
    appliedTagRead = ++tagRead;
    publish('groups');
  }

  function addGroup(group) {
    if (!findGroup(group.id)) replaceTree({...tree, groups:[...tree.groups, {...group, tags:[], count:0}]});
  }

  function changeGroupTags(groupId, change, snapshot = tree) {
    if (groupId === UNFILED) return {...snapshot, unfiled:change(snapshot.unfiled)};
    return {...snapshot, groups:snapshot.groups.map(group => {
      if (group.id !== groupId) return group;
      const tags = change(group.tags);
      return {...group, tags, count:tags.length};
    })};
  }

  function addTag(groupId, tag) {
    if (!deletedTags.has(tag.id) && !findTag(tag.id) && findGroup(groupId)) {
      replaceTree(changeGroupTags(groupId, tags => [...tags, tag]));
    }
  }

  function moveTag(id, targetId) {
    const hit = findTag(id);
    const sourceId = hit?.group?.id ?? UNFILED;
    if (!hit || sourceId === targetId || !findGroup(targetId)) return;
    const next = changeGroupTags(sourceId, tags => tags.filter(tag => tag.id !== id));
    const groupId = targetId === UNFILED ? null : targetId;
    setPapers(papers.map(paper => {
      if (!paper.topicGroups || !paper.topicIds.includes(id)) return paper;
      writes.recordChange(paper.id, ['topics']);
      return {...paper, topicGroups:paper.topicGroups.map((group, index) => paper.topicIds[index] === id ? groupId : group)};
    }));
    replaceTree(changeGroupTags(targetId, tags => [...tags, hit.tag], next));
  }

  function setTagDefinition(id, definition) {
    const hit = findTag(id);
    if (!hit) return;
    const groupId = hit.group?.id ?? UNFILED;
    replaceTree(changeGroupTags(groupId, tags => tags.map(tag => tag.id === id ? {...tag, definition} : tag)));
  }

  function removeTag(id) {
    deletedTags.add(id);
    const keep = tag => tag.id !== id;
    setPapers(papers.map(withoutDeletedTags));
    replaceTree({groups:tree.groups.map(group => {
      const tags = group.tags.filter(keep);
      return {...group, tags, count:tags.length};
    }), unfiled:tree.unfiled.filter(keep)});
    publish('papers');
  }

  function applyPaperTags(itemId, saved) {
    const paper = byId.get(itemId);
    const clean = withoutDeletedTags(saved);
    if (paper) {
      writes.recordChange(itemId, ['topics']);
      replacePaper(withPaperTopics(paper, clean), 'papers');
    }
    return clean;
  }

  function applyPaperMetadata(saved) {
    const paper = byId.get(saved.id);
    if (!paper) return;
    writes.recordChange(saved.id, ['metadata']);
    replacePaper(withPaperMetadata(paper, saved), 'papers');
  }

  function schedulePatch(itemId, patch) {
    const paper = byId.get(itemId);
    if (!online || !paper) return;
    const next = {...paper};
    for (const [field, property] of Object.entries(PATCH_FIELDS)) {
      if (Object.hasOwn(patch, field)) next[property] = patch[field];
    }
    writes.schedulePatch(itemId, patch);
    replacePaper(next, 'patch');
  }

  async function deletePaper(id) {
    let data, alreadyAbsent = false;
    try {
      data = await items.deleteItem(id);
    } catch (error) {
      if (isItemsHttpError(error)) {
        if (error.status === 403) throw new Error('请重启 Colophon 后重新确认删除。');
        if (error.status === 404 && error.data?.detail === 'item not found') {
          // Deleting an already absent item is idempotent from the UI's perspective.
          data = error.data;
          alreadyAbsent = true;
        } else if (error.status === 409 && typeof error.data?.detail === 'string') {
          throw new Error(error.data.detail);
        } else {
          throw new Error('删除失败，请重试。', {cause:error});
        }
      } else {
        throw new Error('删除失败，请重试。', {cause:error});
      }
    }
    if (!alreadyAbsent && data?.ok !== true) throw new Error('删除失败，请重试。');
    deletedItems.add(id);
    writes.discardPending(id);
    setPapers(papers.filter(paper => paper.id !== id));
    publish('papers');
    return data;
  }

  return Object.freeze({
    isOnline:() => online,
    getPapers:() => papers,
    getPaper:id => byId.get(id) || null,
    getTagTree:() => tree,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refreshPapers, refreshGroups, findGroup, findTag, addGroup, addTag, moveTag, removeTag, setTagDefinition,
    applyPaperTags, applyPaperMetadata, schedulePatch, deletePaper,
    enqueue:writes.enqueue, savePendingPatch:writes.save, flushPendingWrites:writes.flushPendingWrites,
  });
}
