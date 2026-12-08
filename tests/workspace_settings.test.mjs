import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopBridge} from '../web/features/settings/desktop.mjs';
import {createWorkspaceSettings} from '../web/features/settings/workspace.mjs';

function settingsRoot() {
  const section = {
    innerHTML:'',
    setAttribute() {},
    querySelector() { return null; },
  };
  const listeners = {};
  return {
    section,
    click(action) { listeners.click?.({target:{closest:() => ({dataset:{act:action}})}}); },
    root:{querySelector:selector => selector === '#settings-workspace' ? section : null,
      addEventListener(type, listener) { listeners[type] = listener; }},
  };
}

function desktopWindow(api) {
  const window = new EventTarget();
  if (api) window.pywebview = {api};
  return window;
}

const workspaceApi = {
  workspace_info:async () => ({path:'fixture/library'}),
  workspace_open:async () => ({}),
  workspace_choose:async () => ({}),
  workspace_start:async () => ({}),
  workspace_ready:async () => ({}),
};

test('browser workspace settings show explained disabled controls without querying the bridge', async () => {
  const {root, section} = settingsRoot();
  let calls = 0;
  const desktop = createDesktopBridge(desktopWindow());
  desktop.workspaceInfo = async () => { calls++; return {}; };
  const workspace = createWorkspaceSettings({root, desktop, escapeHTML:value => value});

  await workspace.refresh();

  assert.match(section.innerHTML, /仅桌面安装版提供。/);
  assert.match(section.innerHTML, /Windows 桌面版/);
  assert.match(section.innerHTML, /data-act="workspace-open" disabled/);
  assert.match(section.innerHTML, /data-act="workspace-choose" disabled/);
  assert.equal(calls, 0);
});

test('pending workspace settings render a loading state until the bridge becomes ready', async () => {
  const {root, section} = settingsRoot();
  const window = desktopWindow(workspaceApi);
  const desktop = createDesktopBridge(window);
  const workspace = createWorkspaceSettings({root, desktop, escapeHTML:value => value});

  await workspace.refresh();
  assert.match(section.innerHTML, /正在等待桌面桥就绪/);
  assert.match(section.innerHTML, /data-act="workspace-choose" disabled/);

  window.dispatchEvent(new Event('pywebviewready'));
  await workspace.refresh();
  assert.match(section.innerHTML, /fixture\/library/);
  assert.match(section.innerHTML, /data-act="workspace-choose">/);
});

test('openFolder stays actionable when the rest of the workspace bridge is unavailable', async () => {
  const {root, section, click} = settingsRoot();
  let openCalls = 0;
  const window = desktopWindow({workspace_open:async () => { openCalls++; return {}; }});
  const desktop = createDesktopBridge(window);
  window.dispatchEvent(new Event('pywebviewready'));
  const workspace = createWorkspaceSettings({root, desktop, escapeHTML:value => value});

  await workspace.refresh();
  assert.match(section.innerHTML, /data-act="workspace-open">打开文件夹/);
  assert.match(section.innerHTML, /data-act="workspace-choose" disabled/);

  click('workspace-open');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(openCalls, 1);
});

test('partial desktop bridges render workspace controls and openFolder independently', async () => {
  const {root, section} = settingsRoot();
  const window = desktopWindow(workspaceApi);
  delete window.pywebview.api.workspace_open;
  const desktop = createDesktopBridge(window);
  window.dispatchEvent(new Event('pywebviewready'));
  const workspace = createWorkspaceSettings({root, desktop, escapeHTML:value => value});

  await workspace.refresh();

  assert.match(section.innerHTML, /fixture\/library/);
  assert.match(section.innerHTML, /data-act="workspace-open" disabled title="当前桌面桥未提供所需功能。"/);
  assert.match(section.innerHTML, /data-act="workspace-choose">/);
});
