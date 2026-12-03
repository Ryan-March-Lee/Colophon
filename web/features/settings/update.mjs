export function createUpdateSettings({root, desktop, flushPendingWrites}) {
  let updateInfo = null;
  let updateTimer;
  let updateBusy = false;
  let updateInstalling = false;
  let updateMessage = '';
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
    const section = root.querySelector('#settings-update');
    if (!section || section.hidden) return;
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

    version.textContent = info?.version || '—';
    latestLabel.hidden = latest.hidden = !info?.latest;
    latest.textContent = info?.latest || '';
    button.hidden = !phase || phase === 'disabled';
    button.disabled = updateBusy || ['checking', 'downloading', 'installing'].includes(phase);
    button.dataset.updateAction = phase === 'available' ? 'download' : phase === 'ready' ? 'install' : 'check';
    const labels = {checking: '正在检查…', downloading: '正在下载…', installing: '正在关闭…',
      available: info?.error ? '重新下载' : '下载更新', ready: '重启并更新'};
    button.textContent = labels[phase] || '检查更新';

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
    status.textContent = updateMessage || info?.error || info?.disabled || messages[phase] || '';
    notes.hidden = !info?.notes;
    notes.querySelector('div').textContent = info?.notes || '';
  }

  async function refreshStatus() {
    clearTimeout(updateTimer);
    const section = root.querySelector('#settings-update');
    if (!section || section.hidden || updateBusy) return;
    const request = ++updateRequest;
    try {
      const info = desktop.has('update_status') ? await desktop.call('update_status') :
        {state: 'disabled', version: '开发版 / 浏览器', disabled: '应用内更新仅在 Windows 安装版中提供。'};
      if (request !== updateRequest) return;
      if (info.error && !info.state) throw new Error(info.error);
      updateInfo = info;
    } catch (error) {
      if (request !== updateRequest) return;
      updateMessage = '无法读取更新状态，请重新打开设置。';
    }
    render();
    if (['checking', 'downloading'].includes(updateInfo?.state)) {
      updateTimer = setTimeout(refreshStatus, 500);
    }
  }

  async function handleAction(action) {
    if (updateBusy) return;
    ++updateRequest;
    updateBusy = true;
    updateInstalling = action === 'install';
    updateMessage = updateInstalling ? '正在保存更改并准备重启…' : '';
    render();
    try {
      if (updateInstalling) {
        try {
          await flushPendingWrites();
        } catch (error) {
          throw new Error('仍有更改未保存，请重试。应用未退出。');
        }
      }
      const result = await desktop.call('update_' + action);
      if (result.error && !result.state) throw new Error(result.error);
      if (result.state) updateInfo = result;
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

  return Object.freeze({
    handleAction,
    isInstalling: () => updateInstalling,
    refreshStatus,
    show() { render(); refreshStatus(); },
    suspend() { clearTimeout(updateTimer); ++updateRequest; },
  });
}
