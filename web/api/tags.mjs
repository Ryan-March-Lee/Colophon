import {ApiError, apiClient, buildApiPath} from './client.mjs';
/** @typedef {import('./generated/schema.d.ts').GroupDeleteOut} GroupDeleteOut */
/** @typedef {import('./generated/schema.d.ts').GroupOut} GroupOut */
/** @typedef {import('./generated/schema.d.ts').ItemOut} ItemOut */
/** @typedef {import('./generated/schema.d.ts').TagDefinitionOut} TagDefinitionOut */
/** @typedef {import('./generated/schema.d.ts').TagDeleteOut} TagDeleteOut */
/** @typedef {import('./generated/schema.d.ts').TagEditIn} TagEditIn */
/** @typedef {import('./generated/schema.d.ts').TagRenameOut} TagRenameOut */
/** @typedef {import('./generated/schema.d.ts').TagTreeOut} TagTreeOut */

/** @param {unknown} error @returns {error is ApiError} */
const isHttpError = error => error instanceof ApiError && error.kind === 'http';

// Preserve the existing user-facing failure for HTTP errors; transport errors
// still propagate as ApiError so the shared client remains the single boundary.
/** @param {string} message @param {unknown} error @returns {never} */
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
  /** @returns {Promise<TagTreeOut>} */
  async function getTagTree() {
    const tree = await request('/api/tags', {cache:'no-store'});
    return tree;
  }

  /**
   * @param {string} name
   * @param {string} [color]
   * @returns {Promise<GroupOut>}
   */
  async function createGroup(name, color = '') {
    try {
      const group = await request('/api/groups', {method:'POST', body:{name, color}});
      return group;
    } catch (error) {
      httpFailure('分组创建失败，请重试', error);
    }
  }

  /**
   * @param {string} paperId
   * @param {string} name
   * @param {string | null} groupId
   * @param {boolean} remove
   * @returns {Promise<{paper?: ItemOut, conflict?: unknown}>}
   */
  async function writePaperTag(paperId, name, groupId, remove) {
    const path = buildApiPath('/api/items/{item_id}/tags', {item_id:paperId});
    try {
      const paper = remove
        ? await request(buildApiPath('/api/items/{item_id}/tags', {item_id:paperId}, new URLSearchParams({facet:'topic', name})), {method:'DELETE'})
        : await request(path, {method:'POST', body:{
          facet:'topic', name, group_id:groupId ?? null, require_group_match:true,
        }});
      return {paper};
    } catch (error) {
      if (isHttpError(error) && error.status === 409) return {conflict:error.data?.detail};
      httpFailure('标签保存失败，请重试', error);
    }
  }

  /**
   * @param {string} paperId
   * @param {string} name
   * @param {string | null} groupId
   */
  function addPaperTag(paperId, name, groupId) {
    return writePaperTag(paperId, name, groupId, false);
  }

  /**
   * @param {string} paperId
   * @param {string} name
   */
  function removePaperTag(paperId, name) {
    return writePaperTag(paperId, name, null, true);
  }

  /**
   * @param {string} id
   * @param {TagEditIn['definition']} definition
   * @returns {Promise<TagDefinitionOut>}
   */
  async function setDefinition(id, definition) {
    try {
      const result = await request(buildApiPath('/api/tags/{tag_id}/definition', {tag_id:id}), {method:'PATCH', body:{definition}});
      return result;
    } catch (error) {
      httpFailure('保存失败，请重试', error);
    }
  }

  /**
   * @param {string} id
   * @param {string | null} source
   * @param {string | null} target
   * @returns {Promise<{moved: boolean}>}
   */
  async function assignTag(id, source, target) {
    try {
      await request('/api/groups/assign', {method:'POST', body:{
        tag_id:id, group_id:target ?? null, expected_group_id:source ?? null,
      }});
      return {moved:true};
    } catch (error) {
      if (isHttpError(error) && [400, 404, 409].includes(error.status ?? 0)) return {moved:false};
      httpFailure('assign', error);
    }
  }

  /**
   * @param {string} id
   * @param {string} name
   * @param {string} [token]
   * @returns {Promise<{status: number, result?: TagRenameOut}>}
   */
  async function renameTag(id, name, token) {
    try {
      const result = token
        ? await request(buildApiPath('/api/tags/{tag_id}/rename', {tag_id:id}), {
          method:'PATCH', body:{name, token},
        })
        : await request(buildApiPath('/api/tags/{tag_id}/rename/preview', {tag_id:id}), {
          method:'POST', body:{name},
        });
      return {status:200, result};
    } catch (error) {
      if (!isHttpError(error)) throw error;
      const {status, data} = error;
      if (status === 404 && data?.detail === 'tag not found') return {status};
      if (status === 409) return {status, result:/** @type {TagRenameOut} */ (data?.detail)};
      throw new Error('rename tag', {cause:error});
    }
  }

  /**
   * @param {string} id
   * @param {number} count
   * @returns {Promise<{deleted?: boolean, affectedItems?: number, missingEndpoint?: boolean}>}
   */
  async function deleteTag(id, count) {
    try {
      const path = buildApiPath('/api/tags/{tag_id}', {tag_id:id}, new URLSearchParams({expected_count:String(count)}));
      const data = await request(path, {method:'DELETE'});
      if (data?.ok !== true) throw new Error('delete tag');
      return {deleted:true};
    } catch (error) {
      if (!isHttpError(error)) throw error;
      const {status, data} = error;
      const detail = data?.detail;
      const affectedItems = detail && typeof detail === 'object' && 'affectedItems' in detail
        ? detail.affectedItems
        : undefined;
      if (status === 409 && Number.isInteger(affectedItems)) {
        return {affectedItems:/** @type {number} */ (affectedItems)};
      }
      if (status === 404 && detail === 'Not Found') return {missingEndpoint:true};
      if (status === 404 && detail === 'tag not found') return {deleted:false};
      throw new Error('delete tag', {cause:error});
    }
  }

  /**
   * @param {string} id
   * @returns {Promise<GroupDeleteOut>}
   */
  async function deleteGroup(id) {
    try {
      const result = await request(buildApiPath('/api/groups/{group_id}', {group_id:id}), {method:'DELETE'});
      return result;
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
