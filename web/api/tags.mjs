import {ApiError, apiClient} from './client.mjs';

const tagPath = id => '/api/tags/' + encodeURIComponent(id);
const paperTagPath = id => '/api/items/' + encodeURIComponent(id) + '/tags';
const isHttpError = error => error instanceof ApiError && error.kind === 'http';

// Preserve the existing user-facing failure for HTTP errors; transport errors
// still propagate as ApiError so the shared client remains the single boundary.
function httpFailure(message, error) {
  if (isHttpError(error)) throw new Error(message, {cause:error});
  throw error;
}

/**
 * Create the tag and group API used by the library.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createTagsApi({request = apiClient.request} = {}) {
  async function getTagTree() {
    return request('/api/tags', {cache:'no-store'});
  }

  async function createGroup(name, color = '') {
    try {
      return await request('/api/groups', {method:'POST', body:{name, color}});
    } catch (error) {
      httpFailure('分组创建失败，请重试', error);
    }
  }

  async function writePaperTag(paperId, name, groupId, remove) {
    const path = paperTagPath(paperId);
    try {
      const data = remove
        ? await request(path + '?' + new URLSearchParams({facet:'topic', name}), {method:'DELETE'})
        : await request(path, {method:'POST', body:{
          facet:'topic', name, group_id:groupId ?? null, require_group_match:true,
        }});
      return {paper:data};
    } catch (error) {
      if (isHttpError(error) && error.status === 409) return {conflict:error.data?.detail};
      httpFailure('标签保存失败，请重试', error);
    }
  }

  function addPaperTag(paperId, name, groupId) {
    return writePaperTag(paperId, name, groupId, false);
  }

  function removePaperTag(paperId, name) {
    return writePaperTag(paperId, name, null, true);
  }

  async function setDefinition(id, definition) {
    try {
      return await request(tagPath(id) + '/definition', {method:'PATCH', body:{definition}});
    } catch (error) {
      httpFailure('保存失败，请重试', error);
    }
  }

  async function assignTag(id, source, target) {
    try {
      await request('/api/groups/assign', {method:'POST', body:{
        tag_id:id, group_id:target ?? null, expected_group_id:source ?? null,
      }});
      return {moved:true};
    } catch (error) {
      if (isHttpError(error) && [400, 404, 409].includes(error.status)) return {moved:false};
      httpFailure('assign', error);
    }
  }

  async function renameTag(id, name, token) {
    try {
      const result = await request(tagPath(id) + (token ? '/rename' : '/rename/preview'), {
        method:token ? 'PATCH' : 'POST', body:{name, token},
      });
      return {status:200, result};
    } catch (error) {
      if (!isHttpError(error)) throw error;
      const {status, data} = error;
      if (status === 404 && data?.detail === 'tag not found') return {status};
      if (status === 409) return {status, result:data?.detail};
      throw new Error('rename tag', {cause:error});
    }
  }

  async function deleteTag(id, count) {
    try {
      const data = await request(tagPath(id) + '?' + new URLSearchParams({expected_count:count}), {method:'DELETE'});
      if (data?.ok !== true) throw new Error('delete tag');
      return {deleted:true};
    } catch (error) {
      if (!isHttpError(error)) throw error;
      const {status, data} = error;
      if (status === 409 && Number.isInteger(data?.detail?.affectedItems)) {
        return {affectedItems:data.detail.affectedItems};
      }
      if (status === 404 && data?.detail === 'Not Found') return {missingEndpoint:true};
      if (status === 404 && data?.detail === 'tag not found') return {deleted:false};
      throw new Error('delete tag', {cause:error});
    }
  }

  async function deleteGroup(id) {
    try {
      return await request('/api/groups/' + encodeURIComponent(id), {method:'DELETE'});
    } catch (error) {
      httpFailure('删除失败，请重试', error);
    }
  }

  return Object.freeze({
    getTagTree, createGroup, addPaperTag, removePaperTag, setDefinition,
    assignTag, renameTag, deleteTag, deleteGroup,
  });
}

export const tagsApi = createTagsApi();
