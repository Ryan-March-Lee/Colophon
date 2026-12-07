import {tagsApi} from '../api/tags.mjs';
import {UNFILED} from '../retrieval.mjs';

// SQLite NOCASE folds ASCII letters only.
const foldName = value => value.replace(/[A-Z]/g, letter => letter.toLowerCase());

export function createTagLibrary({tags = tagsApi, library}) {
  async function createGroup(name, color = '') {
    if (!library.isOnline()) throw new Error('未连接本地服务，请重试');
    name = name.trim();
    return library.enqueue(() => saveGroup(name, color));
  }

  // Returns the server's {id, name} record, including when SQLite reuses a group.
  async function saveGroup(name, color) {
    const duplicate = library.getTagTree().groups.find(group => foldName(group.name) === foldName(name));
    if (duplicate) throw Object.assign(new Error('「' + duplicate.name + '」已存在。'), {groupId:duplicate.id});

    const group = await tags.createGroup(name, color);
    if (!await library.refreshGroups()) library.addGroup({...group, color:color || ''});
    return group;
  }

  async function writePaperTag(paperId, name, {groupId, remove = false}) {
    if (!library.isOnline()) throw new Error('未连接本地服务，请重试');

    return library.enqueue(async () => {
      const result = remove
        ? await tags.removePaperTag(paperId, name)
        : await tags.addPaperTag(paperId, name, groupId === UNFILED ? null : groupId);

      if (result.conflict) {
        const detail = result.conflict;
        await library.refreshGroups();
        throw Object.assign(new Error('标签「' + detail.tag_name + '」已在「' + detail.group_name + '」中'), {
          groupId:detail.group_id || UNFILED,
        });
      }

      const saved = library.applyPaperTags(paperId, result.paper);
      const refreshed = await library.refreshGroups();
      if (!refreshed && !remove) {
        const index = saved.tags.topic.indexOf(name);
        const id = saved.topicIds[index];
        if (id) library.addTag(groupId, {id, name, count:1});
      }
    });
  }

  function toggleStar(paperId) {
    const paper = library.getPaper(paperId);
    if (!paper) return;
    library.schedulePatch(paperId, {starred:!paper.starred});
  }

  function setDefinition(id, definition) {
    return library.enqueue(async () => {
      const saved = await tags.setDefinition(id, definition);
      library.setTagDefinition(id, saved.definition);
      await library.refreshGroups();
    });
  }

  function assignTag(id, source, target) {
    return library.enqueue(async () => {
      const result = await tags.assignTag(id, source === UNFILED ? null : source, target === UNFILED ? null : target);
      if (!result.moved) {
        await library.refreshGroups();
        return false;
      }
      library.moveTag(id, target);
      await library.refreshGroups();
      return true;
    });
  }

  function renameTag(id, name, token) {
    return library.enqueue(() => tags.renameTag(id, name, token));
  }

  function deleteTag(id, count) {
    return library.enqueue(async () => {
      const result = await tags.deleteTag(id, count);
      if (result.affectedItems === undefined && !result.missingEndpoint) library.removeTag(id);
      return result;
    });
  }

  function deleteGroup(id) {
    return library.enqueue(async () => {
      const data = await tags.deleteGroup(id);
      await library.refreshGroups();
      return data;
    });
  }

  return Object.freeze({createGroup, toggleStar, writePaperTag, setDefinition, assignTag, renameTag, deleteTag, deleteGroup});
}
