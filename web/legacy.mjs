/* ============================================================
   数据：全部从 /api/items 读取；连不上就显示重连提示，没有演示数据
   ============================================================ */
import {settingsIcon} from './features/settings/panel.mjs';
let library;
let searchModel;
let searchWorkspace;
let detail;
let reader;
let listQuestions;
let readerQuestions;
let management;


/* ============================================================
   工具
   ============================================================ */
const $  = (s, el=document) => el.querySelector(s);
const $$ = (s, el=document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nestedModal = () => $('dialog.modal-card[open]');
const state = {
  modalOpen:false,
  modalMode:null,
};
let managementPanel = null;

export function setManagement(controllers){ management = controllers; }
export function setReader(controller){ reader = controller; }

export function managementOptions(){
  return {
    escapeHTML:esc, notify:toast, refreshPapers, renderLibrary:renderAll,
    focusWorkspaceTitle,
    dialog:{
      root:$('#modal'),
      isOpen:panel => state.modalMode === 'management' && managementPanel === panel,
      open(panel){
        if(managementPanel !== panel) $('#modal').replaceChildren();
        managementPanel = panel;
        state.modalMode = 'management';
        state.modalOpen = true;
        renderModal();
      },
      close(panel){
        if(managementPanel !== panel) return;
        managementPanel = null;
        state.modalMode = null;
        state.modalOpen = false;
        renderModal();
      },
    },
    focusMetadata:(id, opener) => {
      const replacement = opener?.dataset.act === 'edit-meta' &&
        $('#papers [data-act="edit-meta"][data-id="' + CSS.escape(id) + '"]');
      const target = [opener, replacement].find(el => el?.isConnected && el.getClientRects().length && !el.closest('[inert]'));
      if(target) target.focus({preventScroll:true});
      else if(reader.isOpen()) $('#readerBody').focus({preventScroll:true});
      else if(detail.selectedId() === id) detail.focusMetadataAction(id);
      else focusWorkspaceTitle();
    },
    restoreSettingsFocus(opener){
      if(readerQuestions.isOpen()) readerQuestions.focus();
      else if(opener?.isConnected) opener.focus({preventScroll:true});
      else $('.topacts [data-act="open-settings"]')?.focus({preventScroll:true});
    },
    renderReader:() => { if(reader.isOpen()) reader.renderSidebar(); },
    renderReaderQuestions:() => { if(readerQuestions.isOpen()) readerQuestions.render(); },
  };
}
export function setSearchWorkspace(model, workspace){
  searchModel = model;
  searchWorkspace = workspace;
}

export function searchWorkspaceOptions(){
  return {
    escapeHTML:esc,
    notify:toast,
    hooks:{
      selectedId:() => detail.selectedId(),
      getBatchProgress:() => management.batch.progress(),
      getMetadataBusy:() => management.metadata.busyItem(),
      createGroup:opener => management.tags.createGroup(opener),
      fetchAllMissing:() => management.batch.run(),
      fetchMetadata:id => management.metadata.fetch(id),
      editMetadata:(id, opener) => management.metadata.edit(id, false, opener),
      onListRendered:() => detail.measure(true),
      isModalOpen:() => state.modalOpen,
      onFiltersToggle:syncWorkspaceFocus,
      onFilterChange(){
        detail.scrollToTop();
        renderAll();
      },
      beforeWorkspaceChange(){
        reader.close();
        detail.reset();
        listQuestions.close(false);
      },
      beforeQueueChange:() => detail.reset(),
      onScopeChange:renderAll,
    },
  };
}

export function setDetailPanel(panel){ detail = panel; }

export function detailPanelOptions(){
  return {
    overlay:sidebarOverlay,
    escapeHTML:esc,
    icon:settingsIcon,
    hooks:{
      onVisibilityChange:syncWorkspaceFocus,
      readerAction:() => searchWorkspace.readerAction(),
      focusWorkspaceTitle,
      notify:toast,
      openReader:(itemId, opener, tagging) => reader.open(itemId, opener, tagging),
      confirmDelete:openDeletePaperDialog,
      editMetadata:id => management.metadata.edit(id, true),
      refreshMetadata:id => management.metadata.preview(id),
    },
  };
}

let toastTimer = null;
function toast(msg){
  const t = $('#toast');
  t.innerHTML = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

let transferPanel = null;
let shareImport = null;
let shareExport = null;

export function setShareImport(service){ shareImport = service; }
export function setShareExport(service){ shareExport = service; }

function restoreTransferFocus(anchor){
  if(anchor?.isConnected) anchor.focus({preventScroll:true});
  if(document.activeElement === anchor) return;
  const action = anchor?.dataset.act === 'export-share' ? 'export-share' : 'import';
  $('header [data-act="' + action + '"]')?.focus({preventScroll:true});
}

export function transferOptions(){
  const isOpen = panel => state.modalOpen && state.modalMode === 'transfer' && transferPanel === panel;
  return {
    dialog:{
      root:$('#modal'),
      isOpen,
      open(panel){
        transferPanel = panel;
        state.modalOpen = true;
        state.modalMode = 'transfer';
        renderModal();
      },
      close(panel, anchor){
        if(!isOpen(panel)) return;
        transferPanel = null;
        state.modalOpen = false;
        state.modalMode = null;
        renderModal();
        restoreTransferFocus(anchor);
      },
    },
    escapeHTML:esc,
    isOnline:() => library.isOnline(),
    notify:message => toast(esc(message)),
    async refreshLibrary(){
      const focusedImport = document.activeElement?.matches('#papers [data-act="import"]') && document.activeElement;
      await refreshPapers();
      if(focusedImport && !focusedImport.isConnected && !state.modalOpen && document.activeElement === document.body){
        restoreTransferFocus(focusedImport);
      }
    },
  };
}

function renderModal(){
  const modal = $('#modal');
  $('#reader').inert = state.modalOpen;
  $('#library-sync').inert = state.modalOpen;
  modal.classList.toggle('open', state.modalOpen);
  if(!state.modalOpen){ modal.replaceChildren(); return; }
  if(state.modalMode === 'delete-paper') renderDeletePaperDialog();
  if(state.modalMode === 'management' && !nestedModal()){
    managementPanel.render();
  }
}


/* ============================================================
   交互
   ============================================================ */
const sidebarOverlay = window.matchMedia('(max-width:960px)');

function syncWorkspaceFocus(){
  $('.desk').inert = sidebarOverlay.matches && (detail.isOpen() || searchWorkspace.filtersOpen());
  $('#detail').inert = sidebarOverlay.matches && searchWorkspace.filtersOpen();
}
sidebarOverlay.addEventListener('change', event => {
  if(searchWorkspace.filtersOpen() && !event.matches) searchWorkspace.setFiltersOpen(false,false);
  syncWorkspaceFocus();
});

/* ---------- 写入：先本地生效，再落库 ---------- */

function setLibrary(store){
  library = store;
  library.subscribe(change => {
    if(change === 'groups') reader.syncGroups();
  });
}

function showSaveFailure(){
  toast('保存失败，改动只在本页');
}

function openDeletePaperDialog(paper){
  state.dialog = {kind:'delete-paper', itemId:paper.id, title:paper.title, hasFile:paper.hasFile};
  state.modalMode = 'delete-paper';
  state.modalOpen = true;
  renderModal();
  $('#app').inert = true;
}

function renderDeletePaperDialog(){
  const dialog = state.dialog;
  const modal = $('#modal');
  const focusedId = modal.contains(document.activeElement) ? document.activeElement.id : '';
  const disabled = dialog.busy ? ' disabled' : '';
  const impact = dialog.hasFile
    ? '将删除这条文献及书库中的 PDF 副本。此操作无法撤销，导入前的原文件不受影响。'
    : '将删除这条文献。此操作无法撤销。';
  modal.classList.add('open');
  modal.innerHTML = '<div class="modal-card delete-paper-card" role="alertdialog" tabindex="-1" aria-modal="true" aria-labelledby="deletePaperTitle" aria-describedby="deletePaperImpact">' +
    '<div class="mhead"><div><h3 id="deletePaperTitle">删除文献「' + esc(dialog.title || '未命名') + '」？</h3>' +
    '<p id="deletePaperImpact">' + impact + '</p></div></div>' +
    (dialog.message ? '<p class="delete-paper-error" role="alert">' + esc(dialog.message) + '</p>' : '') +
    '<div class="metafoot"><button class="btn" id="deletePaperCancel" data-act="dialog-cancel"' + disabled + '>取消</button>' +
      '<button class="btn primary delete-paper-confirm" id="deletePaperConfirm" data-act="dialog-confirm"' + disabled + '>' +
        (dialog.busy ? '删除中…' : '删除文献') + '</button></div></div>';
  const previous = focusedId && document.getElementById(focusedId);
  const focusTarget = dialog.busy ? $('.delete-paper-card', modal) :
    (previous && !previous.disabled ? previous : $('#deletePaperCancel'));
  focusTarget.focus({preventScroll:true});
}

async function deletePaper(dialog){
  if(dialog.busy) return;
  dialog.busy = true;
  dialog.message = '';
  renderModal();
  const id = dialog.itemId;
  let data;
  try{
    data = await library.deletePaper(id);
  }catch(err){
    dialog.message = err.message;
  }
  dialog.busy = false;
  if(dialog.message){
    renderModal();
    return;
  }

  if(reader.itemId() === id) reader.close();
  try{ localStorage.removeItem('colophon:pos:' + id); }catch(err){ /* 隐私模式 */ }
  closeDialog();
  renderAll();
  focusWorkspaceTitle();
  if(data.filesDeleted) toast('已删除文献及 PDF 副本');
  else toast(data.ok ? '已删除文献' : '这篇文献已不存在');
}

function closeDialog(){
  const dialog = state.dialog;
  if(dialog?.busy) return;
  if(dialog?.kind === 'delete-paper'){
    state.dialog = null;
    state.modalMode = null;
    state.modalOpen = false;
    renderModal();
    $('#app').inert = false;
    const selector = '.delete-paper-trigger[data-id="' + CSS.escape(dialog.itemId) + '"]';
    const trigger = [$('#detail ' + selector), $('#papers ' + selector)]
      .find(button => button && !button.disabled && button.getClientRects().length &&
        getComputedStyle(button).visibility !== 'hidden');
    if(trigger) trigger.focus({preventScroll:true});
    else focusWorkspaceTitle();
  }
}

function renderAll(){
  const ps = currentListPapers();
  reader.markNotesReconciled();
  const restoreDetailFocus = detail.reconcile(ps);
  listQuestions.syncScope(ps);
  searchWorkspace.render(ps);
  listQuestions.render();
  detail.render();
  if(restoreDetailFocus && !state.modalOpen) focusWorkspaceTitle();
  if(state.modalOpen) renderModal();
}

function currentListPapers(){
  return searchModel.matched();
}

function focusWorkspaceTitle(){ searchWorkspace.focusWorkspaceTitle(); }

/* 事件委托 */
document.addEventListener('click', function(e){
  if(e.target.id === 'modal'){
    if(state.modalMode === 'transfer') transferPanel.close();
    else if(state.modalMode === 'management') managementPanel.close();
    else if(state.modalMode === 'delete-paper') closeDialog();
    return;
  }

  const el = e.target.closest('[data-act]');
  if(!el) return;
  const act = el.dataset.act;

  if(act === 'dialog-confirm' && state.modalMode === 'delete-paper') deletePaper(state.dialog);
  else if(act === 'dialog-cancel' && state.modalMode === 'delete-paper'){
    closeDialog();
  }
  else if(act === 'import'){ if(!state.modalOpen) shareImport.open(el); }
  else if(act === 'export-share'){ if(!state.modalOpen) shareExport.open(el); }
  else if(act === 'reconnect'){ boot(); }
  else if(act === 'retry-library-sync'){ retryLibrarySync(el); }
});

function keepModalTabInside(event, scope){
  const checkedRadio = $('input[type="radio"]:checked',scope);
  const controls = $$('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href], [tabindex]',scope)
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length &&
      (el.type !== 'radio' || el.checked || !checkedRadio));
  const active = document.activeElement;
  if(controls.includes(active) && active !== (event.shiftKey ? controls[0] : controls.at(-1))) return;
  event.preventDefault();
  const target = event.shiftKey ? controls.at(-1) : controls[0];
  (target || $('.modal-card[tabindex]',scope))?.focus({preventScroll:true});
}

document.addEventListener('keydown', function(e){
  const nested = nestedModal();
  if(nested){
    if(e.key === 'Tab') keepModalTabInside(e, nested);
    if(e.key === 'Escape' && (e.isComposing || e.keyCode === 229)) e.preventDefault();
    return;
  }
  if(!state.modalOpen && !reader.isOpen() && searchWorkspace.handleKey(e)) return;
  if(e.key === 'Escape' && state.modalOpen){
    if(e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if(state.modalMode === 'transfer'){ transferPanel.close(); return; }
    if(state.modalMode === 'management') managementPanel.close();
    else if(state.modalMode === 'delete-paper') closeDialog();
    return;
  }
  if(!state.modalOpen && reader.isOpen() && e.key === 'Tab'){
    reader.keepTabInside(e);
    return;
  }
  if(!state.modalOpen && readerQuestions.handleKey(e)) return;
  if(reader.isOpen() && !state.modalOpen){
    reader.handleKey(e);
    return;
  }
  if(state.modalOpen){
    if(e.key === 'Tab') keepModalTabInside(e, $('#modal'));
    return;
  }
  if(!state.modalOpen && e.key === 'Escape' && !e.isComposing){
    if(detail.closeMetadataMenu()) return;
    if(searchWorkspace.filtersOpen()){ searchWorkspace.setFiltersOpen(false); return; }
    if(listQuestions.isOpen()){ listQuestions.close(); return; }
    if(detail.isOpen()){ detail.close(); return; }
  }
  if(e.key === '/' && !state.modalOpen && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){
    e.preventDefault();
    $('#search').focus();
  }
});

/* ============================================================
   与后端同步
   ============================================================ */
let syncRevision = 0;
let needsCommittedRefresh = false;

async function refreshPapers({committed = false} = {}){
  if(!library.isOnline()) return false;
  if(committed) needsCommittedRefresh = true;
  const sequence = ++syncRevision;
  let synced = false;
  try{
    await library.refreshPapers();
    synced = await library.refreshGroups();
  }catch(err){
    // A failed read must not undo a confirmed write or prevent retrying the read.
  }
  renderAll();
  if(reader.isOpen()) reader.renderSidebar();
  if(sequence === syncRevision){
    const notice = $('#library-sync');
    if(synced){
      needsCommittedRefresh = false;
      notice.hidden = true;
    }else if(needsCommittedRefresh) notice.hidden = false;
    else toast('读取书库失败，界面可能不是最新');
  }
  return synced;
}

async function retryLibrarySync(button){
  button.disabled = true;
  try{
    if(await refreshPapers()){
      if(reader.isOpen()) $('#readerBody').focus({preventScroll:true});
      else focusWorkspaceTitle();
      toast('书库已刷新');
    }
  }finally{
    button.disabled = false;
    if(!button.closest('[hidden], [inert]')) button.focus({preventScroll:true});
  }
}

let bootPromise = null;

async function boot(){
  if(bootPromise) return bootPromise;
  const attempt = (async function(){
    try{
      await library.refreshPapers();
    }catch(err){ /* 初次连接失败时保留空库与重试入口。 */ }
    if(library.isOnline()) await library.refreshGroups();
    // Restore only after the URL selects the initial list (including a direct #organize link).
    searchWorkspace.applyWorkspaceFromLocation(false);
    if(library.isOnline()){
      await management.model.load();
      await listQuestions.restore();
    }
    renderAll();
    if(!library.isOnline()){
      toast('连不上本地服务，请确认 run.py 还在运行，然后刷新页面');
    }else management.confirmWorkspaceStarted();
  })();
  bootPromise = attempt;
  try{
    return await attempt;
  }finally{
    if(bootPromise === attempt) bootPromise = null;
  }
}

export {
  boot,
  esc as escapeHTML,
  setLibrary,
  showSaveFailure,
};

export function readerOptions(){
  return {
    escapeHTML:esc,
    notify:toast,
    refreshPapers,
    renderLibrary:renderAll,
    focusWorkspaceTitle,
    openTagLibrary:() => management.settings.open('tags'),
    editMetadata:(id, opener) => management.metadata.edit(id, true, opener),
    previewMetadata:(id, opener) => management.metadata.preview(id, opener),
  };
}

export function setQuestions(list, single){ listQuestions = list; readerQuestions = single; }

export function aiOptions(){
  return {
    escapeHTML:esc,
    notify:toast,
    getSettings:() => management.model.getSettings(),
    missingKey:() => { toast('先配置模型 Key'); management.settings.open('model'); },
    isModalOpen:() => state.modalOpen,
  };
}
