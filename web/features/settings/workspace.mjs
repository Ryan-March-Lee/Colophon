export function createWorkspaceSettings({root, desktop, escapeHTML:esc, exit}) {
  const $ = selector => root.querySelector(selector);
  let workspaceInfo = null;
  let workspaceTarget = null;
  let workspaceMessage = '';
  let workspaceBusy = false;
  let revision = 0;

  function workspaceSize(bytes){
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let unit = 0;
    while(bytes >= 1024 && unit < units.length - 1){ bytes /= 1024; unit++; }
    return bytes.toLocaleString(undefined, {maximumFractionDigits:1}) + ' ' + units[unit];
  }

  function renderWorkspaceSettings(){
    const section = $('#settings-workspace');
    if(!section) return;
    const info = workspaceInfo;
    const target = workspaceTarget;
    const disabled = workspaceBusy ? ' disabled' : '';
    const workspaceCapability = desktop.capability('workspace');
    const openFolderCapability = desktop.capability('openFolder');
    if (!workspaceCapability.available) {
      const pending = workspaceCapability.status === 'pending';
      const message = pending ? workspaceCapability.reason :
        workspaceCapability.reason + '请在 Windows 桌面版管理工作区。';
      section.setAttribute('aria-busy', String(pending));
      const openDisabled = !openFolderCapability.available;
      section.innerHTML = '<h4>工作区</h4>' +
        '<p class="settings-sub" role="status">' + esc(message) + '</p>' +
        '<div class="metafoot workspace-settings-actions">' +
        '<button class="btn" data-act="workspace-open"' +
        (openDisabled ? ' disabled title="' + esc(openFolderCapability.reason) + '"' : '') + '>打开文件夹</button>' +
        '<button class="btn primary" data-act="workspace-choose" disabled>更改工作区…</button></div>';
      return;
    }
    section.setAttribute('aria-busy', 'false');
    section.innerHTML = '<h4>工作区</h4>' + (info?.path ?
      '<dl class="workspace-settings-paths"><dt>当前位置</dt><dd>' + esc(info.path) + '</dd>' +
      (target ? '<dt>新位置</dt><dd>' + esc(target.target) + '</dd><dt>待复制</dt><dd>' +
        esc(workspaceSize(target.bytes)) + ' · ' + target.files + ' 个文件</dd><dt>目标磁盘剩余</dt><dd>' +
        esc(workspaceSize(target.free)) + '</dd>' : '') + '</dl>' +
      '<div class="metafoot workspace-settings-actions"><button class="btn" data-act="workspace-open"' +
        (openFolderCapability.available ? '' : ' disabled title="' + esc(openFolderCapability.reason) + '"') + disabled + '>打开文件夹</button>' +
      '<button class="btn' + (target ? '' : ' primary') + '" data-act="workspace-choose"' +
        (info.disabled ? ' disabled' : disabled) + '>' + (target ? '重新选择…' : '更改工作区…') + '</button></div>' : '') +
      (target ? '<p class="setnote">应用将暂停使用书库，迁移完成后自动打开新位置。确认新书库可用后，将清理旧副本。</p>' +
        '<div class="metafoot"><button class="btn" data-act="workspace-cancel"' + disabled + '>取消</button>' +
        '<button class="btn primary" data-act="workspace-start"' + disabled + '>确认迁移</button></div>' : '') +
      '<p class="settings-sub" role="status" tabindex="-1">' + esc(workspaceMessage || info?.notice || info?.disabled || (!info ? '正在读取工作区…' : '')) + '</p>';
  }

  async function loadWorkspaceSettings(){
    if(!$('#settings-workspace')) return;
    const sequence = ++revision;
    renderWorkspaceSettings();
    if (!desktop.capability('workspace').available) return;
    try{
      const info = await desktop.workspaceInfo();
      if(sequence !== revision) return;
      workspaceInfo = info.error ? {disabled:info.error} : info;
    }catch(err){
      if(sequence !== revision) return;
      workspaceInfo = {disabled:'无法读取工作区设置。'};
    }
    renderWorkspaceSettings();
  }

  async function workspaceAction(action){
    if(workspaceBusy) return;
    if(action === 'open' ? !desktop.capability('openFolder').available : !desktop.capability('workspace').available) return;
    workspaceMessage = '';
    if(action === 'cancel'){
      workspaceTarget = null;
      renderWorkspaceSettings();
      $('.settings-content [data-act="workspace-choose"]')?.focus();
      return;
    }
    if(action === 'choose') workspaceTarget = null;
    workspaceBusy = true;
    if(action === 'start') workspaceMessage = '正在保存更改并准备迁移…';
    renderWorkspaceSettings();
    if(action === 'start') $('#settings-workspace [role="status"]')?.focus({preventScroll:true});
    try{
      const actions = {
        open:desktop.openWorkspaceFolder,
        choose:desktop.chooseWorkspace,
        start:desktop.startWorkspaceMigration,
      };
      const call = () => actions[action]();
      const result = action === 'start' ? await exit(call) : await call();
      if(result.error) workspaceMessage = result.error;
      else if(action === 'choose' && result.target) workspaceTarget = result;
    }catch(err){
      workspaceMessage = err.message || '工作区操作失败，请重试。';
    }finally{
      workspaceBusy = false;
      renderWorkspaceSettings();
      $('#settings-workspace:not([hidden]) [data-act="workspace-' + (action === 'choose' && workspaceTarget ? 'start' : action) + '"]')?.focus();
    }
  }

  root.addEventListener('click', event => {
    const action = event.target.closest('#settings-workspace [data-act]')?.dataset.act;
    if(['workspace-open', 'workspace-choose', 'workspace-start', 'workspace-cancel'].includes(action)) workspaceAction(action.slice(10));
  });

  return {refresh:loadWorkspaceSettings, show:section => {
    renderWorkspaceSettings();
    if(desktop.capability('workspace').available && !workspaceInfo) loadWorkspaceSettings();
  }};
}
