/**
 * Create the lightweight startup health API. This deliberately does not use the
 * JSON client: startup only needs the response identity/startup fields and keeps
 * its existing best-effort failure behavior (no timeout or error translation).
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 */
export function createHealthApi({fetchImpl = globalThis.fetch} = {}) {
  async function getHealth() {
    return fetchImpl('/api/health');
  }

  return Object.freeze({getHealth});
}

export const healthApi = createHealthApi();
