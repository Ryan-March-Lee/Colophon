import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopBridge, DESKTOP_CAPABILITIES} from '../web/features/settings/desktop.mjs';

const allMethods = Object.values(DESKTOP_CAPABILITIES).flatMap(definition => definition.methods);

function desktopApi() {
  return Object.fromEntries(allMethods.map(method => [method, async () => ({method})]));
}

function desktopWindow(api) {
  const window = new EventTarget();
  if (api) window.pywebview = {api};
  return window;
}

function markReady(window) {
  window.dispatchEvent(new Event('pywebviewready'));
}

test('capability descriptors group native bridge methods without leaking their names to callers', () => {
  assert.deepEqual(DESKTOP_CAPABILITIES.workspace.methods,
    ['workspace_info', 'workspace_choose', 'workspace_start', 'workspace_ready']);
  assert.deepEqual(DESKTOP_CAPABILITIES.updates.methods,
    ['update_status', 'update_check', 'update_download', 'update_install']);
  assert.deepEqual(DESKTOP_CAPABILITIES.openFolder.methods, ['workspace_open']);
  assert.equal(Object.isFrozen(DESKTOP_CAPABILITIES), true);
  assert.equal(Object.isFrozen(DESKTOP_CAPABILITIES.workspace.methods), true);
});

test('browser mode resolves every capability as unavailable without a desktop bridge', () => {
  const desktop = createDesktopBridge(desktopWindow());
  const capabilities = desktop.capabilities();

  assert.deepEqual(Object.keys(capabilities), ['workspace', 'updates', 'openFolder']);
  for (const name of Object.keys(capabilities)) {
    assert.equal(capabilities[name].available, false);
    assert.equal(capabilities[name].status, 'unavailable');
    assert.match(capabilities[name].reason, /桌面/);
  }
  assert.equal(desktop.has('workspace_info'), false);
});

test('desktop capabilities stay pending until pywebviewready even when methods already exist', () => {
  const desktop = createDesktopBridge(desktopWindow(desktopApi()));
  const capability = desktop.capability('workspace');

  assert.equal(capability.available, false);
  assert.equal(capability.status, 'pending');
  assert.match(capability.reason, /等待/);
  // The compatibility API intentionally retains its pre-step-4.1 behavior.
  assert.equal(desktop.has('workspace_info'), true);
});

test('a bridge injected after adapter creation moves from unavailable to pending to available', () => {
  const window = desktopWindow();
  const desktop = createDesktopBridge(window);
  assert.equal(desktop.capability('workspace').status, 'unavailable');

  window.pywebview = {api:desktopApi()};
  assert.equal(desktop.capability('workspace').status, 'pending');

  markReady(window);
  assert.equal(desktop.capability('workspace').status, 'available');
});

test('pywebviewready resolves complete desktop capabilities and notifies ready listeners', () => {
  const window = desktopWindow(desktopApi());
  const desktop = createDesktopBridge(window);
  let readyCalls = 0;
  desktop.onReady(() => { readyCalls++; });

  markReady(window);

  assert.equal(readyCalls, 1);
  for (const name of Object.keys(DESKTOP_CAPABILITIES)) {
    assert.deepEqual(desktop.capability(name), {name, available:true, status:'available', reason:''});
  }
});

test('partial bridges expose independent capabilities and exact missing methods', () => {
  const window = desktopWindow({
    workspace_open:async () => ({}),
    update_status:async () => ({state:'idle'}),
    workspace_choose:'not a function',
  });
  const desktop = createDesktopBridge(window);
  markReady(window);

  assert.equal(desktop.capability('openFolder').available, true);
  assert.deepEqual(desktop.capability('workspace'), {
    name:'workspace',
    available:false,
    status:'unavailable',
    reason:'当前桌面桥未提供所需功能。',
    missingMethods:['workspace_info', 'workspace_choose', 'workspace_start', 'workspace_ready'],
  });
  assert.deepEqual(desktop.capability('updates').missingMethods,
    ['update_check', 'update_download', 'update_install']);
});

test('a ready event without an API never marks desktop capabilities available', () => {
  const window = desktopWindow();
  const desktop = createDesktopBridge(window);
  markReady(window);

  for (const name of Object.keys(DESKTOP_CAPABILITIES)) {
    const capability = desktop.capability(name);
    assert.equal(capability.available, false);
    assert.equal(capability.status, 'unavailable');
    assert.match(capability.reason, /桌面桥/);
    assert.equal(capability.missingMethods.length, DESKTOP_CAPABILITIES[name].methods.length);
  }
});

test('unknown capability names fail closed with an explicit reason', () => {
  const desktop = createDesktopBridge(desktopWindow(desktopApi()));
  assert.deepEqual(desktop.capability('unknown'), {
    name:'unknown', available:false, status:'unavailable', reason:'未知的桌面能力。',
  });
});

test('legacy has and call continue to address bridge methods directly', async () => {
  const api = desktopApi();
  const desktop = createDesktopBridge(desktopWindow(api));

  assert.equal(desktop.has('workspace_ready'), true);
  assert.equal(desktop.has('missing'), false);
  assert.deepEqual(await desktop.call('workspace_ready'), {method:'workspace_ready'});
});

test('semantic workspace methods invoke their native bridge methods after readiness', async () => {
  const calls = [];
  const results = {
    workspace_info:{path:'fixture/library'},
    workspace_open:{},
    workspace_choose:{target:'fixture/new', bytes:1024, files:1, free:2048},
    workspace_start:{},
    workspace_ready:{},
  };
  const api = Object.fromEntries(Object.entries(results).map(([method, result]) => [method, async () => {
    calls.push(method);
    return result;
  }]));
  const window = desktopWindow(api);
  const desktop = createDesktopBridge(window);
  markReady(window);

  assert.deepEqual(await desktop.workspaceInfo(), results.workspace_info);
  assert.deepEqual(await desktop.openWorkspaceFolder(), {});
  assert.deepEqual(await desktop.chooseWorkspace(), results.workspace_choose);
  assert.deepEqual(await desktop.startWorkspaceMigration(), {});
  assert.deepEqual(await desktop.confirmWorkspaceStarted(), {});
  assert.deepEqual(calls, Object.keys(results));
});

test('workspace capability failures return errors without invoking a partial native bridge', async () => {
  let infoCalls = 0;
  let openCalls = 0;
  const window = desktopWindow({
    workspace_info:async () => { infoCalls++; return {path:'fixture/library'}; },
    workspace_open:async () => { openCalls++; return {}; },
  });
  const desktop = createDesktopBridge(window);
  markReady(window);

  assert.equal((await desktop.workspaceInfo()).error, '请在 Windows 桌面版管理工作区。');
  assert.equal((await desktop.chooseWorkspace()).error, '请在 Windows 桌面版管理工作区。');
  assert.equal((await desktop.startWorkspaceMigration()).error, '请在 Windows 桌面版管理工作区。');
  assert.equal((await desktop.confirmWorkspaceStarted()).error, '请在 Windows 桌面版管理工作区。');
  assert.equal(infoCalls, 0);
  assert.deepEqual(await desktop.openWorkspaceFolder(), {});
  assert.equal(openCalls, 1);
});

test('browser and pending workspace capabilities fail closed with a readable error', async () => {
  const browser = createDesktopBridge(desktopWindow());
  assert.equal((await browser.workspaceInfo()).error, '请在 Windows 桌面版管理工作区。');
  assert.match((await browser.openWorkspaceFolder()).error, /桌面/);

  const window = desktopWindow(desktopApi());
  const desktop = createDesktopBridge(window);
  assert.equal((await desktop.workspaceInfo()).error, '正在等待桌面桥就绪…');
  assert.equal((await desktop.confirmWorkspaceStarted()).error, '正在等待桌面桥就绪…');
});

test('semantic workspace methods normalize thrown exceptions without leaking details', async () => {
  const window = desktopWindow({
    ...desktopApi(),
    workspace_info:async () => { throw new Error('C:\\Users\\dell\\library\\library.db is locked'); },
    workspace_choose:async () => { throw 'not an Error'; },
    workspace_open:async () => undefined,
  });
  const desktop = createDesktopBridge(window);
  markReady(window);

  assert.deepEqual(await desktop.workspaceInfo(), {error:'工作区操作失败，请重试。'});
  assert.deepEqual(await desktop.chooseWorkspace(), {error:'工作区操作失败，请重试。'});
  assert.deepEqual(await desktop.openWorkspaceFolder(), {});
});

test('expected native bridge errors remain structured user-facing results', async () => {
  const window = desktopWindow({
    ...desktopApi(),
    workspace_info:async () => ({error:'工作区正在清理，请稍后重试。'}),
    update_install:async () => ({error:'请先完成工作区迁移。'}),
  });
  const desktop = createDesktopBridge(window);
  markReady(window);

  assert.deepEqual(await desktop.workspaceInfo(), {error:'工作区正在清理，请稍后重试。'});
  assert.deepEqual(await desktop.installUpdate(), {error:'请先完成工作区迁移。'});
});

test('semantic update methods invoke their native bridge methods after readiness', async () => {
  const calls = [];
  const results = {
    update_status:{version:'1.0.0', state:'idle'},
    update_check:{version:'1.0.0', state:'available', latest:'1.1.0'},
    update_download:{version:'1.0.0', state:'downloading', size:1024, received:512},
    update_install:{},
  };
  const api = Object.fromEntries(Object.entries(results).map(([method, result]) => [method, async () => {
    calls.push(method);
    return result;
  }]));
  const window = desktopWindow(api);
  const readyDesktop = createDesktopBridge(window);
  markReady(window);
  assert.deepEqual(await readyDesktop.updateStatus(), results.update_status);
  assert.deepEqual(await readyDesktop.checkForUpdates(), results.update_check);
  assert.deepEqual(await readyDesktop.downloadUpdate(), results.update_download);
  assert.deepEqual(await readyDesktop.installUpdate(), {});
  assert.deepEqual(calls, Object.keys(results));
});

test('browser and pending update capabilities fail closed with the desktop-only message', async () => {
  const browser = createDesktopBridge(desktopWindow());
  for (const method of ['updateStatus', 'checkForUpdates', 'downloadUpdate', 'installUpdate']) {
    assert.deepEqual(await browser[method](), {error:'仅桌面安装版提供。'});
  }

  const window = desktopWindow(desktopApi());
  const desktop = createDesktopBridge(window);
  for (const method of ['updateStatus', 'checkForUpdates', 'downloadUpdate', 'installUpdate']) {
    assert.deepEqual(await desktop[method](), {error:'正在等待桌面桥就绪…'});
  }
});

test('update capability failures never invoke a partial native bridge', async () => {
  let calls = 0;
  const window = desktopWindow({update_status:async () => { calls++; return {state:'idle'}; }});
  const desktop = createDesktopBridge(window);
  markReady(window);

  for (const method of ['updateStatus', 'checkForUpdates', 'downloadUpdate', 'installUpdate']) {
    assert.deepEqual(await desktop[method](), {error:'仅桌面安装版提供。'});
  }
  assert.equal(calls, 0);
});

test('semantic update methods normalize thrown exceptions and empty native results', async () => {
  const window = desktopWindow({
    ...desktopApi(),
    update_status:async () => { throw new Error('/internal/updater/installer.exe failed'); },
    update_check:async () => { throw 'not an Error'; },
    update_install:async () => undefined,
  });
  const desktop = createDesktopBridge(window);
  markReady(window);

  assert.deepEqual(await desktop.updateStatus(), {error:'无法读取更新状态，请重试。'});
  assert.deepEqual(await desktop.checkForUpdates(), {error:'检查更新失败，请重试。'});
  assert.deepEqual(await desktop.installUpdate(), {});
});
