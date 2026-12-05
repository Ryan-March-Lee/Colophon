const SESSION_KEY = 'colophon:import-notice';
const IMPORTED_KEY = 'colophon:has-imported';

function availableStorage(target, key) {
  try { return target?.[key]; } catch (error) { return undefined; }
}

function safeStorage(storage, fallback) {
  return {
    getItem(key) {
      try { return storage?.getItem(key) ?? fallback.get(key) ?? null; }
      catch (error) { return fallback.get(key) ?? null; }
    },
    setItem(key, value) {
      fallback.set(key, value);
      try { storage?.setItem(key, value); } catch (error) { /* Storage is optional. */ }
    },
    removeItem(key) {
      fallback.delete(key);
      try { storage?.removeItem(key); } catch (error) { /* Storage is optional. */ }
    },
  };
}

export function createImportNotice({root, getPendingCounts, isOrganizing, openOrganize, openImport,
  escapeHTML:esc, storageWindow, sessionStorage, localStorage, onDismiss}) {
  const browserStorage = storageWindow ?? (typeof window === 'undefined' ? null : window);
  const sessionMemory = new Map();
  const localMemory = new Map();
  const session = safeStorage(sessionStorage ?? availableStorage(browserStorage, 'sessionStorage'), sessionMemory);
  const local = safeStorage(localStorage ?? availableStorage(browserStorage, 'localStorage'), localMemory);
  let current = null;

  function read() {
    if (current) return current;
    try {
      const saved = JSON.parse(session.getItem(SESSION_KEY) || 'null');
      if (saved && Number.isFinite(saved.imported) && saved.imported > 0) current = saved;
    } catch (error) { /* Ignore malformed or unavailable storage. */ }
    return current;
  }

  function persist() {
    if (current) session.setItem(SESSION_KEY, JSON.stringify(current));
    else session.removeItem(SESSION_KEY);
  }

  function clear() {
    current = null;
    persist();
    root.hidden = true;
    root.replaceChildren();
  }

  function visible() {
    return Boolean(read() && !isOrganizing() && getPendingCounts().total > 0);
  }

  function render() {
    const counts = getPendingCounts();
    if (isOrganizing()) { root.hidden = true; root.replaceChildren(); return; }
    if (counts.total === 0) { clear(); return; }
    const data = read();
    if (!data) { root.hidden = true; root.replaceChildren(); return; }
    const first = Boolean(data.first);
    root.innerHTML = '<div class="import-notice-main">' +
      '<strong>已导入 ' + esc(data.imported) + ' 篇文献，书库还有 ' + counts.total + ' 篇待整理</strong>' +
      '<span class="import-notice-counts">待补全 ' + counts.review + ' · 未打标 ' + counts.untagged + '</span>' +
      (first ? '<span class="import-notice-help">补全信息并添加标签后，就能按主题检索。</span>' : '') +
      '</div><div class="import-notice-actions">' +
      '<button type="button" class="btn primary" data-act="import-start-organize">开始整理</button>' +
      '<button type="button" class="btn" data-act="import-continue">继续导入</button>' +
      '<button type="button" class="linkbtn" data-act="import-dismiss">暂不整理</button></div>';
    root.hidden = false;
  }

  function sync() { render(); }

  function show(data) {
    if (!data || !(data.imported > 0)) return false;
    const first = !local.getItem(IMPORTED_KEY);
    local.setItem(IMPORTED_KEY, '1');
    if (!getPendingCounts().total) return false;
    current = {imported:data.imported, first};
    persist();
    render();
    return true;
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if (!button || !root.contains(button)) return;
    event.stopPropagation();
    if (button.dataset.act === 'import-start-organize') openOrganize();
    else if (button.dataset.act === 'import-continue') openImport(button);
    else if (button.dataset.act === 'import-dismiss') {
      clear();
      onDismiss?.();
    }
  });

  return Object.freeze({show, sync, clear, visible});
}
