import {apiClient} from './client.mjs';
/** @typedef {import('./generated/schema.d.ts').CleanApplyIn} CleanApplyIn */
/** @typedef {import('./generated/schema.d.ts').CleanApplyOut} CleanApplyOut */
/** @typedef {import('./generated/schema.d.ts').CleanScanOut} CleanScanOut */

/**
 * Create the metadata cleanup scan and apply API.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createCleanApi({request = apiClient.request} = {}) {
  /** @returns {Promise<CleanScanOut>} */
  async function scan() {
    const result = await request('/api/clean/scan', {cache:'no-store'});
    return result;
  }

  /**
   * @param {CleanApplyIn} operations
   * @returns {Promise<CleanApplyOut>}
   */
  async function apply(operations) {
    const result = await request('/api/clean/apply', {method:'POST', body:operations});
    return result;
  }

  return Object.freeze({scan, apply});
}

export const cleanApi = createCleanApi();
