import {ApiError, apiClient, buildApiPath} from './client.mjs';
/** @typedef {import('./generated/schema.d.ts').AttachedResultOut} AttachedResultOut */
/** @typedef {import('./generated/schema.d.ts').AttachPdfExistsOut} AttachPdfExistsOut */
/** @typedef {import('./generated/schema.d.ts').DuplicateResultOut} DuplicateResultOut */
/** @typedef {import('./generated/schema.d.ts').ImportPathsIn} ImportPathsIn */
/** @typedef {import('./generated/schema.d.ts').ImportResultsOut} ImportResultsOut */
/** @typedef {import('./generated/schema.d.ts').ShareExportIn} ShareExportIn */
/** @typedef {import('./generated/schema.d.ts').ShareImportIn} ShareImportIn */
/** @typedef {import('./generated/schema.d.ts').ShareImportOut} ShareImportOut */

const IMPORT_HEADERS = {'X-Colophon-Import':'1'};

/** @param {unknown} error @returns {never} */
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
  /**
   * @param {ImportPathsIn} payload
   * @returns {Promise<ImportResultsOut>}
   */
  async function importPaths(payload) {
    try {
      const result = await request('/api/import/paths', {
        method:'POST', headers:IMPORT_HEADERS, body:payload,
      });
      return result;
    } catch (error) {
      transferFailure(error);
    }
  }

  /**
   * @param {ShareImportIn} payload
   * @returns {Promise<ShareImportOut>}
   */
  async function importShare(payload) {
    try {
      const result = await request('/api/share/import', {
        method:'POST', headers:IMPORT_HEADERS, body:payload,
      });
      return result;
    } catch (error) {
      transferFailure(error);
    }
  }

  /**
   * @param {ShareExportIn} payload
   * @returns {Promise<Blob>}
   */
  async function exportShare(payload) {
    try {
      return await request('/api/share/export', {
        method:'POST', headers:IMPORT_HEADERS, body:payload, responseType:'blob',
      });
    } catch (error) {
      transferFailure(error);
    }
  }

  /**
   * @param {string} itemId
   * @param {FormData} form
   * @returns {Promise<AttachedResultOut | AttachPdfExistsOut | DuplicateResultOut>}
   */
  async function attachPdf(itemId, form) {
    try {
      return await request(buildApiPath('/api/items/{item_id}/file', {item_id:itemId}), {
        method:'POST', body:form, bodyType:'form-data',
      });
    } catch (error) {
      transferFailure(error);
    }
  }

  return Object.freeze({importPaths, importShare, exportShare, attachPdf});
}

export const importsApi = createImportsApi();
