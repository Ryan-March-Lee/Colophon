import {ApiError, apiClient, buildApiPath} from './client.mjs';
/** @typedef {import('./generated/schema.d.ts').DeleteItemOut} DeleteItemOut */
/** @typedef {import('./generated/schema.d.ts').ItemListOut} ItemListOut */
/** @typedef {import('./generated/schema.d.ts').ItemOut} ItemOut */
/** @typedef {import('./generated/schema.d.ts').ItemPatchIn} ItemPatchIn */

// Business code handles HTTP failures semantically, but must not depend on the
// transport client's error class directly.
/** @param {unknown} error */
export const isItemsHttpError = error => error instanceof ApiError && error.kind === 'http';

/**
 * Create the literature API used by the library store and write queue.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createItemsApi({request = apiClient.request} = {}) {
  /** @returns {Promise<Array<ItemOut>>} */
  async function listItems() {
    const data = await request('/api/items', {cache:'no-store'});
    if (!Array.isArray(data?.items)) throw new Error('bad payload');
    return data.items;
  }

  /**
   * @param {string} id
   * @param {ItemPatchIn} patch
   * @returns {Promise<ItemOut>}
   */
  async function patchItem(id, patch) {
    const item = await request(buildApiPath('/api/items/{item_id}', {item_id:id}), {method:'PATCH', body:patch});
    return item;
  }

  /**
   * @param {string} id
   * @returns {Promise<DeleteItemOut>}
   */
  async function deleteItem(id) {
    const result = await request(buildApiPath('/api/items/{item_id}', {item_id:id}), {
      method:'DELETE',
      headers:{'X-Colophon-Delete':'permanent'},
    });
    return result;
  }

  return Object.freeze({listItems, patchItem, deleteItem});
}

export const itemsApi = createItemsApi();
