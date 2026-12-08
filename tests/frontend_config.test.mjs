import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  DEFAULT_FRONTEND_CONFIG, apiUrl, frontendConfig, resolveFrontendConfig, staticUrl,
} from '../web/config.mjs';

test('default resource addressing preserves same-origin desktop URLs', () => {
  assert.deepEqual(frontendConfig, {staticBaseUrl:'/static', apiBaseUrl:''});
  assert.equal(DEFAULT_FRONTEND_CONFIG.apiBaseUrl, '');
  assert.equal(apiUrl('/api/items'), '/api/items');
  assert.equal(apiUrl('/api/items/paper%2Fone/file'), '/api/items/paper%2Fone/file');
  assert.equal(staticUrl('vendor/pdfjs/pdf.worker.min.js'), '/static/vendor/pdfjs/pdf.worker.min.js');
});

test('controlled overrides support a proxy prefix or explicit HTTP(S) API origin', () => {
  const proxy = resolveFrontendConfig({apiBaseUrl:'/backend/'});
  assert.deepEqual(proxy, {staticBaseUrl:'/static', apiBaseUrl:'/backend'});
  assert.equal(apiUrl('/api/health', proxy.apiBaseUrl), '/backend/api/health');
  assert.equal(staticUrl('/app.mjs', proxy.staticBaseUrl), '/static/app.mjs');

  for (const apiBaseUrl of ['https://api.example.test', 'http://127.0.0.1:8765/']) {
    const config = resolveFrontendConfig({apiBaseUrl});
    assert.equal(apiUrl('/api/items', config.apiBaseUrl), apiBaseUrl.replace(/\/$/, '') + '/api/items');
  }
});

test('resource configuration rejects unsafe or malformed bases', () => {
  for (const apiBaseUrl of [
    '//api.example.test', 'javascript:alert(1)', 'file:///tmp/api', 'ftp://example.test',
    'https://user:pass@example.test', 'https://example.test?token=x', 'https://example.test/#fragment',
    '/backend?token=x', '/backend#fragment', '/\\evil.example.test', 'relative/path', 42, null,
  ]) {
    assert.throws(() => resolveFrontendConfig({apiBaseUrl}), TypeError, String(apiBaseUrl));
  }
  for (const staticBaseUrl of ['', '/assets', '//cdn.example.test', 'javascript:alert(1)', '/assets?x=1']) {
    assert.throws(() => resolveFrontendConfig({staticBaseUrl}), TypeError, String(staticBaseUrl));
  }
});
