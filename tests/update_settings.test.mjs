import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopBridge, DESKTOP_CAPABILITIES} from '../web/features/settings/desktop.mjs';
import {createUpdateSettings} from '../web/features/settings/update.mjs';

function element() {
  const children = new Map();
  return {
    hidden:false, disabled:false, textContent:'', dataset:{}, value:0,
    attributes:{},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    hasChildNodes:() => true,
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector, element());
      return children.get(selector);
    },
  };
}

function settingsRoot() {
  const section = element();
  const fields = Object.fromEntries(['#update-version', '#update-latest-label', '#update-latest',
    '#update-action', '#update-progress', '#update-status', '#update-notes'].map(name => [name, element()]));
  section.querySelector = selector => fields[selector];
  return {section, fields, root:{querySelector:selector => selector === '#settings-update' ? section : null, addEventListener() {}}};
}

function desktopWindow(api) {
  const window = new EventTarget();
  if (api) window.pywebview = {api};
  return window;
}

function readyDesktop(api) {
  const window = desktopWindow(api);
  const desktop = createDesktopBridge(window);
  window.dispatchEvent(new Event('pywebviewready'));
  return desktop;
}

test('browser update settings consistently show the desktop-only explanation', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {root, section, fields} = settingsRoot();
  const desktop = createDesktopBridge(desktopWindow());
  const update = createUpdateSettings({root, desktop});

  update.startBackgroundChecks();
  await update.refreshStatus();
  t.mock.timers.tick(3000);

  assert.equal(section.querySelector('#update-status').textContent, '仅桌面安装版提供。');
  assert.equal(section.querySelector('#update-action').hidden, false);
  assert.equal(section.querySelector('#update-action').disabled, true);
  assert.equal(section.querySelector('#update-action').textContent, '检查更新');
  assert.equal(section.getAttribute('aria-busy'), 'false');
  assert.match(section.querySelector('#update-version').textContent, /浏览器/);
});

test('pending updates wait for bridge readiness without exposing an action', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const window = desktopWindow(Object.fromEntries(DESKTOP_CAPABILITIES.updates.methods.map(method =>
    [method, async () => ({state:'idle', version:'1.0.0'})])));
  const desktop = createDesktopBridge(window);
  const {root, section, fields} = settingsRoot();
  const update = createUpdateSettings({root, desktop});

  update.startBackgroundChecks();
  await update.refreshStatus();
  assert.equal(fields['#update-status'].textContent, '正在等待桌面桥就绪…');
  assert.equal(fields['#update-action'].hidden, false);
  assert.equal(fields['#update-action'].disabled, true);
  assert.equal(fields['#update-action'].textContent, '正在等待桌面桥…');
  assert.equal(section.getAttribute('aria-busy'), 'true');
  t.mock.timers.tick(3000);

  window.dispatchEvent(new Event('pywebviewready'));
  await update.refreshStatus();
  assert.equal(fields['#update-version'].textContent, '1.0.0');
  assert.equal(fields['#update-action'].hidden, false);
});

test('partial update bridges show an explained disabled action without querying status', async () => {
  let calls = 0;
  const desktop = readyDesktop({update_status:async () => { calls++; return {state:'idle'}; }});
  const {root, section, fields} = settingsRoot();
  const update = createUpdateSettings({root, desktop});

  await update.refreshStatus();
  await update.handleAction('check');

  assert.equal(fields['#update-status'].textContent, '当前桌面桥未提供所需功能。');
  assert.equal(fields['#update-action'].hidden, false);
  assert.equal(fields['#update-action'].disabled, true);
  assert.equal(section.getAttribute('aria-busy'), 'false');
  assert.equal(calls, 0);
});

test('update status polling keeps refreshing an in-progress native download', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let statusCalls = 0;
  const desktop = readyDesktop({
    update_status:async () => ++statusCalls === 1 ?
      {state:'downloading', version:'1.0.0', size:100, received:50} : {state:'ready', version:'1.0.0'},
    update_check:async () => ({}),
    update_download:async () => ({}),
    update_install:async () => ({}),
  });
  const {root, fields} = settingsRoot();
  const update = createUpdateSettings({root, desktop});

  await update.refreshStatus();
  assert.equal(fields['#update-action'].dataset.updateAction, 'check');
  assert.equal(fields['#update-action'].disabled, true);
  assert.equal(fields['#update-progress'].hidden, false);
  assert.match(fields['#update-progress'].querySelector('span').textContent, /50%/);

  t.mock.timers.tick(500);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(statusCalls, 2);
  assert.equal(fields['#update-action'].dataset.updateAction, 'install');
  assert.equal(fields['#update-action'].disabled, false);
  assert.equal(fields['#update-progress'].hidden, true);
});

test('check, download and install actions use semantic adapter methods', async () => {
  const calls = [];
  const results = {
    update_status:{state:'current', version:'1.0.0'},
    update_check:{state:'available', version:'1.0.0', latest:'1.1.0'},
    update_download:{state:'downloading', version:'1.0.0', size:100, received:10},
    update_install:{},
  };
  const desktop = readyDesktop(Object.fromEntries(Object.entries(results).map(([method, result]) =>
    [method, async () => { calls.push(method); return result; }])));
  const {root, fields} = settingsRoot();
  const update = createUpdateSettings({root, desktop, exit:call => call()});

  await update.handleAction('check');
  await update.handleAction('download');
  await update.handleAction('install');
  await update.refreshStatus();

  assert.deepEqual(calls, ['update_check', 'update_status', 'update_download', 'update_status', 'update_install', 'update_status', 'update_status']);
  assert.equal(fields['#update-status'].textContent, '已是最新正式版。');
});

test('semantic action failures remain visible and restore the action button', async () => {
  const desktop = readyDesktop({
    update_status:async () => ({state:'idle', version:'1.0.0'}),
    update_check:async () => ({error:'Fixture check failed'}),
    update_download:async () => ({}),
    update_install:async () => ({}),
  });
  const {root, fields} = settingsRoot();
  const update = createUpdateSettings({root, desktop});

  await update.handleAction('check');

  assert.equal(fields['#update-status'].textContent, 'Fixture check failed');
  assert.equal(fields['#update-action'].disabled, false);
  assert.equal(fields['#update-action'].textContent, '检查更新');
});
