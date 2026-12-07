import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError, createApiClient} from '../web/api/client.mjs';
import {createSettingsApi} from '../web/api/settings.mjs';

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers:{'Content-Type':'application/json'},
});

function wireApi(body = {}) {
  const calls = [];
  const client = createApiClient({fetchImpl:async (...args) => {
    calls.push(args);
    return response(body);
  }});
  return {api:createSettingsApi({request:client.request}), calls};
}

test('AI settings are read without caching and returned unchanged', async () => {
  const settings = {baseUrl:'https://example.test/v1', model:'fixture', hasKey:true, keyHint:'sk-…1234', contextTokens:null, pdfMode:'auto'};
  const {api, calls} = wireApi(settings);

  assert.deepEqual(await api.getAISettings(), settings);
  assert.equal(calls[0][0], '/api/settings/ai');
  assert.equal(calls[0][1].method, 'GET');
  assert.equal(calls[0][1].cache, 'no-store');
  assert.equal(calls[0][1].body, undefined);
});

test('saving settings sends the key only in the request body to the local API', async () => {
  const saved = {baseUrl:'https://example.test/v1', model:'fixture', hasKey:true, keyHint:'sk-…1234'};
  const {api, calls} = wireApi(saved);
  const payload = {baseUrl:'https://example.test/v1', model:'fixture', apiKey:'sk-local-fixture', contextTokens:4096, pdfMode:'text'};

  assert.deepEqual(await api.saveAISettings(payload), saved);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], '/api/settings/ai');
  assert.equal(calls[0][1].method, 'PUT');
  assert.equal(calls[0][1].body, JSON.stringify(payload));
  assert.equal(calls[0][1].headers.get('Content-Type'), 'application/json');
  assert.equal(calls[0][1].credentials, 'omit');
  assert.equal(saved.apiKey, undefined);
});

test('clearing a key keeps the existing clearKey-only payload', async () => {
  const {api, calls} = wireApi({hasKey:false, keyHint:''});

  assert.deepEqual(await api.saveAISettings({clearKey:true}), {hasKey:false, keyHint:''});
  assert.equal(calls[0][1].body, JSON.stringify({clearKey:true}));
});

test('HTTP settings failures keep startup defaults and never expose the submitted key', async () => {
  const cause = new ApiError('HTTP 422', {kind:'http', status:422, data:{detail:'Invalid settings'}});
  const api = createSettingsApi({request:async (_, options) => {
    if (options.method === 'PUT') throw cause;
    throw new ApiError('HTTP 503', {kind:'http', status:503});
  }});

  assert.equal(await api.getAISettings(), null);
  await assert.rejects(api.saveAISettings({apiKey:'sk-local-fixture'}), error => {
    assert.equal(error.message, '保存失败，请重试');
    assert.equal(error.cause, cause);
    assert.ok(!error.message.includes('sk-local-fixture'));
    assert.ok(!JSON.stringify(error).includes('sk-local-fixture'));
    return true;
  });
});

test('settings network failures remain distinguishable to their callers', async () => {
  const cause = new ApiError('网络请求失败', {kind:'network'});
  const api = createSettingsApi({request:async () => { throw cause; }});

  await assert.rejects(api.getAISettings(), error => error === cause);
  await assert.rejects(api.saveAISettings({apiKey:'sk-local-fixture'}), error => {
    assert.equal(error.message, '保存失败，请重试');
    assert.equal(error.cause, cause);
    return true;
  });
});
