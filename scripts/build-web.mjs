#!/usr/bin/env node
/**
 * Prepare the deployable frontend without bundling. web/ remains the source
 * tree; only browser runtime files are copied to dist/web/ (or --out).
 * Generated output must never be edited by hand.
 */

import {lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB_ROOT = path.join(PROJECT_ROOT, 'web');
const DEFAULT_OUT_ROOT = path.join(PROJECT_ROOT, 'dist', 'web');
const PUBLISHED_DIRECTORIES = ['api', 'features', 'library', 'styles', 'ui', 'vendor'];
const PUBLISHED_EXTENSIONS = new Set([
  '.mjs', '.js', '.css', '.html', '.ico', '.png', '.svg', '.jpg', '.jpeg',
  '.webp', '.woff', '.woff2',
]);
const REQUIRED_FILES = [
  'index.html',
  'favicon.ico',
  'vendor/pdfjs/pdf.min.js',
  'vendor/pdfjs/pdf.worker.min.js',
  'api/generated/revision.mjs',
];
const EXCLUDED_PARTS = new Set(['__tests__', 'tests', 'test', 'coverage']);

/** @param {string} value @param {string} name */
function decodeUrlPath(value, name) {
  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    throw new Error(`${name}: malformed URL path ${value}`);
  }
  if (decoded.includes('\0') || decoded.includes('\\')) throw new Error(`${name}: invalid URL path ${value}`);
  return decoded;
}

/** @param {string} root @param {string} relative */
function resolveLocalReference(root, relative) {
  if (relative.startsWith('/')) {
    if (relative.startsWith('//')) return null;
    const pathname = decodeUrlPath(relative.split(/[?#]/, 1)[0], root);
    return pathname.replace(/^\/static(?=\/|$)/, '').replace(/^\/+/, '') || 'index.html';
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(relative) || relative.startsWith('#')) return null;
  const pathname = decodeUrlPath(relative.split(/[?#]/, 1)[0], root);
  // Entry HTML addresses the same files as the /static mount without the
  // physical web/static/ directory; module imports remain genuinely relative.
  const parts = path.posix.normalize(path.posix.join(path.posix.dirname(root), pathname)).split('/');
  if (parts[0] === 'static') parts.shift();
  if (parts[0] === '..' || parts.includes('..')) throw new Error(`${root}: reference escapes web/: ${relative}`);
  return parts.join('/');
}

/** @param {string[]} directories @param {string} prefix @param {string[]} files */
async function collectFiles(source, directories, prefix, files) {
  // Only top-level entries are gated by the allowlist; once inside a published
  // directory, all runtime descendants are included.
  for (const entry of await readdir(path.join(source, prefix), {withFileTypes: true})) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in web/: ${relative}`);
    if (entry.isDirectory()) {
      if ((!prefix && directories.includes(entry.name) || prefix) && !EXCLUDED_PARTS.has(entry.name)) {
        await collectFiles(source, directories, relative, files);
      }
    } else if (entry.isFile() && PUBLISHED_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(relative);
    }
  }
}

/** @param {string} text */
function codeOnly(text) {
  return text.replace(/\/\*.*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/**
 * Extract local resources from script/link tags, ignoring HTML comments and
 * unrelated attributes such as anchor hrefs. Only these tags load entry assets.
 * @param {string} html
 */
function htmlResourceReferences(html) {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const references = [];
  for (const tag of withoutComments.matchAll(/<(script|link)\b[^>]*>/gi)) {
    for (const attribute of tag[0].matchAll(/\b(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      references.push(attribute[2] ?? attribute[3] ?? attribute[4]);
    }
  }
  return references;
}

/**
 * Validate entry assets, static imports/URLs, the PDF.js worker and required
 * generated revision. Type-only imports deliberately do not become runtime
 * dependencies.
 * @param {Map<string, Buffer>} files
 */
export function validateStaticAssets(files) {
  const names = new Set(files.keys());
  /** @param {string} relative */
  const requireFile = (relative) => {
    if (!names.has(relative)) throw new Error(`Missing required static asset: ${relative}`);
  };
  for (const relative of REQUIRED_FILES) requireFile(relative);

  for (const relative of REQUIRED_FILES) {
    if (!files.get(relative)?.length) throw new Error(`Required static asset is empty: ${relative}`);
  }

  const index = files.get('index.html')?.toString('utf8') ?? '';
  for (const reference of htmlResourceReferences(index)) {
    const target = resolveLocalReference('index.html', reference);
    if (target) requireFile(target);
  }

  for (const [relative, buffer] of files) {
    const text = buffer.toString('utf8');
    if (relative.endsWith('.mjs') || relative.endsWith('.js')) {
      for (const match of codeOnly(text).matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.{1,2}\/[^"']+)["']/g)) {
        // JSDoc references such as generated/schema.d.ts are type-only.
        if (!match[1].endsWith('.mjs') && !match[1].endsWith('.js')) continue;
        const target = resolveLocalReference(relative, match[1]);
        requireFile(target);
      }
      for (const match of codeOnly(text).matchAll(/\bstaticUrl\s*\(\s*["']([^"']+)["']/g)) {
        requireFile(match[1].replace(/^\/+/, ''));
      }
    } else if (relative.endsWith('.css')) {
      for (const match of text.replace(/\/\*.*?\*\//g, '').matchAll(/\burl\s*\(\s*["']?([^"')]+)["']?\s*\)/g)) {
        const target = resolveLocalReference(relative, match[1].trim());
        if (target) requireFile(target);
      }
    }
  }

  const app = files.get('app.mjs')?.toString('utf8') ?? '';
  if (!/GlobalWorkerOptions\.workerSrc\s*=\s*staticUrl\(['"]vendor\/pdfjs\/pdf\.worker\.min\.js['"]\)/.test(app)) {
    throw new Error('app.mjs must configure vendor/pdfjs/pdf.worker.min.js through staticUrl');
  }
  return names.size;
}

/** @param {Map<string, Buffer>} files @param {string} staging */
async function writeFiles(files, staging) {
  for (const [relative, body] of files) {
    const destination = path.join(staging, ...relative.split('/'));
    await mkdir(path.dirname(destination), {recursive: true});
    await writeFile(destination, body, {flag: 'wx'});
  }
}

/**
 * Install a prepared tree while retaining a rollback copy. Directory swaps are
 * not atomic on every supported platform, so the old output is kept until the
 * new tree is in place. If installation fails, restore it; if rollback also
 * fails, preserve the backup and report its location instead of deleting it.
 *
 * @param {string} staging
 * @param {string} output
 * @param {object} [options] Filesystem hooks for failure-path tests.
 * @param {typeof rename} [options.renameAsync]
 */
export async function replaceStaticOutput(staging, output, {renameAsync = rename} = {}) {
  const backupRoot = await mkdtemp(path.join(path.dirname(output), '.web-backup-'));
  const backup = path.join(backupRoot, 'previous');
  let preserveBackup = false;
  try {
    let hadPrevious = false;
    try {
      await renameAsync(output, backup);
      hadPrevious = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    try {
      await renameAsync(staging, output);
    } catch (error) {
      if (hadPrevious) {
        try {
          await renameAsync(backup, output);
        } catch (rollbackError) {
          preserveBackup = true;
          throw new Error(`Could not install ${output} or restore the previous output; backup retained at ${backup}: ${rollbackError.message}`, {cause: error});
        }
      }
      throw error;
    }
  } finally {
    if (!preserveBackup) await rm(backupRoot, {recursive: true, force: true});
  }
}

/**
 * @param {object} [options]
 * @param {string} [options.webRoot]
 * @param {string} [options.outRoot]
 * @param {boolean} [options.check]
 */
export async function prepareStaticAssets({webRoot = WEB_ROOT, outRoot = DEFAULT_OUT_ROOT, check = false} = {}) {
  const source = path.resolve(webRoot);
  const output = path.resolve(outRoot);
  if (output === PROJECT_ROOT || PROJECT_ROOT.startsWith(output + path.sep)
    || output === source || output.startsWith(source + path.sep) || source.startsWith(output + path.sep)) {
    throw new Error('--out must not overwrite the project or web/ source tree');
  }
  if (!(await stat(source)).isDirectory()) throw new Error(`web/ source directory not found: ${source}`);
  try {
    const outputInfo = await lstat(output);
    if (outputInfo.isSymbolicLink() || !outputInfo.isDirectory()) {
      throw new Error(`--out must be a real directory, not a file or symbolic link: ${output}`);
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }

  const relativeFiles = [];
  await collectFiles(source, PUBLISHED_DIRECTORIES, '', relativeFiles);
  // index.html/favicon.ico are required below; root runtime JS/CSS are source
  // files that browsers execute directly, so they are also publishable.
  for (const entry of await readdir(source, {withFileTypes: true})) {
    if (entry.isFile() && PUBLISHED_EXTENSIONS.has(path.extname(entry.name))) {
      relativeFiles.push(entry.name);
    }
  }

  /** @type {Map<string, Buffer>} */
  const files = new Map();
  for (const relative of [...new Set(relativeFiles)].sort()) {
    const filename = path.join(source, ...relative.split('/'));
    const info = await stat(filename);
    if (!info.isFile()) throw new Error(`Static asset must be a file: ${relative}`);
    // Empty optional assets are not publishable; required files are checked
    // separately and produce an explicit validation error below.
    if (info.size > 0) files.set(relative, await readFile(filename));
  }
  const count = validateStaticAssets(files);

  if (check) {
    const existing = new Set();
    async function compare(directory, prefix = '') {
      for (const entry of await readdir(directory, {withFileTypes: true})) {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) {
          throw new Error(`Unexpected entry in static output: ${relative}`);
        }
        if (entry.isDirectory()) {
          await compare(path.join(directory, entry.name), relative);
        } else {
          existing.add(relative);
          const body = files.get(relative);
          if (!body || !(await readFile(path.join(directory, entry.name))).equals(body)) {
            throw new Error(`Static output is stale: ${relative}`);
          }
        }
      }
    }
    await compare(output);
    for (const relative of files.keys()) {
      if (!existing.has(relative)) throw new Error(`Static output is missing: ${relative}`);
    }
    return {count, output, changed: false};
  }

  const parent = path.dirname(output);
  await mkdir(parent, {recursive: true});
  const staging = await mkdtemp(path.join(parent, '.web-staging-'));
  try {
    await writeFiles(files, staging);
    await replaceStaticOutput(staging, output);
  } finally {
    await rm(staging, {recursive: true, force: true});
  }
  return {count, output, changed: true};
}

/** @param {string[]} args */
export function parseArgs(args) {
  const options = {outRoot: DEFAULT_OUT_ROOT, check: false};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--check') options.check = true;
    else if (arg === '--out') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error('--out requires a directory');
      options.outRoot = value;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node scripts/build-web.mjs [--out <directory>] [--check]');
    return;
  }
  const result = await prepareStaticAssets(options);
  console.log(`${options.check ? 'Checked' : 'Prepared'} ${result.count} static files in ${result.output}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Static build failed: ${error.message}`);
    process.exitCode = 1;
  });
}
