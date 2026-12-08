import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {parseArgs, prepareStaticAssets, replaceStaticOutput, validateStaticAssets} from '../scripts/build-web.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'colophon-static-build-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const web = path.join(root, 'web');
  const files = {
    'index.html': '<link rel="icon" href="./favicon.ico"><script src="./static/vendor/pdfjs/pdf.min.js"></script><script type="module" src="./static/app.mjs"></script>',
    'favicon.ico': Buffer.from([0, 0, 1, 0]),
    'app.mjs': "import {staticUrl} from './config.mjs';\nwindow.pdfjsLib.GlobalWorkerOptions.workerSrc = staticUrl('vendor/pdfjs/pdf.worker.min.js');",
    'config.mjs': 'export const staticUrl = (value) => "/static/" + value;',
    'styles/base.css': 'body { color: black; }',
    'features/reader/view.mjs': "import {api} from '../../api/client.mjs';\nexport default api;",
    'api/client.mjs': 'export const api = () => {};',
    'api/generated/revision.mjs': 'export const API_REVISION = 1;',
    'api/generated/schema.d.ts': 'type Secret = string;',
    'api/generated/openapi.json': '{"secret":true}',
    'api/tsconfig.json': '{}',
    'vendor/pdfjs/pdf.min.js': 'window.pdfjsLib = {};',
    'vendor/pdfjs/pdf.worker.min.js': 'self.onmessage = () => {};',
    'api/generated/app.mjs.map': '{}',
    'tests/example.test.mjs': 'import "node:test";',
    'library/library.db': 'not user data for publication',
    'ui/empty.mjs': '',
  };
  for (const [relative, body] of Object.entries(files)) {
    const destination = path.join(web, relative);
    await mkdir(path.dirname(destination), {recursive: true});
    await writeFile(destination, body);
  }
  return {root, web, out: path.join(root, 'dist', 'web')};
}

async function tree(root, prefix = '') {
  const result = [];
  for (const entry of await readdir(root, {withFileTypes: true})) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push(...await tree(path.join(root, entry.name), relative));
    else result.push(relative);
  }
  return result.sort();
}

test('prepares a minimal deployable directory and check mode detects drift', async (t) => {
  const {web, out} = await fixture(t);
  const result = await prepareStaticAssets({webRoot: web, outRoot: out});
  assert.equal(result.changed, true);
  assert.equal(result.count, 10);
  assert.deepEqual(await tree(out), [
    'api/client.mjs', 'api/generated/revision.mjs', 'app.mjs', 'config.mjs',
    'favicon.ico', 'features/reader/view.mjs', 'index.html',
    'styles/base.css', 'vendor/pdfjs/pdf.min.js', 'vendor/pdfjs/pdf.worker.min.js',
  ].sort());
  assert.equal((await prepareStaticAssets({webRoot: web, outRoot: out, check: true})).changed, false);

  await writeFile(path.join(out, 'app.mjs'), 'stale');
  await assert.rejects(prepareStaticAssets({webRoot: web, outRoot: out, check: true}), /stale: app\.mjs/);
  await prepareStaticAssets({webRoot: web, outRoot: out});
  await writeFile(path.join(out, 'unexpected.txt'), 'stale');
  await assert.rejects(prepareStaticAssets({webRoot: web, outRoot: out, check: true}), /unexpected\.txt/);

  await prepareStaticAssets({webRoot: web, outRoot: out});
  await rm(path.join(out, 'favicon.ico'));
  await assert.rejects(prepareStaticAssets({webRoot: web, outRoot: out, check: true}), /favicon\.ico/);
});

test('does not modify an existing output when source validation fails', async (t) => {
  const {web, out} = await fixture(t);
  await prepareStaticAssets({webRoot: web, outRoot: out});
  const before = await readFile(path.join(out, 'app.mjs'), 'utf8');
  await rm(path.join(web, 'vendor/pdfjs/pdf.worker.min.js'));
  await assert.rejects(prepareStaticAssets({webRoot: web, outRoot: out}), /pdf\.worker\.min\.js/);
  assert.equal(await readFile(path.join(out, 'app.mjs'), 'utf8'), before);
});

test('validates entry, module imports, static URLs, CSS and worker configuration', () => {
  const valid = new Map([
    ['index.html', '<!-- <script src="./static/commented-out.mjs"></script> -->\n<script type="module" src="./static/app.mjs"></script>'],
    ['favicon.ico', Buffer.from('icon')],
    ['app.mjs', "import './dep.mjs';\nwindow.pdfjsLib.GlobalWorkerOptions.workerSrc = staticUrl('vendor/pdfjs/pdf.worker.min.js');"],
    ['config.mjs', "export const staticUrl = (value) => value;"],
    ['dep.mjs', 'export default 1;'],
    ['vendor/pdfjs/pdf.min.js', 'pdf'],
    ['vendor/pdfjs/pdf.worker.min.js', 'worker'],
    ['api/generated/revision.mjs', 'export const API_REVISION = 1;'],
    ['styles/base.css', 'body { background: url("./image.png"); }'],
    ['styles/image.png', Buffer.from('image')],
  ]);
  assert.equal(validateStaticAssets(valid), 10);
  for (const [relative, replacement, error] of [
    ['index.html', '<script src="./static/missing.mjs"></script>', /missing\.mjs/],
    ['app.mjs', "import './missing.mjs';", /missing\.mjs/],
    ['app.mjs', "window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/static/vendor/pdfjs/pdf.min.js';", /staticUrl|workerSrc/],
    ['config.mjs', "staticUrl('vendor/pdfjs/missing.js')", /missing\.js/],
    ['styles/base.css', 'body { background: url("./missing.png"); }', /missing\.png/],
    ['styles/base.css', 'body { background: url("../../outside.png"); }', /escapes web/],
  ]) {
    const files = new Map(valid);
    files.set(relative, Buffer.from(replacement));
    assert.throws(() => validateStaticAssets(files), error);
  }
  const missingRevision = new Map(valid);
  missingRevision.delete('api/generated/revision.mjs');
  assert.throws(() => validateStaticAssets(missingRevision), /revision\.mjs/);
});

test('allows type-only declarations and ignores remote or API URLs', () => {
  const files = new Map([
    ['index.html', '<script src="./static/app.mjs"></script><a href="https://example.com/">external</a>'],
    ['favicon.ico', Buffer.from('icon')],
    ['app.mjs', "/** @typedef {import('./generated/schema.d.ts').Out} Out */\nimport './dep.mjs';\nwindow.pdfjsLib.GlobalWorkerOptions.workerSrc = staticUrl('vendor/pdfjs/pdf.worker.min.js');"],
    ['dep.mjs', 'export default 1;'],
    ['vendor/pdfjs/pdf.min.js', 'pdf'],
    ['vendor/pdfjs/pdf.worker.min.js', 'worker'],
    ['api/generated/revision.mjs', 'export const API_REVISION = 1;'],
  ]);
  assert.equal(validateStaticAssets(files), 7);
});

test('validates plain JavaScript runtime imports and entry asset attributes', () => {
  const files = new Map([
    ['index.html', '<link rel="icon" href="./favicon.ico"><script src="./static/runtime.js"></script>'],
    ['favicon.ico', Buffer.from('icon')],
    ['app.mjs', "window.pdfjsLib.GlobalWorkerOptions.workerSrc = staticUrl('vendor/pdfjs/pdf.worker.min.js');"],
    ['runtime.js', "import './missing.js';"],
    ['vendor/pdfjs/pdf.min.js', 'pdf'],
    ['vendor/pdfjs/pdf.worker.min.js', 'worker'],
    ['api/generated/revision.mjs', 'export const API_REVISION = 1;'],
  ]);
  assert.throws(() => validateStaticAssets(files), /missing\.js/);
  files.set('runtime.js', "import './dependency.js';");
  files.set('dependency.js', 'export default 1;');
  assert.equal(validateStaticAssets(files), 8);
});

test('restores the previous output when installation fails', async (t) => {
  const {root, web, out} = await fixture(t);
  await prepareStaticAssets({webRoot: web, outRoot: out});
  const previous = await readFile(path.join(out, 'app.mjs'), 'utf8');
  const staging = path.join(root, '.web-staging-test');
  await mkdir(staging);
  await writeFile(path.join(staging, 'app.mjs'), 'new');
  let failed = false;
  await assert.rejects(replaceStaticOutput(staging, out, {renameAsync:async (from, to) => {
    if (!failed && from === staging) {
      failed = true;
      throw Object.assign(new Error('simulated install failure'), {code:'EACCES'});
    }
    return rename(from, to);
  }}), /simulated install failure/);
  assert.equal(await readFile(path.join(out, 'app.mjs'), 'utf8'), previous);
  assert.equal((await readdir(root)).some(name => name.startsWith('.web-backup-')), false);
});

test('preserves the backup and reports its path when rollback also fails', async (t) => {
  const {root, web, out} = await fixture(t);
  await prepareStaticAssets({webRoot: web, outRoot: out});
  const previous = await readFile(path.join(out, 'app.mjs'), 'utf8');
  const staging = path.join(root, '.web-staging-test');
  await mkdir(staging);
  await writeFile(path.join(staging, 'app.mjs'), 'new');
  let installing = false;
  await assert.rejects(replaceStaticOutput(staging, out, {renameAsync:async (from, to) => {
    if (from === staging) {
      installing = true;
      throw Object.assign(new Error('install failed'), {code:'EACCES'});
    }
    if (installing && to === out) throw Object.assign(new Error('rollback failed'), {code:'EACCES'});
    return rename(from, to);
  }}), /backup retained at (.+)/);
  const outputParent = path.dirname(out);
  const backupRoot = (await readdir(outputParent)).find(name => name.startsWith('.web-backup-'));
  assert.ok(backupRoot);
  assert.equal(await readFile(path.join(outputParent, backupRoot, 'previous', 'app.mjs'), 'utf8'), previous);
});

test('rejects unsafe output locations and invalid CLI arguments', async (t) => {
  const {root, web} = await fixture(t);
  for (const out of [root, web, path.join(web, 'dist'), path.dirname(root)]) {
    await assert.rejects(prepareStaticAssets({webRoot: web, outRoot: out}), /must not overwrite/);
  }
  assert.equal(parseArgs([]).check, false);
  assert.deepEqual(parseArgs(['--check', '--out', 'release']), {check: true, outRoot: 'release'});
  assert.equal(parseArgs(['--help']).help, true);
  for (const args of [['--out'], ['--check', '--unknown']]) {
    assert.throws(() => parseArgs(args));
  }
});
