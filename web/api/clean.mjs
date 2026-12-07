import {apiClient} from './client.mjs';

/**
 * Create the metadata cleanup scan and apply API.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createCleanApi({request = apiClient.request} = {}) {
  async function scan() {
    return request('/api/clean/scan', {cache:'no-store'});
  }

  async function apply(operations) {
    return request('/api/clean/apply', {method:'POST', body:operations});
  }

  return Object.freeze({scan, apply});
}

export const cleanApi = createCleanApi();
