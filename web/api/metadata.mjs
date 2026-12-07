import {ApiError, apiClient} from './client.mjs';

const itemPath = id => '/api/items/' + encodeURIComponent(id);
const isHttpError = error => error instanceof ApiError && error.kind === 'http';

/**
 * Create the metadata API used by the editor, refresh preview and review queue.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createMetadataApi({request = apiClient.request} = {}) {
  async function fetchMetadata(itemId) {
    return request(itemPath(itemId) + '/metadata', {method:'POST', body:{}});
  }

  async function previewMetadataRefresh(itemId) {
    return request(itemPath(itemId) + '/metadata/refresh/preview', {method:'POST'});
  }

  async function applyMetadataRefresh(itemId, candidate, token) {
    try {
      return await request(itemPath(itemId) + '/metadata/refresh', {
        method:'PATCH', body:{candidate, token},
      });
    } catch (error) {
      if (!isHttpError(error)) throw error;
      if (error.status === 409) return {conflict:error.data?.detail};
      if (error.status === 404) return {missing:true};
      throw new Error('apply metadata', {cause:error});
    }
  }

  async function saveFields(itemId, payload) {
    try {
      return await request(itemPath(itemId) + '/fields', {method:'PATCH', body:payload});
    } catch (error) {
      if (!isHttpError(error)) throw error;
      if (error.status === 409) {
        throw new Error(error.data?.detail || '文献标识已经在另一条上', {cause:error});
      }
      throw new Error('保存失败，请重试', {cause:error});
    }
  }

  async function fetchQueueMetadata(itemId, limit = 1) {
    return request('/api/import/queue/fetch', {
      method:'POST', body:{itemId, limit},
    });
  }

  return Object.freeze({
    fetchMetadata, previewMetadataRefresh, applyMetadataRefresh,
    saveFields, fetchQueueMetadata,
  });
}

export const metadataApi = createMetadataApi();
