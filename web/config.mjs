/**
 * Frontend resource addressing. Keep the defaults same-origin for desktop and
 * `run.py --browser`. An absolute API origin is an explicit deployment choice;
 * never derive it from query parameters or other untrusted page input.
 *
 * @typedef {{staticBaseUrl:string, apiBaseUrl:string}} FrontendConfig
 * @typedef {{apiBaseUrl?:string, staticBaseUrl?:string}} FrontendConfigOverrides
 */

/** The mount is shared by FastAPI, the development server and proxy examples. */
export const STATIC_BASE_URL = '/static';

/** @type {Readonly<FrontendConfig>} */
export const DEFAULT_FRONTEND_CONFIG = Object.freeze({
  staticBaseUrl:STATIC_BASE_URL,
  apiBaseUrl:'',
});

/**
 * @param {string} name
 * @param {unknown} value
 * @param {boolean} allowEmpty
 * @returns {string}
 */
function validateBaseUrl(name, value, allowEmpty) {
  if (typeof value !== 'string') throw new TypeError(name + ' must be a string');
  const base = value.replace(/\/+$/, '');
  if (allowEmpty && base === '') return '';
  if (!base.startsWith('/') || base.startsWith('//')) {
    let parsed;
    try {
      parsed = new URL(base);
    } catch {
      throw new TypeError(name + ' must be a root-relative path or an absolute HTTP(S) URL');
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.search || parsed.hash || parsed.username || parsed.password) {
      throw new TypeError(name + ' must be a root-relative path or an absolute HTTP(S) URL without credentials, query or hash');
    }
  }
  if (/[?#\\]/.test(base)) throw new TypeError(name + ' must not contain a query, hash or backslash');
  return base;
}

/**
 * Resolve controlled configuration overrides. The exported defaults are the
 * runtime configuration; tests and future build tooling may inject overrides.
 *
 * The static mount is intentionally fixed: index.html, the Python service and
 * the development/proxy servers share it. A different prefix requires a
 * coordinated server change, not a frontend-only override.
 *
 * @param {FrontendConfigOverrides} [overrides]
 * @returns {Readonly<FrontendConfig>}
 */
export function resolveFrontendConfig(overrides = {}) {
  if (Object.hasOwn(overrides, 'staticBaseUrl') && overrides.staticBaseUrl !== STATIC_BASE_URL) {
    throw new TypeError('staticBaseUrl is fixed at /static; change the server mount as well');
  }
  return Object.freeze({
    staticBaseUrl:STATIC_BASE_URL,
    apiBaseUrl:validateBaseUrl('apiBaseUrl', Object.hasOwn(overrides, 'apiBaseUrl') ? overrides.apiBaseUrl : DEFAULT_FRONTEND_CONFIG.apiBaseUrl, true),
  });
}

/** @type {Readonly<FrontendConfig>} */
export const frontendConfig = resolveFrontendConfig();

/**
 * @param {string} path Path beginning with `/api/`.
 * @param {string} [baseUrl]
 * @returns {string}
 */
export function apiUrl(path, baseUrl = frontendConfig.apiBaseUrl) {
  return baseUrl + path;
}

/**
 * @param {string} path Path relative to the static resource directory.
 * @param {string} [baseUrl]
 * @returns {string}
 */
export function staticUrl(path, baseUrl = frontendConfig.staticBaseUrl) {
  return baseUrl + '/' + path.replace(/^\/+/, '');
}
