import {apiUrl, frontendConfig} from '../config.mjs';
import {ApiError, apiClient, buildApiPath} from './client.mjs';
/** @typedef {import('./generated/schema.d.ts').FSListOut} FSListOut */

/** @param {unknown} error @returns {never} */
function listFailure(error) {
  if (!(error instanceof ApiError)) throw error;
  if (error.kind === 'http') {
    throw new Error(typeof error.data?.detail === 'string'
      ? error.data.detail
      : '请求失败（HTTP ' + error.status + '）', {cause:error});
  }
  if (error.kind === 'invalid-response') {
    throw new Error('请求失败（HTTP ' + error.status + '）', {cause:error});
  }
  throw error;
}

/**
 * Create the local file-browser API. This only exposes the existing controlled
 * directory listing endpoint; it does not accept remote URLs or arbitrary roots.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 * @param {string} [options.apiBaseUrl]
 */
export function createFilesApi({request = apiClient.request, apiBaseUrl = frontendConfig.apiBaseUrl} = {}) {
  // Resource locator for PDF.js, which streams the response itself instead of
  // using the JSON client. Keep the URL construction at the API boundary.
  /** @param {string} itemId @returns {string} */
  function itemFileUrl(itemId) {
    return apiUrl(buildApiPath('/api/items/{item_id}/file', {item_id:itemId}), apiBaseUrl);
  }

  /**
   * @param {'pdf' | 'share'} kind
   * @param {string} [path]
   * @returns {Promise<FSListOut>}
   */
  async function list(kind, path) {
    const query = 'kind=' + encodeURIComponent(kind) + (path ? '&path=' + encodeURIComponent(path) : '');
    const pathname = buildApiPath('/api/fs/list', {}, query);
    try {
      const result = await request(pathname, {
        headers:{'X-Colophon-Import':'1'},
      });
      return result;
    } catch (error) {
      listFailure(error);
    }
  }

  return Object.freeze({list, itemFileUrl});
}

export const filesApi = createFilesApi();
