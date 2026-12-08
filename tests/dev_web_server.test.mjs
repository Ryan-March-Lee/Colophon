import assert from 'node:assert/strict';
import {createServer, request as httpRequest} from 'node:http';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createDevServer, parseArgs} from '../scripts/dev-web-server.mjs';

async function listen(server, t) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'colophon-dev-web-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await writeFile(path.join(root, 'index.html'), '<script type="module" src="./static/app.mjs"></script>');
  await writeFile(path.join(root, 'app.mjs'), 'export const version = 1;');
  await writeFile(path.join(root, 'base.css'), 'body { color: black; }');
  await writeFile(path.join(root, 'favicon.ico'), Buffer.from([0, 0, 1, 0]));
  await mkdir(path.join(root, 'nested'));
  await writeFile(path.join(root, 'nested', 'index.html'), 'must not be a directory index');
  return root;
}

function rawRequest(origin, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(origin, {path: pathname, ...options}, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

test('serves web entry, modules and correct MIME types without caching', async (t) => {
  const root = await fixture(t);
  const origin = await listen(createDevServer({webRoot: root}), t);

  const index = await fetch(origin + '/');
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /^text\/html/);
  assert.equal(index.headers.get('cache-control'), 'no-store, must-revalidate');
  assert.equal(await index.text(), '<script type="module" src="./static/app.mjs"></script>');

  const module = await fetch(origin + '/static/app.mjs');
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type'), /^text\/javascript/);
  assert.equal(await module.text(), 'export const version = 1;');

  const css = await fetch(origin + '/static/base.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css/);
  assert.equal(await css.text(), 'body { color: black; }');

  const icon = await fetch(origin + '/favicon.ico');
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get('content-type'), /^image\/x-icon/);

  const head = await rawRequest(origin, '/static/app.mjs', {method: 'HEAD'});
  assert.equal(head.status, 200);
  assert.equal(Number(head.headers['content-length']), 25);
  assert.equal(head.body.length, 0);
});

test('static edits are visible without restarting the development server', async (t) => {
  const root = await fixture(t);
  const origin = await listen(createDevServer({webRoot: root}), t);
  assert.match(await (await fetch(origin + '/static/app.mjs')).text(), /version = 1/);

  await writeFile(path.join(root, 'app.mjs'), 'export const version = 2;');

  const response = await fetch(origin + '/static/app.mjs');
  assert.match(await response.text(), /version = 2/);
});

test('rejects malformed paths, traversal, missing files and unsupported methods', async (t) => {
  const root = await fixture(t);
  const origin = await listen(createDevServer({webRoot: root}), t);
  for (const pathname of [
    '/missing.mjs', '/app.mjs', '/config.mjs', '/static', '/static/',
    '/static/nested/', '/static/nested', '/..%2fpackage.json', '/static/%00.mjs',
  ]) {
    const response = await rawRequest(origin, pathname);
    assert.ok([400, 403, 404].includes(response.status), `${pathname}: ${response.status}`);
  }
  const malformed = await rawRequest(origin, '/static/%E0%A4%A.mjs');
  assert.equal(malformed.status, 400);
  const post = await fetch(origin + '/', {method: 'POST'});
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});

test('proxies API path, query, method, headers and binary response transparently', async (t) => {
  const root = await fixture(t);
  let received;
  const backend = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received = {url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks)};
    res.writeHead(201, {
      'Content-Type': 'application/octet-stream',
      'X-Backend': 'fastapi',
      'Set-Cookie': ['first=1; Path=/', 'second=2; Path=/'],
    });
    res.end(Buffer.from([0, 1, 2, 127, 128, 255]));
  });
  const apiUrl = await listen(backend, t);
  const origin = await listen(createDevServer({webRoot: root, apiUrl}), t);
  const payload = Buffer.from('PDF upload body\0'.repeat(1000));

  const response = await rawRequest(origin, '/api/items/paper%2Fone/file?download=1&name=a%20b', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': payload.length,
      'X-Colophon-Import': '1',
      Connection: 'keep-alive, X-Hop-Header',
      'X-Hop-Header': 'must not be forwarded',
    },
    body: payload,
  });

  assert.equal(response.status, 201);
  assert.equal(response.headers['x-backend'], 'fastapi');
  assert.deepEqual(response.headers['set-cookie'], ['first=1; Path=/', 'second=2; Path=/']);
  assert.deepEqual(response.body, Buffer.from([0, 1, 2, 127, 128, 255]));
  assert.equal(received.url, '/api/items/paper%2Fone/file?download=1&name=a%20b');
  assert.equal(received.method, 'POST');
  assert.equal(received.headers.host, new URL(apiUrl).host);
  assert.equal(received.headers['content-type'], 'application/octet-stream');
  assert.equal(received.headers['x-colophon-import'], '1');
  assert.equal(received.headers['x-hop-header'], undefined);
  assert.deepEqual(received.body, payload);
});

test('preserves backend error responses and reports unavailable API as 502', async (t) => {
  const root = await fixture(t);
  const backend = createServer((_req, res) => {
    res.writeHead(409, {'Content-Type': 'application/json'});
    res.end('{"detail":"conflict"}');
  });
  const apiUrl = await listen(backend, t);
  const origin = await listen(createDevServer({webRoot: root, apiUrl}), t);
  const conflict = await fetch(origin + '/api/items');
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), {detail: 'conflict'});

  const offlineOrigin = await listen(createDevServer({webRoot: root, apiUrl: 'http://127.0.0.1:1'}), t);
  const offline = await fetch(offlineOrigin + '/api/health');
  assert.equal(offline.status, 502);
  assert.match(await offline.text(), /API backend unavailable/);
});

test('CLI defaults and validation keep the server local and dependency-free', () => {
  assert.deepEqual(parseArgs([]), {port: 5173, apiUrl: 'http://127.0.0.1:8765'});
  assert.deepEqual(parseArgs(['--port', '5180', '--api-url', 'http://localhost:8766/']), {
    port: 5180, apiUrl: 'http://localhost:8766',
  });
  assert.equal(parseArgs(['--help']).help, true);
  for (const apiUrl of [
    new URL('https://127.0.0.1:8765'), new URL('http://example.com'),
    new URL('http://user:pass@127.0.0.1:8765'), new URL('http://127.0.0.1:8765/api'),
  ]) {
    assert.throws(() => createDevServer({apiUrl}), undefined, apiUrl.href);
  }
  for (const args of [
    ['--port', '0'], ['--port', '65536'], ['--port', 'abc'], ['--port'],
    ['--api-url', 'https://127.0.0.1:8765'], ['--api-url', 'http://example.com'],
    ['--api-url', 'http://127.0.0.1:8765/api'], ['--unknown'],
  ]) {
    assert.throws(() => parseArgs(args), undefined, JSON.stringify(args));
  }
});
