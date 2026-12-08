import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError, buildApiPath, createApiClient} from '../web/api/client.mjs';

const response = (body, status = 200) => new Response(
  body === undefined ? null : JSON.stringify(body),
  {status, headers:{'Content-Type':'application/json'}},
);

test('buildApiPath encodes raw segments and appends query strings', () => {
  assert.equal(
    buildApiPath('/api/items/{item_id}/tags', {item_id:'a/b ?#'}, new URLSearchParams({facet:'topic', name:'x y'})),
    '/api/items/a%2Fb%20%3F%23/tags?facet=topic&name=x+y',
  );
});

test('buildApiPath rejects missing and unknown route parameters', () => {
  assert.throws(() => buildApiPath('/api/items/{item_id}'), /Missing API route parameter/);
  assert.throws(() => buildApiPath('/api/items/{item_id}', {other:'x'}), /Unknown API route parameter/);
  assert.throws(() => buildApiPath('/api/items/{item_id}', {item_id:'x', other:'y'}), /Unknown API route parameter/);
});

test('JSON GET preserves the relative path and does not send credentials or a body', async () => {
  let call;
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response({items:[]});
  }});

  assert.deepEqual(await client.request('/api/items'), {items:[]});
  assert.equal(call[0], '/api/items');
  assert.equal(call[1].method, 'GET');
  assert.equal(call[1].credentials, 'omit');
  assert.equal(call[1].body, undefined);
  assert.equal(call[1].headers.get('Accept'), 'application/json');
  assert.equal(call[1].headers.get('Content-Type'), null);
  assert.ok(call[1].signal instanceof AbortSignal);
});

test('API base address is applied without changing route encoding or query strings', async () => {
  let url;
  const client = createApiClient({apiBaseUrl:'https://api.example.test', fetchImpl:async path => {
    url = path;
    return response({items:[]});
  }});

  await client.request('/api/items');
  assert.equal(url, 'https://api.example.test/api/items');
});

test('JSON writes serialize the body and merge custom headers without mutating them', async () => {
  const headers = {'X-Colophon-Delete':'permanent'};
  let call;
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response({ok:true});
  }});

  assert.deepEqual(await client.request('/api/items/p', {
    method:'PATCH', body:{note_md:'saved', starred:true}, headers,
  }), {ok:true});
  assert.equal(call[1].method, 'PATCH');
  assert.equal(call[1].body, JSON.stringify({note_md:'saved', starred:true}));
  assert.equal(call[1].headers.get('Content-Type'), 'application/json');
  assert.equal(call[1].headers.get('X-Colophon-Delete'), 'permanent');
  assert.deepEqual(headers, {'X-Colophon-Delete':'permanent'});
});

test('FormData uploads keep the browser-generated content type and body', async () => {
  let call;
  const form = new FormData();
  form.append('file', new Blob(['pdf']), 'paper.pdf');
  const client = createApiClient({fetchImpl:async (...args) => {
    call = args;
    return response({status:'attached'});
  }});

  assert.deepEqual(await client.request('/api/items/p/file', {
    method:'POST', body:form, bodyType:'form-data',
  }), {status:'attached'});
  assert.equal(call[1].method, 'POST');
  assert.equal(call[1].body, form);
  assert.equal(call[1].headers.get('Content-Type'), null);
});

test('blob downloads return the response body without JSON parsing', async () => {
  const client = createApiClient({fetchImpl:async () => new Response('package', {
    status:200, headers:{'Content-Type':'application/json'},
  })});

  const blob = await client.request('/api/share/export', {method:'POST', responseType:'blob'});
  assert.ok(blob instanceof Blob);
  assert.equal(await blob.text(), 'package');
});

test('blob body failures are wrapped as network errors and preserve their cause', async () => {
  const cause = new TypeError('Failed to read the body');
  const client = createApiClient({fetchImpl:async () => ({
    ok:true, status:200, blob:async () => { throw cause; },
  })});

  await assert.rejects(
    client.request('/api/share/export', {method:'POST', responseType:'blob'}),
    error => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.kind, 'network');
      assert.equal(error.status, null);
      assert.equal(error.cause, cause);
      return true;
    },
  );
});

test('blob downloads remain subject to the wait timeout', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let requestSignal, bodyStarted = false;
  const client = createApiClient({timeoutMs:50, fetchImpl:(_, options) => {
    requestSignal = options.signal;
    return {
      ok:true, status:200,
      blob:() => {
        bodyStarted = true;
        return new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true});
        });
      },
    };
  }});

  const pending = client.request('/api/share/export', {method:'POST', responseType:'blob'});
  await Promise.resolve();
  assert.equal(bodyStarted, true);
  t.mock.timers.tick(50);
  await assert.rejects(pending, error => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.kind, 'timeout');
    assert.equal(requestSignal.aborted, true);
    assert.match(error.message, /可能仍在继续/);
    return true;
  });
});

test('204 responses resolve to null without parsing a body', async () => {
  const client = createApiClient({fetchImpl:async () => new Response(null, {status:204})});
  assert.equal(await client.request('/api/items/p', {method:'DELETE'}), null);
});

test('HTTP errors expose status and the JSON error payload', async () => {
  const data = {detail:'Tag already exists'};
  const client = createApiClient({fetchImpl:async () => response(data, 409)});

  await assert.rejects(client.request('/api/tags'), error => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.kind, 'http');
    assert.equal(error.status, 409);
    assert.deepEqual(error.data, data);
    return true;
  });
});

test('HTTP errors remain HTTP errors when the response body is not JSON', async () => {
  const client = createApiClient({fetchImpl:async () => new Response('Bad Gateway', {status:502})});

  await assert.rejects(client.request('/api/items'), error => {
    assert.equal(error.kind, 'http');
    assert.equal(error.status, 502);
    assert.equal(error.data, undefined);
    return true;
  });
});

test('network failures are wrapped and preserve their cause', async () => {
  const cause = new TypeError('Failed to fetch');
  const client = createApiClient({fetchImpl:async () => { throw cause; }});

  await assert.rejects(client.request('/api/items'), error => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.kind, 'network');
    assert.equal(error.cause, cause);
    return true;
  });
});

test('timeouts abort the wait and do not claim the server operation was cancelled', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let requestSignal;
  const client = createApiClient({timeoutMs:50, fetchImpl:(_, options) => {
    requestSignal = options.signal;
    return new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true});
    });
  }});

  const pending = client.request('/api/items');
  t.mock.timers.tick(50);
  await assert.rejects(pending, error => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.kind, 'timeout');
    assert.equal(requestSignal.aborted, true);
    assert.match(error.message, /可能仍在继续/);
    return true;
  });
});

test('a request can override or disable the default wait timeout', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const signals = [];
  let finishUnlimited;
  const client = createApiClient({timeoutMs:50, fetchImpl:(path, options) => {
    signals.push(options.signal);
    if (path === '/api/ai/ask') return new Promise(resolve => { finishUnlimited = resolve; });
    return new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true});
    });
  }});

  const unlimited = client.request('/api/ai/ask', {method:'POST', body:{}, timeoutMs:0});
  const shorter = client.request('/api/items', {timeoutMs:10});
  t.mock.timers.tick(10);
  await assert.rejects(shorter, error => error.kind === 'timeout');
  t.mock.timers.tick(100);
  assert.equal(signals[0].aborted, false);
  assert.equal(signals[1].aborted, true);
  finishUnlimited({ok:true, status:200, json:async () => ({ok:true})});
  assert.deepEqual(await unlimited, {ok:true});
});

test('a successful request clears its timeout', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let requestSignal;
  const client = createApiClient({timeoutMs:50, fetchImpl:async (_, options) => {
    requestSignal = options.signal;
    return response({ok:true});
  }});

  assert.deepEqual(await client.request('/api/items'), {ok:true});
  t.mock.timers.tick(100);
  assert.equal(requestSignal.aborted, false);
});

test('caller cancellation is forwarded and reported separately from a timeout', async () => {
  const controller = new AbortController();
  let requestSignal;
  const client = createApiClient({fetchImpl:(_, options) => {
    requestSignal = options.signal;
    return new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true});
    });
  }});

  const pending = client.request('/api/items', {signal:controller.signal});
  controller.abort();
  await assert.rejects(pending, error => {
    assert.equal(error.kind, 'aborted');
    assert.equal(requestSignal.aborted, true);
    return true;
  });
});

test('non-JSON success responses are reported as invalid responses', async () => {
  const client = createApiClient({fetchImpl:async () => new Response('<html>oops</html>', {status:200})});

  await assert.rejects(client.request('/api/items'), error => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.kind, 'invalid-response');
    assert.equal(error.status, 200);
    assert.ok(error.cause instanceof SyntaxError);
    return true;
  });
});

test('requests are not retried automatically', async () => {
  let calls = 0;
  const client = createApiClient({fetchImpl:async () => {
    calls += 1;
    return response({detail:'Unavailable'}, 503);
  }});

  await assert.rejects(client.request('/api/items'));
  assert.equal(calls, 1);
});
