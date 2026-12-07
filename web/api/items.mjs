import {ApiError, apiClient} from './client.mjs';

// Business code handles HTTP failures semantically, but must not depend on the
// transport client's error class directly.
export const isItemsHttpError = error => error instanceof ApiError && error.kind === 'http';

const itemPath = id => '/api/items/' + encodeURIComponent(id);

/**
 * Create the literature API used by the library store and write queue.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createItemsApi({request = apiClient.request} = {}) {
  async function listItems() {
    const data = await request('/api/items', {cache:'no-store'});
    if (!Array.isArray(data?.items)) throw new Error('bad payload');
    return data.items;
  }

  async function patchItem(id, patch) {
    return request(itemPath(id), {method:'PATCH', body:patch});
  }

  async function deleteItem(id) {
    return request(itemPath(id), {
      method:'DELETE',
      headers:{'X-Colophon-Delete':'permanent'},
    });
  }

  return Object.freeze({listItems, patchItem, deleteItem});
}

export const itemsApi = createItemsApi();
