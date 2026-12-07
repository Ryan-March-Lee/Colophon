import {ApiError, apiClient} from './client.mjs';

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
 */
export function createFilesApi({request = apiClient.request} = {}) {
  // Resource locator for PDF.js, which streams the response itself instead of
  // using the JSON client. Keep the URL construction at the API boundary.
  function itemFileUrl(itemId) {
    return '/api/items/' + encodeURIComponent(itemId) + '/file';
  }

  async function list(kind, path) {
    const pathname = '/api/fs/list?kind=' + encodeURIComponent(kind) +
      (path ? '&path=' + encodeURIComponent(path) : '');
    try {
      return await request(pathname, {
        headers:{'X-Colophon-Import':'1'},
      });
    } catch (error) {
      listFailure(error);
    }
  }

  return Object.freeze({list, itemFileUrl});
}

export const filesApi = createFilesApi();
