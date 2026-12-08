export const DESKTOP_CAPABILITIES = Object.freeze({
  workspace:Object.freeze({
    label:'工作区管理',
    methods:Object.freeze(['workspace_info', 'workspace_choose', 'workspace_start', 'workspace_ready']),
  }),
  updates:Object.freeze({
    label:'应用更新',
    methods:Object.freeze(['update_status', 'update_check', 'update_download', 'update_install']),
  }),
  openFolder:Object.freeze({
    label:'打开书库文件夹',
    methods:Object.freeze(['workspace_open']),
  }),
});

export function createDesktopBridge(window) {
  const api = () => window.pywebview?.api;
  let desktopReady = false;
  window.addEventListener('pywebviewready', () => { desktopReady = true; });

  function capability(name) {
    const definition = DESKTOP_CAPABILITIES[name];
    if (!definition) return {name, available:false, status:'unavailable', reason:'未知的桌面能力。'};
    if (!desktopReady) {
      if (!window.pywebview) {
        return {name, available:false, status:'unavailable', reason:'仅桌面安装版提供。'};
      }
      return {name, available:false, status:'pending', reason:'正在等待桌面桥就绪…'};
    }
    const missingMethods = definition.methods.filter(method => typeof api()?.[method] !== 'function');
    if (missingMethods.length) {
      return {name, available:false, status:'unavailable', reason:'当前桌面桥未提供所需功能。', missingMethods};
    }
    return {name, available:true, status:'available', reason:''};
  }

  async function callCapability(name, method, unavailableMessage, errorMessage = '桌面操作失败，请重试。') {
    const state = capability(name);
    if (!state.available) return {error:state.status === 'pending' ? state.reason : unavailableMessage || state.reason};
    try {
      const result = await api()[method]();
      return result && typeof result === 'object' ? result : {};
    } catch {
      // Expected bridge failures arrive as {error}. Unexpected exceptions may
      // contain internal details or local paths, so expose only a stable hint.
      return {error:errorMessage};
    }
  }

  return {
    // Compatibility entry points for callers not migrated to capability descriptors yet.
    has:method => typeof api()?.[method] === 'function',
    call:async method => api()[method](),
    workspaceInfo:() => callCapability('workspace', 'workspace_info', '请在 Windows 桌面版管理工作区。', '工作区操作失败，请重试。'),
    openWorkspaceFolder:() => callCapability('openFolder', 'workspace_open', undefined, '工作区操作失败，请重试。'),
    chooseWorkspace:() => callCapability('workspace', 'workspace_choose', '请在 Windows 桌面版管理工作区。', '工作区操作失败，请重试。'),
    startWorkspaceMigration:() => callCapability('workspace', 'workspace_start', '请在 Windows 桌面版管理工作区。', '工作区操作失败，请重试。'),
    confirmWorkspaceStarted:() => callCapability('workspace', 'workspace_ready', '请在 Windows 桌面版管理工作区。', '工作区操作失败，请重试。'),
    updateStatus:() => callCapability('updates', 'update_status', '仅桌面安装版提供。', '无法读取更新状态，请重试。'),
    checkForUpdates:() => callCapability('updates', 'update_check', '仅桌面安装版提供。', '检查更新失败，请重试。'),
    downloadUpdate:() => callCapability('updates', 'update_download', '仅桌面安装版提供。', '下载更新失败，请重试。'),
    installUpdate:() => callCapability('updates', 'update_install', '仅桌面安装版提供。', '安装更新失败，请重试。'),
    capability,
    capabilities:() => Object.fromEntries(Object.keys(DESKTOP_CAPABILITIES).map(name => [name, capability(name)])),
    onReady:listener => window.addEventListener('pywebviewready', listener),
    onWorkspaceUpdated:listener => window.addEventListener('colophon-workspace-updated', listener),
  };
}
