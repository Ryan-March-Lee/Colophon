import {ApiError, apiClient, buildApiPath} from './client.mjs';
/** @typedef {import('./generated/schema.d.ts').FieldsIn} FieldsIn */
/** @typedef {import('./generated/schema.d.ts').FetchMetadataOut} FetchMetadataOut */
/** @typedef {import('./generated/schema.d.ts').FetchQueueIn} FetchQueueIn */
/** @typedef {import('./generated/schema.d.ts').ItemOut} ItemOut */
/** @typedef {import('./generated/schema.d.ts').MetadataRefreshIn} MetadataRefreshIn */
/** @typedef {import('./generated/schema.d.ts').MetadataRefreshOut} MetadataRefreshOut */
/** @typedef {import('./generated/schema.d.ts').MetadataRefreshPreviewOut} MetadataRefreshPreviewOut */
/** @typedef {import('./generated/schema.d.ts').MetadataQueueFetchOut} MetadataQueueFetchOut */

/** @param {unknown} error @returns {error is ApiError} */
const isHttpError = error => error instanceof ApiError && error.kind === 'http';

/**
 * Create the metadata API used by the editor, refresh preview and review queue.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createMetadataApi({request = apiClient.request} = {}) {
  /**
   * @param {string} itemId
   * @returns {Promise<FetchMetadataOut>}
   */
  async function fetchMetadata(itemId) {
    const result = await request(buildApiPath('/api/items/{item_id}/metadata', {item_id:itemId}), {method:'POST'});
    return result;
  }

  /**
   * @param {string} itemId
   * @returns {Promise<MetadataRefreshPreviewOut>}
   */
  async function previewMetadataRefresh(itemId) {
    const result = await request(buildApiPath('/api/items/{item_id}/metadata/refresh/preview', {item_id:itemId}), {method:'POST'});
    return result;
  }

  /**
   * @param {string} itemId
   * @param {MetadataRefreshIn['candidate']} candidate
   * @param {string} token
   * @returns {Promise<MetadataRefreshOut | {conflict: unknown} | {missing: true}>}
   */
  async function applyMetadataRefresh(itemId, candidate, token) {
    try {
      const result = await request(buildApiPath('/api/items/{item_id}/metadata/refresh', {item_id:itemId}), {
        method:'PATCH', body:{candidate, token},
      });
      return result;
    } catch (error) {
      if (!isHttpError(error)) throw error;
      if (error.status === 409) return {conflict:error.data?.detail};
      if (error.status === 404) return {missing:true};
      throw new Error('apply metadata', {cause:error});
    }
  }

  /**
   * @param {string} itemId
   * @param {FieldsIn} payload
   * @returns {Promise<ItemOut>}
   */
  async function saveFields(itemId, payload) {
    try {
      const item = await request(buildApiPath('/api/items/{item_id}/fields', {item_id:itemId}), {method:'PATCH', body:payload});
      return item;
    } catch (error) {
      if (!isHttpError(error)) throw error;
      if (error.status === 409) {
        const detail = error.data?.detail;
        throw new Error(detail ? String(detail) : '文献标识已经在另一条上', {cause:error});
      }
      throw new Error('保存失败，请重试', {cause:error});
    }
  }

  /**
   * @param {string} itemId
   * @param {number} [limit=1]
   * @returns {Promise<MetadataQueueFetchOut>}
   */
  async function fetchQueueMetadata(itemId, limit = 1) {
    /** @type {FetchQueueIn} */
    const payload = {itemId, limit};
    const result = await request('/api/import/queue/fetch', {
      method:'POST', body:payload,
    });
    return result;
  }

  return Object.freeze({
    fetchMetadata, previewMetadataRefresh, applyMetadataRefresh,
    saveFields, fetchQueueMetadata,
  });
}

export const metadataApi = createMetadataApi();
