#!/usr/bin/env node
/**
 * Minimal source-development server: serve web/ directly and proxy /api to the
 * local FastAPI process. No bundler or runtime npm dependencies are needed.
 */

import {createServer, request as httpRequest} from 'node:http';
import {readFile, realpath, stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_WEB_ROOT = path.join(PROJECT_ROOT, 'web');
const DEFAULT_API_URL = 'http://127.0.0.1:8765';
const HOP_BY_HOP_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
]);

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** @param {string} value @param {string} name */
function parsePort(value, name) {
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be an integer`);
  const port = Number(value);
  if (port < 1 || port > 65535) throw new Error(`${name} must be between 1 and 65535`);
  return port;
}

/**
 * @param {string} value
 * @returns {URL}
 */
function parseApiUrl(value) {
  // Normalize strings and URL instances through the same validation path.
  const url = new URL(String(value));
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('--api-url must be an HTTP loopback origin, for example http://127.0.0.1:8765');
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('--api-url must be an origin without credentials, path, query or hash');
  }
  return new URL(url.origin);
}

/**
 * @param {string} origin
 * @param {string} headerValue
 * @returns {string[]}
 */
function connectionHeaders(origin, headerValue) {
  return headerValue.toLowerCase().split(',').map((name) => name.trim())
    .filter((name) => name && name !== origin);
}

/**
 * @param {import('node:http').IncomingHttpHeaders} headers
 * @param {'request' | 'response'} direction
 * @returns {import('node:http').OutgoingHttpHeaders}
 */
function forwardedHeaders(headers, direction) {
  const excluded = new Set(HOP_BY_HOP_HEADERS);
  if (direction === 'request') excluded.add('host');
  // The Connection header always names additional hop-by-hop fields, whether
  // it is read from the incoming request or the upstream response.
  for (const name of connectionHeaders('connection', String(headers.connection ?? ''))) excluded.add(name);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !excluded.has(name)));
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {string} message */
function sendText(res, status, message) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const body = Buffer.from(message);
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}

/**
 * @param {object} [options]
 * @param {string} [options.webRoot]
 * @param {string | URL} [options.apiUrl]
 * @returns {import('node:http').Server}
 */
export function createDevServer({webRoot = DEFAULT_WEB_ROOT, apiUrl = DEFAULT_API_URL} = {}) {
  const root = path.resolve(webRoot);
  const apiTarget = parseApiUrl(apiUrl);

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        await proxyApi(req, res, url, apiTarget);
        return;
      }
      await serveStatic(req, res, url, root);
    } catch (error) {
      sendText(res, error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? 404 : 500,
        error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? 'Not found' : 'Development server error');
    }
  });
}

/**
 * Stream requests and responses without buffering PDFs, uploads or AI output.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {URL} url
 * @param {URL} target
 */
function proxyApi(req, res, url, target) {
  return new Promise((resolve, reject) => {
    const headers = forwardedHeaders(req.headers, 'request');
    headers.host = target.host;
    const upstream = httpRequest(target, {
      method: req.method,
      path: url.pathname + url.search,
      headers,
    }, (response) => {
      res.writeHead(response.statusCode ?? 502, forwardedHeaders(response.headers, 'response'));
      response.pipe(res);
      response.once('end', resolve);
      response.once('error', reject);
    });
    upstream.once('error', () => {
      if (!res.headersSent) {
        sendText(res, 502, `API backend unavailable at ${target.origin}; start python run.py --browser --no-browser --port ${target.port}`);
      } else {
        res.destroy();
      }
      resolve();
    });
    res.once('close', () => {
      if (!res.writableEnded) upstream.destroy();
    });
    req.pipe(upstream);
    req.once('error', reject);
  });
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {URL} url
 * @param {string} root
 */
async function serveStatic(req, res, url, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendText(res, 405, 'Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendText(res, 400, 'Malformed URL path');
    return;
  }
  if (pathname.includes('\0') || pathname.includes('\\')) {
    sendText(res, 400, 'Invalid URL path');
    return;
  }

  // Only the documented entry, icon and /static mount are public. Other root
  // files (source modules, config, package metadata) are not development URLs.
  const isEntry = pathname === '/';
  const isIcon = pathname === '/favicon.ico';
  const isStatic = pathname.startsWith('/static/');
  if (!isEntry && !isIcon && !isStatic) {
    sendText(res, 404, 'Not found');
    return;
  }
  // Mirror FastAPI's mount("/static", StaticFiles(directory=WEB)): the URL
  // prefix is not a physical web/static directory. Directory indexes are not
  // part of the app's contract, including /static/ itself.
  const requested = isEntry ? 'index.html' : isIcon ? 'favicon.ico' : pathname.slice('/static/'.length);
  const candidate = path.resolve(root, requested);
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  let [rootReal, fileReal] = await Promise.all([realpath(root), realpath(candidate)]);
  if (fileReal !== rootReal && !fileReal.startsWith(rootReal + path.sep)) {
    sendText(res, 403, 'Forbidden');
    return;
  }
  const info = await stat(fileReal);
  if (!info.isFile()) {
    sendText(res, 404, 'Not found');
    return;
  }

  const body = await readFile(fileReal);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(fileReal).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': body.length,
    // Source modules must be revalidated after edits; never cache them in dev.
    'Cache-Control': 'no-store, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

/** @param {string[]} args */
export function parseArgs(args) {
  const options = {port: 5173, apiUrl: DEFAULT_API_URL};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--port' || arg === '--api-url') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`);
      options[arg === '--port' ? 'port' : 'apiUrl'] = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  options.port = parsePort(String(options.port), '--port');
  options.apiUrl = parseApiUrl(options.apiUrl).origin;
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node scripts/dev-web-server.mjs [--port 5173] [--api-url http://127.0.0.1:8765]');
    return;
  }
  const server = createDevServer(options);
  server.on('error', (error) => {
    console.error(`Development server failed: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(options.port, '127.0.0.1', () => {
    console.log(`Colophon web: http://127.0.0.1:${options.port}/`);
    console.log(`Proxying /api to ${options.apiUrl}`);
    console.log('Start the backend with: python run.py --browser --no-browser --port 8765');
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.close(() => process.exit(0)));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
