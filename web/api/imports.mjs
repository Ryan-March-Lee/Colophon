import {ApiError, apiClient} from './client.mjs';

const IMPORT_HEADERS = {'X-Colophon-Import':'1'};
const itemPath = id => '/api/items/' + encodeURIComponent(id);

function transferFailure(error) {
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
 * Create the PDF import, share transfer and PDF upload API.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createImportsApi({request = apiClient.request} = {}) {
  async function importPaths(payload) {
    try {
      return await request('/api/import/paths', {
        method:'POST', headers:IMPORT_HEADERS, body:payload,
      });
    } catch (error) {
      transferFailure(error);
    }
  }

  async function importShare(payload) {
    try {
      return await request('/api/share/import', {
        method:'POST', headers:IMPORT_HEADERS, body:payload,
      });
    } catch (error) {
      transferFailure(error);
    }
  }

  async function exportShare(payload) {
    try {
      return await request('/api/share/export', {
        method:'POST', headers:IMPORT_HEADERS, body:payload, responseType:'blob',
      });
    } catch (error) {
      transferFailure(error);
    }
  }

  async function attachPdf(itemId, form) {
    try {
      return await request(itemPath(itemId) + '/file', {
        method:'POST', body:form, bodyType:'form-data',
      });
    } catch (error) {
      transferFailure(error);
    }
  }

  return Object.freeze({importPaths, importShare, exportShare, attachPdf});
}

export const importsApi = createImportsApi();
