import {UNFILED} from '../retrieval.mjs';

// SQLite NOCASE folds ASCII letters only.
const foldName = value => value.replace(/[A-Z]/g, letter => letter.toLowerCase());

export function createTagLibrary({
  request, enqueue, isOnline, getTagTree, getPaper, refreshGroups,
  removeDeletedTags, findTagById, scheduleSave, onStarChanged,
}) {
  async function createGroup(name, color = '') {
    if (!isOnline()) throw new Error('未连接本地服务，请重试');
    name = name.trim();
    return enqueue(() => saveGroup(name, color));
  }

  // Returns the server's {id, name} record, including when SQLite reuses a group.
  async function saveGroup(name, color) {
    const duplicate = getTagTree().groups.find(group => foldName(group.name) === foldName(name));
    if (duplicate) throw Object.assign(new Error('「' + duplicate.name + '」已存在。'), {groupId:duplicate.id});

    const response = await request('/api/groups', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name, color}),
    });
    if (!response.ok) throw new Error('分组创建失败，请重试');
    const group = await response.json();
    const refreshed = await refreshGroups();
    if (!refreshed && !getTagTree().groups.some(entry => entry.id === group.id)) {
      getTagTree().groups.push({...group, color:color || '', tags:[], count:0});
    }
    return group;
  }

  async function writePaperTag(paperId, name, {groupId, remove = false}) {
    if (!isOnline()) throw new Error('未连接本地服务，请重试');

    return enqueue(async () => {
      const url = '/api/items/' + encodeURIComponent(paperId) + '/tags';
      const response = remove
        ? await request(url + '?' + new URLSearchParams({facet:'topic', name}), {method:'DELETE'})
        : await request(url, {
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({
            facet:'topic',
            name,
            group_id:groupId === UNFILED ? null : groupId,
            require_group_match:true,
          }),
        });

      if (response.status === 409) {
        const {detail} = await response.json();
        await refreshGroups();
        throw Object.assign(new Error('标签「' + detail.tag_name + '」已在「' + detail.group_name + '」中'), {
          groupId:detail.group_id || UNFILED,
        });
      }
      if (!response.ok) throw new Error('标签保存失败，请重试');

      const saved = await response.json();
      removeDeletedTags([saved]);
      const current = getPaper(paperId);
      if (current) {
        current.tags.topic = saved.tags.topic;
        current.topicIds = saved.topicIds;
        current.needsReview = saved.needsReview;
      }

      const refreshed = await refreshGroups();
      if (!refreshed && !remove) {
        const tree = getTagTree();
        const group = groupId === UNFILED
          ? {id:UNFILED, tags:tree.unfiled}
          : tree.groups.find(entry => entry.id === groupId);
        const index = saved.tags.topic.indexOf(name);
        const id = saved.topicIds[index];
        if (group && id && !findTagById(id)) {
          group.tags.push({id, name, count:1});
          if (groupId !== UNFILED) group.count = group.tags.length;
        }
      }
    });
  }

  function toggleStar(paperId) {
    const paper = getPaper(paperId);
    if (!paper) return;
    paper.starred = !paper.starred;
    onStarChanged();
    scheduleSave(paperId, {starred:paper.starred});
  }

  return Object.freeze({createGroup, toggleStar, writePaperTag});
}
