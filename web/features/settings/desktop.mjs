export function createDesktopBridge(window) {
  const api = () => window.pywebview?.api;
  return {
    has:method => typeof api()?.[method] === 'function',
    call:async method => api()[method](),
    onReady:listener => window.addEventListener('pywebviewready', listener),
    onWorkspaceUpdated:listener => window.addEventListener('colophon-workspace-updated', listener),
  };
}
