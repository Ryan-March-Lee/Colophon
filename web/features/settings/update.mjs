const INITIAL_CHECK_DELAY = 3000;
const CHECK_INTERVAL = 60 * 60 * 1000;
const CHECKABLE_STATES = ['idle', 'current', 'available', 'check-error'];

export function createUpdateSettings({root, desktop, exit, notice, onDefer}) {
  let updateInfo = null;
  let updateTimer;
  let backgroundStarted = false;
  let lastCheckAt = -Infinity;
  let deferredVersion;
  let updateBusy = false;
  let updateInstalling = false;
  let updateMessage = '';
  let statusError = '';
  let updateRequest = 0;

  function sizeLabel(bytes) {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
      bytes /= 1024;
      unit++;
    }
    return bytes.toLocaleString(undefined, {maximumFractionDigits: 1}) + ' ' + units[unit];
  }

  function render() {
    if (notice) {
      const version = updateInfo?.state === 'available' && updateInfo.latest;
      notice.hidden = !version || version === deferredVersion;
      if (!notice.hidden) {
        const title = notice.querySelector('[role="status"]');
        const text = 'Colophon ' + version + ' 可更新';
        if (title.textContent !== text) title.textContent = text;
      }
    }
    const section = root.querySelector('#settings-update');
    if (!section || section.hidden) return;
    const capability = desktop.capability('updates');
    const capabilityUnavailable = !capability.available;
    const capabilityPending = capability.status === 'pending';
    section.setAttribute('aria-busy', String(capabilityPending || (!capabilityUnavailable && !updateInfo)));
    if (!section.hasChildNodes()) {
      section.innerHTML = '<h4>关于与更新</h4><dl class="workspace-settings-paths">' +
        '<dt>当前版本</dt><dd id="update-version"></dd><dt id="update-latest-label">可用版本</dt><dd id="update-latest"></dd></dl>' +
        '<div class="metafoot workspace-settings-actions"><button class="btn primary" data-act="software-update" id="update-action"></button></div>' +
        '<div id="update-progress" hidden><progress max="100" value="0" aria-label="下载进度"></progress><span></span></div>' +
        '<p class="settings-sub" id="update-status" role="status"></p>' +
        '<div id="update-notes" hidden><h5>更新说明</h5><div></div></div>';
    }

    const info = updateInfo;
    const phase = info?.state;
    const version = section.querySelector('#update-version');
    const latestLabel = section.querySelector('#update-latest-label');
    const latest = section.querySelector('#update-latest');
    const button = section.querySelector('#update-action');
    const progress = section.querySelector('#update-progress');
    const status = section.querySelector('#update-status');
    const notes = section.querySelector('#update-notes');

    version.textContent = info?.version || (capabilityUnavailable ? '开发版 / 浏览器' : '—');
    latestLabel.hidden = latest.hidden = !info?.latest;
    latest.textContent = info?.latest || '';
    button.hidden = !capabilityUnavailable && (!phase || phase === 'disabled');
    button.disabled = capabilityUnavailable || updateBusy || ['checking', 'downloading', 'installing'].includes(phase);
    button.dataset.updateAction = phase === 'available' ? 'download' : phase === 'ready' ? 'install' : 'check';
    const labels = {checking: '正在检查…', downloading: '正在下载…', installing: '正在关闭…',
      available: info?.error ? '重新下载' : '下载更新', ready: '重启并更新'};
    button.textContent = capabilityPending ? '正在等待桌面桥…' : labels[phase] || '检查更新';

    progress.hidden = phase !== 'downloading';
    if (!progress.hidden) {
      const percent = info.size > 0 ? Math.min(100, Math.floor(info.received * 100 / info.size)) : 0;
      progress.querySelector('progress').value = percent;
      progress.querySelector('span').textContent = percent + '% · ' + sizeLabel(info.received) + ' / ' + sizeLabel(info.size);
    }

    const messages = {current: '已是最新正式版。',
      available: info?.size ? '安装包大小：' + sizeLabel(info.size) : '',
      ready: '下载完成，可以继续工作，稍后再重启更新。',
      downloading: '下载时可继续使用 Colophon。'};
    status.textContent = capabilityUnavailable ? capability.reason :
      updateMessage || statusError || info?.error || info?.disabled || messages[phase] || (!phase ? '正在读取更新状态…' : '');
    notes.hidden = !info?.notes;
    notes.querySelector('div').textContent = info?.notes || '';
  }

  async function refreshStatus() {
    clearTimeout(updateTimer);
    if (updateBusy) return;
    const request = ++updateRequest;
    const capability = desktop.capability('updates');
    if (!capability.available) {
      updateInfo = capability.status === 'pending' ? null :
        {state:'disabled', version:updateInfo?.version || '开发版 / 浏览器', disabled:capability.reason};
      statusError = '';
      render();
      return;
    }
    try {
      const info = await desktop.updateStatus();
      if (request !== updateRequest) return;
      if (info.error && !info.state) throw new Error(info.error);
      updateInfo = info;
      statusError = '';
    } catch (error) {
      if (request !== updateRequest) return;
      statusError = '无法读取更新状态，请重新打开设置。';
    }
    render();
    if (['checking', 'downloading'].includes(updateInfo?.state)) {
      updateTimer = setTimeout(refreshStatus, 500);
    }
  }

  async function checkInBackground() {
    if (updateInfo?.state === 'disabled') return;
    const remaining = CHECK_INTERVAL - (Date.now() - lastCheckAt);
    if (remaining > 0) {
      setTimeout(checkInBackground, remaining);
      return;
    }
    await refreshStatus();
    if (!statusError && CHECKABLE_STATES.includes(updateInfo?.state)) await handleAction('check');
    if (updateInfo?.state !== 'disabled') setTimeout(checkInBackground, CHECK_INTERVAL);
  }

  function startBackgroundChecks() {
    if (backgroundStarted || !desktop.capability('updates').available) return;
    backgroundStarted = true;
    setTimeout(checkInBackground, INITIAL_CHECK_DELAY);
  }

  async function handleAction(action) {
    if (updateBusy || !desktop.capability('updates').available) {
      render();
      return;
    }
    ++updateRequest;
    updateBusy = true;
    if (action === 'check') lastCheckAt = Date.now();
    updateInstalling = action === 'install';
    updateMessage = updateInstalling ? '正在保存更改并准备重启…' : '';
    render();
    try {
      const actions = {check:desktop.checkForUpdates, download:desktop.downloadUpdate, install:desktop.installUpdate};
      const call = () => actions[action]();
      const result = updateInstalling ? await exit(call) : await call();
      if (result.error && !result.state) throw new Error(result.error);
      if (result.state) updateInfo = result;
      updateMessage = '';
    } catch (error) {
      updateMessage = error.message || '更新操作失败，请重试。';
    } finally {
      updateBusy = false;
      updateInstalling = false;
      render();
      refreshStatus();
    }
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('#settings-update [data-act="software-update"]');
    if (button) handleAction(button.dataset.updateAction);
  });
  notice?.querySelector('[data-act="defer-update"]').addEventListener('click', () => {
    deferredVersion = updateInfo?.latest;
    render();
    onDefer?.();
  });

  return Object.freeze({
    handleAction,
    isInstalling: () => updateInstalling,
    refreshStatus,
    startBackgroundChecks,
    show() { render(); refreshStatus(); },
  });
}
