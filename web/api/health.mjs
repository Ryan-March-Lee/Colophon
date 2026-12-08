import {apiUrl, frontendConfig} from '../config.mjs';
import {API_REVISION} from './generated/revision.mjs';

/**
 * @typedef {{status:'ready', startupId:string} | {status:'offline'} | {status:'incompatible'}} StartupStatus
 */

/**
 * Validate the stable startup identity fields. Revision comparison is exact and
 * rejects booleans, floats and numeric strings even when they compare equal.
 *
 * @param {unknown} payload
 * @param {number} expectedRevision
 * @returns {string | null} The startup id when the payload is compatible.
 */
export function compatibleStartupId(payload, expectedRevision) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const health = /** @type {Record<string, unknown>} */ (payload);
  if (health.ok !== true || health.app !== 'Colophon') return null;
  if (typeof health.apiRevision !== 'number' || !Number.isInteger(health.apiRevision)) return null;
  if (health.apiRevision !== expectedRevision) return null;
  return typeof health.startupId === 'string' && health.startupId ? health.startupId : null;
}

/**
 * Create the lightweight startup health API. This deliberately does not use the
 * JSON client: startup only needs the response identity/startup fields and keeps
 * its existing best-effort failure behavior (no timeout or error translation).
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.expectedRevision]
 * @param {string} [options.apiBaseUrl]
 */
export function createHealthApi({fetchImpl = globalThis.fetch, expectedRevision = API_REVISION, apiBaseUrl = frontendConfig.apiBaseUrl} = {}) {
  /** @returns {Promise<Response>} Raw response so callers can inspect transport failures. */
  async function getHealth() {
    return fetchImpl(apiUrl('/api/health', apiBaseUrl));
  }

  /**
   * Classify startup without allowing an incompatible page to call business APIs.
   * Network/HTTP failures remain retryable offline states; an invalid health
   * payload is a version mismatch and must not silently start the application.
   *
   * @returns {Promise<StartupStatus>}
   */
  async function getStartup() {
    let response;
    try {
      response = await getHealth();
    } catch (error) {
      return {status:'offline'};
    }
    if (!response.ok) return {status:'offline'};

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      return {status:'incompatible'};
    }
    const startupId = compatibleStartupId(payload, expectedRevision);
    return startupId ? {status:'ready', startupId} : {status:'incompatible'};
  }

  return Object.freeze({getHealth, getStartup});
}

export const healthApi = createHealthApi();
