const DEFAULT_TIMEOUT_MS = 30_000;

export class ApiError extends Error {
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
 * downloads. Paths are used as supplied (normally /api/...). Timeouts stop
 * waiting only; they cannot cancel an operation already running on the server.
 * Requests are never retried automatically. A request can override the default
 * timeout with timeoutMs; 0 disables the client-side wait timeout.
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs]
 */
export function createApiClient({fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS} = {}) {
  async function request(path, {
    method = 'GET', body, bodyType, responseType, headers = {}, signal,
    timeoutMs: requestTimeoutMs = timeoutMs, ...options
  } = {}) {
    const isFormData = bodyType === 'form-data';
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal.reason);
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
      const response = await fetchImpl(path, {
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
      if (response.status === 204) return null;
      if (responseType === 'blob') return await response.blob();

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
