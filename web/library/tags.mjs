import {UNFILED} from '../retrieval.mjs';

// SQLite NOCASE folds ASCII letters only.
const foldName = value => value.replace(/[A-Z]/g, letter => letter.toLowerCase());

export function createTagLibrary({request, library}) {
  async function createGroup(name, color = '') {
    if (!library.isOnline()) throw new Error('未连接本地服务，请重试');
    name = name.trim();
    return library.enqueue(() => saveGroup(name, color));
  }

  // Returns the server's {id, name} record, including when SQLite reuses a group.
  async function saveGroup(name, color) {
    const duplicate = library.getTagTree().groups.find(group => foldName(group.name) === foldName(name));
    if (duplicate) throw Object.assign(new Error('「' + duplicate.name + '」已存在。'), {groupId:duplicate.id});

    const response = await request('/api/groups', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name, color}),
    });
    if (!response.ok) throw new Error('分组创建失败，请重试');
    const group = await response.json();
    if (!await library.refreshGroups()) library.addGroup({...group, color:color || ''});
    return group;
  }

  async function writePaperTag(paperId, name, {groupId, remove = false}) {
    if (!library.isOnline()) throw new Error('未连接本地服务，请重试');

    return library.enqueue(async () => {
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
        await library.refreshGroups();
        throw Object.assign(new Error('标签「' + detail.tag_name + '」已在「' + detail.group_name + '」中'), {
          groupId:detail.group_id || UNFILED,
        });
      }
      if (!response.ok) throw new Error('标签保存失败，请重试');

      const saved = library.applyPaperTags(paperId, await response.json());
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

  function tagRequest(id, suffix, method, payload) {
    return request('/api/tags/' + encodeURIComponent(id) + suffix, {
      method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
    });
  }

  function setDefinition(id, definition) {
    return library.enqueue(async () => {
      const response = await tagRequest(id, '/definition', 'PATCH', {definition});
      if (!response.ok) throw new Error('保存失败，请重试');
      const saved = await response.json();
      library.setTagDefinition(id, saved.definition);
      await library.refreshGroups();
    });
  }

  function assignTag(id, source, target) {
    return library.enqueue(async () => {
      const response = await request('/api/groups/assign', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({
          tag_id:id, group_id:target === UNFILED ? null : target,
          expected_group_id:source === UNFILED ? null : source,
        }),
      });
      if ([400, 404, 409].includes(response.status)) {
        await library.refreshGroups();
        return false;
      }
      if (!response.ok) throw new Error('assign');
      library.moveTag(id, target);
      await library.refreshGroups();
      return true;
    });
  }

  function renameTag(id, name, token) {
    return library.enqueue(async () => {
      const response = await tagRequest(id, token ? '/rename' : '/rename/preview', token ? 'PATCH' : 'POST', {name, token});
      const data = await response.json();
      const {status} = response;
      if (status === 404 && data.detail === 'tag not found') return {status};
      if (!response.ok && status !== 409) throw new Error('rename tag');
      return {status, result:status === 409 ? data.detail : data};
    });
  }

  function deleteTag(id, count) {
    return library.enqueue(async () => {
      const response = await tagRequest(id, '?' + new URLSearchParams({expected_count:count}), 'DELETE');
      const data = await response.json().catch(() => null);
      if (response.status === 409 && Number.isInteger(data?.detail?.affectedItems)) return {affectedItems:data.detail.affectedItems};
      if (response.status === 404 && data?.detail === 'Not Found') return {missingEndpoint:true};
      const deleted = response.ok && data?.ok === true;
      if (!deleted && !(response.status === 404 && data?.detail === 'tag not found')) throw new Error('delete tag');
      library.removeTag(id);
      return {deleted};
    });
  }

  function deleteGroup(id) {
    return library.enqueue(async () => {
      const response = await request('/api/groups/' + encodeURIComponent(id), {method:'DELETE'});
      if (!response.ok) throw new Error('删除失败，请重试');
      const data = await response.json();
      await library.refreshGroups();
      return data;
    });
  }

  return Object.freeze({createGroup, toggleStar, writePaperTag, setDefinition, assignTag, renameTag, deleteTag, deleteGroup});
}
