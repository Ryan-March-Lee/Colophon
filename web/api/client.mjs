import {apiUrl, frontendConfig} from '../config.mjs';

/** @typedef {import('./generated/schema.d.ts').ApiRequestPath} ApiRequestPath */
/** @typedef {import('./generated/schema.d.ts').ApiRouteTemplate} ApiRouteTemplate */
/**
 * @template {ApiRouteTemplate} T
 * @typedef {import('./generated/schema.d.ts').ApiBuiltPath<T>} BuiltApiPath
 */
/**
 * @template {string} P
 * @template {import('./generated/schema.d.ts').ApiMethod} M
 * @template {'json' | 'blob'} R
 * @typedef {import('./generated/schema.d.ts').ApiClientRequestOptions<P, M, R>} TypedApiRequestOptions
 */
/**
 * @template {string} P
 * @template {import('./generated/schema.d.ts').ApiMethod} M
 * @typedef {import('./generated/schema.d.ts').ApiResponseFor<P, M>} TypedApiResponse
 */

/** @typedef {'http' | 'network' | 'timeout' | 'aborted' | 'invalid-response'} ApiErrorKind */

/**
 * Validate a route template against OpenAPI before substituting encoded segments.
 * Keeping interpolation behind this function prevents arbitrary dynamic paths
 * (including nonexistent suffixes) from being accepted as API routes.
 *
 * @template {ApiRouteTemplate} T
 * @param {T} path
 * @param {Record<string, string>} [parameters={}] Raw values encoded here as one path segment.
 * @param {string | URLSearchParams} [query]
 * @returns {BuiltApiPath<T>}
 */
export function buildApiPath(path, parameters = {}, query) {
  /** @type {string} */
  let result = path;
  for (const [name, value] of Object.entries(parameters)) {
    const placeholder = '{' + name + '}';
    if (!result.includes(placeholder)) throw new Error('Unknown API route parameter: ' + name);
    result = result.replaceAll(placeholder, encodeURIComponent(value));
  }
  if (result.includes('{') || result.includes('}')) throw new Error('Missing API route parameter');
  if (query !== undefined) result += '?' + query;
  return /** @type {BuiltApiPath<T>} */ (result);
}

export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {object} [options]
   * @param {ApiErrorKind} [options.kind]
   * @param {number | null} [options.status]
   * @param {{detail?: unknown}} [options.data]
   * @param {unknown} [options.cause]
   */
  constructor(message, {kind, status = null, data, cause} = {}) {
    super(message, {cause});
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.data = data;
  }
}

/**
 * Create an HTTP client for JSON APIs, with opt-in FormData uploads and blob
 * downloads. Paths are checked against the generated OpenAPI routes. Timeouts
 * stop waiting only; they cannot cancel an operation already running on the
 * server. Requests are never retried automatically.
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs]
 * @param {string} [options.apiBaseUrl]
 */
export function createApiClient({fetchImpl = globalThis.fetch, timeoutMs = 30_000, apiBaseUrl = frontendConfig.apiBaseUrl} = {}) {
  /**
   * @template {ApiRequestPath} P
   * @template {import('./generated/schema.d.ts').ApiMethod} [M='GET']
   * @template {'json' | 'blob'} [R='json']
   * @param {P} path
   * @param {TypedApiRequestOptions<P, M, R>} [requestOptions]
   * @returns {Promise<R extends 'blob' ? Blob : TypedApiResponse<P, M>>}
   */
  async function request(path, requestOptions) {
    const {
      method = 'GET', body, bodyType, responseType, headers = {}, signal,
      timeoutMs: requestTimeoutMs = timeoutMs, ...options
    } = /** @type {*} */ (requestOptions || {});
    const isFormData = bodyType === 'form-data';
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    let timedOut = false;
    const timer = requestTimeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, requestTimeoutMs) : null;

    if (signal?.aborted) controller.abort(signal.reason);
    else signal?.addEventListener('abort', onAbort, {once:true});

    const requestHeaders = new Headers(headers);
    requestHeaders.set('Accept', 'application/json');
    if (body !== undefined && !isFormData) requestHeaders.set('Content-Type', 'application/json');

    try {
      const response = await fetchImpl(apiUrl(path, apiBaseUrl), {
        ...options,
        method,
        headers:requestHeaders,
        body:body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
        signal:controller.signal,
        credentials:'omit',
      });

      if (!response.ok) {
        let data;
        try {
          data = await response.json();
        } catch {
          // Keep the HTTP status useful even when the error body is not JSON.
        }
        throw new ApiError(`HTTP ${response.status}`, {
          kind:'http', status:response.status, data,
        });
      }
      // Operation-level JSDoc selects the expected response shape.
      if (response.status === 204) return /** @type {*} */ (null);
      if (responseType === 'blob') return /** @type {*} */ (await response.blob());

      try {
        return await response.json();
      } catch (cause) {
        throw new ApiError('响应不是有效的 JSON', {
          kind:'invalid-response', status:response.status, cause,
        });
      }
    } catch (cause) {
      if (cause instanceof ApiError) throw cause;
      if (timedOut) {
        throw new ApiError('请求超时；服务端操作可能仍在继续', {kind:'timeout', cause});
      }
      if (signal?.aborted) {
        throw new ApiError('请求已取消', {kind:'aborted', cause});
      }
      throw new ApiError('网络请求失败', {kind:'network', cause});
    } finally {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return {request};
}

export const apiClient = createApiClient();
