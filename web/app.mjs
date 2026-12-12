import {createUpdateSettings} from './features/settings/update.mjs';
import {createDesktopBridge} from './features/settings/desktop.mjs';
import {createWorkspaceSettings} from './features/settings/workspace.mjs';
import {createModelSettings} from './features/settings/model.mjs';
import {createSettingsPanel, settingsIcon} from './features/settings/panel.mjs';
import {createTagDialogs} from './features/tags/dialogs.mjs';
import {renderTagSettings} from './features/tags/view.mjs';
import {metadataApi} from './api/metadata.mjs';
import {healthApi} from './api/health.mjs';
import {aiApi} from './api/ai.mjs';
import {settingsApi} from './api/settings.mjs';
import {createMetadataEditor} from './features/metadata/single.mjs';
import {createMetadataBatch} from './features/metadata/batch.mjs';
import {createMetadataWrites} from './features/metadata/writes.mjs';
import {cleanApi} from './api/clean.mjs';
import {createCleanPanel} from './features/clean/panel.mjs';
import {createCleanPdfPreview} from './features/clean/pdf-preview.mjs';
import {createReader} from './features/reader/reader.mjs';
import {createAsk} from './features/ai/conversation.mjs';
import {createListQuestions} from './features/ai/list-questions.mjs';
import {createReaderQuestions} from './features/ai/reader-questions.mjs';
import {createLibrary} from './library/store.mjs';
import {createLibrarySync} from './library/sync.mjs';
import {createManagementWrites} from './library/management-writes.mjs';
import {createTagLibrary} from './library/tags.mjs';
import {createSearchModel, SCOPE_LABELS, sortPapers} from './features/search/model.mjs';
import {createSearchWorkspace} from './features/search/workspace.mjs';
import {createSearchEntry} from './features/search/entry.mjs';
import {createDetailPanel} from './features/detail/panel.mjs';
import {createDeletePaperDialog} from './features/detail/delete-paper.mjs';
import {filesApi} from './api/files.mjs';
import {importsApi} from './api/imports.mjs';
import {createFileBrowser} from './features/transfer/file-browser.mjs';
import {createPdfImport} from './features/transfer/pdf-import.mjs';
import {createShareImport} from './features/transfer/share-import.mjs';
import {createImportNotice} from './features/transfer/import-notice.mjs';
import {createShareExport} from './features/transfer/share-export.mjs';
import {createTransferDialog} from './features/transfer/dialog.mjs';
import {createModal} from './ui/modal.mjs';
import {bindKeyboard} from './ui/keyboard.mjs';
import {createToast, escapeHTML} from './ui/dom.mjs';
import {prepareStartup} from './startup.mjs';
import {staticUrl} from './config.mjs';

const $ = selector => document.querySelector(selector);
if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = staticUrl('vendor/pdfjs/pdf.worker.min.js');

const notify = createToast($('#toast'));
const readerRoot = $('#reader');
const overlay = window.matchMedia('(max-width:960px)');
const syncNotice = $('#library-sync');
const dialog = createModal($('#modal'), {workspace:[$('.topbar'), $('#app'), $('#searchEntry')], reader:readerRoot, notice:syncNotice});
const library = createLibrary({onSaveError:() => notify('保存失败，改动只在本页')});
const writes = createManagementWrites(library.flushPendingWrites);
const tagLibrary = createTagLibrary({library});
const search = createSearchModel({library, initialScope:'all'});
const focusWorkspaceTitle = () => entry.isActive() ? entry.focusTitle() : searchWorkspace.focusWorkspaceTitle();
const renderReader = () => { if (reader.isOpen()) reader.renderSidebar(); };
let workspaceRefreshPending = false;
const {refresh:refreshPapers} = createLibrarySync({library, notice:syncNotice, notify,
  onRefresh() {
    // A background read must not re-render the destination while its measured
    // GroupCards are crossing views. Flush once the handoff has completed.
    if (entry.isTransitioning()) {
      workspaceRefreshPending = true;
      return;
    }
    updateResults();
    renderReader();
  },
  restoreFocus() {
    if (dialog.isOpen()) return;
    if (reader.isOpen()) reader.focusBody();
    else focusWorkspaceTitle();
  },
});

const searchWorkspace = createSearchWorkspace({library, searchModel:search, escapeHTML, notify, hooks:{
  selectedId:() => detail.selectedId(),
  toggleStar:tagLibrary.toggleStar,
  getBatchProgress:() => batch.progress(),
  getMetadataBusy:() => metadata.busyItem(),
  createGroup:opener => tags.createGroup(opener),
  fetchAllMissing:() => batch.run(),
  fetchMetadata:id => metadata.fetch(id),
  editMetadata:(id, opener) => metadata.edit(id, false, opener),
  reconnect:boot,
  onListRendered:() => detail.measure(true),
  isModalOpen:dialog.isOpen,
  onFiltersToggle:syncWorkspaceFocus,
  onFilterChange() { detail.scrollToTop(); updateResults(); },
  isEntryActive:() => entry.isActive() || entry.isTransitioning(),
  onEntryOrganize:() => entry.isActive() ? entry.enterOrganize() : enterWorkspace({organize:true}),
  beforeWorkspaceChange() { reader.close(); detail.reset(); listQuestions.close(false); },
  beforeQueueChange:() => detail.reset(),
  onScopeChange:updateResults,
  isImportNoticeVisible:() => importNotice.visible(),
  afterWorkspaceChange(organizing) { if(organizing) importNotice.clear(); else importNotice.sync(); },
}});
const detail = createDetailPanel({library, overlay, escapeHTML, icon:settingsIcon, hooks:{
  onVisibilityChange:syncWorkspaceFocus, readerAction:searchWorkspace.readerAction, focusWorkspaceTitle, notify,
  openReader:(id, opener, tagging) => reader.open(id, opener, tagging),
  confirmDelete:(paper, opener) => deletion.open(paper, opener),
  editMetadata:id => metadata.edit(id, true),
  fetchMetadata:(id, opener) => metadata.fetch(id, opener),
  refreshMetadata:id => metadata.preview(id),
}});
const storage = {
  getItem(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  },
  setItem(key, value) {
    try { window.localStorage.setItem(key, value); } catch (error) { /* Storage is optional. */ }
  },
  removeItem(key) {
    try { window.localStorage.removeItem(key); } catch (error) { /* Storage is optional. */ }
  },
};
const reader = createReader({root:readerRoot, library, tags:tagLibrary, imports:importsApi, files:filesApi, storage, trackWrite:writes.track,
  escapeHTML, notify, refreshPapers, renderLibrary:updateResults, focusWorkspaceTitle,
  openTagLibrary:opener => settings.open('tags', opener),
  editMetadata:(id, opener) => metadata.edit(id, true, opener),
  previewMetadata:(id, opener) => metadata.preview(id, opener),
  onItemChange:() => readerQuestions.itemChanged(),
  onVisibilityChange:dialog.syncUnderlay,
  closeAI:restoreFocus => readerQuestions.close(restoreFocus),
  openAI:() => readerQuestions.show(),
  getNextUntagged:() => search.papersIn('untagged').find(paper => paper.id !== reader.itemId()) || null,
  openOrganize:() => searchWorkspace.openOrganize(),
});
const deletion = createDeletePaperDialog({dialog, library, escapeHTML, notify, trackWrite:writes.track, focusWorkspaceTitle,
  onDeleted(id) {
    if (reader.itemId() === id) reader.close();
    storage.removeItem('colophon:pos:' + id);
    updateResults();
  },
});
const getSettings = () => model.getSettings();
const ask = createAsk({ai:aiApi, getSettings, missingKey() { notify('先配置模型 Key'); settings.open('model'); }});
const listQuestions = createListQuestions({document, ai:aiApi, ask, storage, getSettings, escapeHTML, notify,
  getPaper:library.getPaper, getResults:search.matched, canFocus:() => !entry.isActive() && !dialog.isOpen() && !reader.isOpen(),
  beforeOpen:() => { if (detail.isOpen()) detail.close(); },
  onCitation(id, page) {
    detail.select(id);
    if (page > 0) reader.openAtPage(id, page);
  },
});
const readerQuestions = createReaderQuestions({root:readerRoot, ask, getSettings, escapeHTML,
  getPaper:reader.getPaper, showSidebar:reader.showSidebar, canFocus:() => !dialog.isOpen(),
  onCitation:reader.openAtPage});
library.subscribe(change => {
  if (change === 'groups') reader.syncGroups();
  // A note can invalidate an AI response before the reader closes and the list redraws.
  if (change === 'patch' && !entry.isActive()) listQuestions.syncScope(search.matched());
  if (entry.isActive()) entry.refresh();
});

const desktop = createDesktopBridge(window);
const metadataWrites = createMetadataWrites(writes.track);
const workspace = createWorkspaceSettings({root:dialog.root, desktop, escapeHTML, exit:writes.exit});
const update = createUpdateSettings({root:dialog.root, desktop, exit:writes.exit, notice:$('#update-notice'),
  onDefer() { if (reader.isOpen()) reader.focusBody(); else focusWorkspaceTitle(); },
});
const model = createModelSettings({root:dialog.root, settings:settingsApi, escapeHTML, notify, trackWrite:writes.track,
  onChange() { updateResults(); if (readerQuestions.isOpen()) readerQuestions.render(); },
  onSaved:() => settings.close(),
});
const settings = createSettingsPanel({dialog, storage,
  canOpen:() => !dialog.isOpen(), canClose:() => !update.isInstalling() && !writes.isExiting(),
  captureFocusReturn(opener) {
    const fromListQuestions = opener?.closest('#multiAiPanel');
    return () => {
      if (readerQuestions.isOpen()) readerQuestions.focus();
      else if (opener?.isConnected && !opener.closest('[hidden], [inert]')) opener.focus({preventScroll:true});
      else if (reader.isOpen()) reader.focusBody();
      else if (fromListQuestions && listQuestions.isOpen()) listQuestions.focus();
      else focusWorkspaceTitle();
    };
  },
  beforeSwitch() { tags.clearDrag(); model.leave(); },
  sections:{
    tags:section => { tags.clearDrag(); renderTagSettings(section, library.getTagTree(), escapeHTML); },
    model:model.show, workspace:workspace.show, update:update.show,
  },
});
const management = {dialog, library, escapeHTML, notify, refreshPapers, renderLibrary:updateResults, renderReader};
const tags = createTagDialogs({...management, tags:tagLibrary, focusWorkspaceTitle,
  returnToTags:settings.returnToTags, replaceTagFilter:search.tagQuery.replace, rememberGroup:reader.rememberGroup,
});
const metadata = createMetadataEditor({...management, metadata:metadataApi, writes:metadataWrites,
  focusMetadata(id, opener) {
    const replacement = opener?.dataset.act === 'edit-meta' &&
      $('#papers [data-act="edit-meta"][data-id="' + CSS.escape(id) + '"]');
    const target = [opener, replacement].find(element => element?.isConnected && element.getClientRects().length && !element.closest('[inert]'));
    if (target) target.focus({preventScroll:true});
    else if (reader.isOpen()) reader.focusBody();
    else if (detail.selectedId() === id) detail.focusMetadataAction(id);
    else focusWorkspaceTitle();
  },
});
const batch = createMetadataBatch({metadata:metadataApi, writes:metadataWrites, refreshPapers, notify, isOnline:library.isOnline,
  getPapers:() => search.papersIn('review'), onProgress:searchWorkspace.updateBatchProgress,
});
const previewPdf = createCleanPdfPreview({root:dialog.root, getPaper:library.getPaper, files:filesApi, escapeHTML});
createCleanPanel({...management, clean:cleanApi, trackWrite:writes.track, returnToTags:settings.returnToTags, previewPdf});

const transfer = {...createTransferDialog(dialog, refreshPapers, {
  onRefreshed() { if (entry.isActive() && document.activeElement === document.body) entry.focusTitle(); },
}), escapeHTML, isOnline:library.isOnline,
  notify:message => notify(escapeHTML(message)),
};
const browser = createFileBrowser({...transfer, files:filesApi});
const importNotice = createImportNotice({root:$('#importNotice'), escapeHTML,
  getPendingCounts:() => search.pendingCounts(), isOrganizing:searchWorkspace.isOrganizing,
  openOrganize:() => searchWorkspace.openOrganize(),
  openImport:opener => (opener?.closest('#importNotice') ? $('header [data-act="import"]') : opener).click(),
  onDismiss:() => $('.organize-btn').focus({preventScroll:true}),
  storageWindow:window,
});
const pdfImport = createPdfImport({...transfer, browser, imports:importsApi, onImported:data => importNotice.show(data)});
const shareImport = createShareImport({...transfer, browser, pdfImport, imports:importsApi, onImported:data => importNotice.show(data)});
createShareExport({...transfer, imports:importsApi, savePendingPatch:library.savePendingPatch,
  getSnapshot:search.exportSnapshot, scopeLabels:SCOPE_LABELS, sortPapers,
});

const STARTUP_ENTRY_KEY = 'colophon:startup-entry';
let startupId = null;

const entry = createSearchEntry({root:$('#searchEntry'), library, escapeHTML, hooks:{
  onImport:opener => shareImport.open(opener),
  onReconnect:boot,
  onSubmit(payload) { enterWorkspace({payload}); },
  onBrowse() { enterWorkspace({browse:true}); },
  onOrganize() { enterWorkspace({organize:true}); },
  async onTransitionComplete() {
    if (workspaceRefreshPending) {
      workspaceRefreshPending = false;
      updateResults({force:true});
      renderReader();
    }
    void restoreWorkspaceAI();
  },
  beforeTransition() { dialog.lockWorkspace(true); },
  onWorkspacePrepared(ids) {
    // The list is measurable only after the entry reveals the workspace.
    if (searchWorkspace.isOrganizing()) return;
    $('#papers').scrollTop = 0;
    $('#filterzone').scrollTop = 0;
    if(ids?.[0]) searchWorkspace.scrollTagIntoView(ids[0]);
  },
  afterTransition() { dialog.lockWorkspace(false); },
  onError(error) { console.error('Colophon workspace handoff failed.', error); notify('进入工作区失败，请重试'); },
  onActiveChange(active) {
    document.documentElement.dataset.entryActive = String(active);
    $('#searchEntry').hidden = !active;
    $('#app').hidden = active;
    $('.export-btn').disabled = active;
    searchWorkspace.syncTopbar();
    dialog.syncUnderlay();
  },
}});

function consumeStartup() {
  if (startupId) storage.setItem(STARTUP_ENTRY_KEY, startupId);
}

$('.brand').addEventListener('click', () => {
  if (entry.isTransitioning()) return;
  if (!entry.isActive()) {
    if (searchWorkspace.isOrganizing()) {
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(null, '', url);
      searchWorkspace.applyWorkspaceFromLocation(false);
    }
    if (searchWorkspace.filtersOpen()) searchWorkspace.setFiltersOpen(false, false);
    detail.reset();
    listQuestions.close(false);
    entry.show({online:library.isOnline()});
  }
  $('#searchEntry').scrollTop = 0;
  entry.focusTitle();
});

// Render the destination while it is still hidden; the entry controller animates
// only after the complete result list is ready.
function enterWorkspace({payload, organize = false, browse = false} = {}) {
  try {
    if (browse) { search.setScope('all'); search.clear(); }
    if (payload && !search.applyStartSearch(payload)) throw new Error('Empty or stale entry submission');
    if (payload) searchWorkspace.revealTags([...payload.tagIds, ...payload.excludeTagIds]);
    if (payload && searchWorkspace.isOrganizing()) searchWorkspace.applyWorkspaceFromLocation(false);
    if (organize) searchWorkspace.openOrganize();
    consumeStartup();
    updateResults({force:true});
    searchWorkspace.syncTopbar();
  } catch (error) {
    // Keep the one-time entry available when preparing the destination fails.
    storage.removeItem(STARTUP_ENTRY_KEY);
    throw error;
  }
}

async function restoreWorkspaceAI() {
  try {
    if (library.isOnline()) await listQuestions.restore();
  } catch (error) { /* Unavailable history must not affect the workspace. */ }
}

function syncWorkspaceFocus() {
  $('.desk').inert = overlay.matches && (detail.isOpen() || searchWorkspace.filtersOpen());
  $('#detail').inert = overlay.matches && searchWorkspace.filtersOpen();
}

function updateResults({force = false} = {}) {
  if (entry.isActive() && !force) {
    searchWorkspace.syncTopbar();
    return;
  }
  const papers = search.matched();
  const restoreDetailFocus = detail.reconcile(papers);
  reader.markNotesReconciled();
  listQuestions.syncScope(papers);
  searchWorkspace.render(papers);
  importNotice.sync();
  listQuestions.render();
  detail.render();
  if (restoreDetailFocus && !dialog.isOpen()) focusWorkspaceTitle();
  dialog.render();
}

overlay.addEventListener('change', event => {
  if (!event.matches && searchWorkspace.filtersOpen()) searchWorkspace.setFiltersOpen(false, false);
  syncWorkspaceFocus();
});
bindKeyboard({document, modal:dialog, reader, readerQuestions, search:searchWorkspace, listQuestions, detail, entry});

let workspaceConfirmation;
function confirmWorkspaceStarted() {
  if (workspaceConfirmation || !library.isOnline() || !desktop.capability('workspace').available) return;
  workspaceConfirmation = desktop.confirmWorkspaceStarted().then(result => {
    if (result.error) notify(escapeHTML(result.error));
  }, () => notify('未能确认工作区启动，旧副本已保留。')).finally(() => { workspaceConfirmation = null; });
}
desktop.onReady(() => {
  workspace.refresh(); update.refreshStatus(); update.startBackgroundChecks(); confirmWorkspaceStarted();
});
update.startBackgroundChecks();
desktop.onWorkspaceUpdated(workspace.refresh);

let bootPromise;
function boot() {
  if (!bootPromise) bootPromise = start().finally(() => { bootPromise = null; });
  return bootPromise;
}

async function start() {
  const reconnectingEntry = entry.isActive();
  document.documentElement.dataset.appStartup = 'starting';
  try {
    const startup = await prepareStartup({
      health:healthApi,
      refreshPapers:() => library.refreshPapers(),
      refreshGroups:() => library.refreshGroups(),
      loadSettings:() => model.load(),
      isOnline:() => library.isOnline(),
    });
    startupId = startup.status === 'ready' ? startup.startupId : null;

    if (startup.status === 'incompatible') {
      entry.show({incompatible:true});
      document.documentElement.dataset.appStartup = 'error';
      return;
    }
    if (startup.status === 'offline') {
      entry.show({online:false});
      document.documentElement.dataset.appStartup = 'ready';
      return;
    }

    const organizing = location.hash === '#organize';
    const startupConsumed = Boolean(startupId && storage.getItem(STARTUP_ENTRY_KEY) === startupId);
    if (organizing) {
      consumeStartup();
      searchWorkspace.applyWorkspaceFromLocation(false);
    }
    let entered = false;
    try {
      entered = entry.show({online:library.isOnline() && Boolean(startupId), organize:organizing, startupConsumed});
    } catch (error) {
      // The entry is an enhancement: a rendering failure must not block startup.
      console.error('Colophon search entry failed.', error);
      entry.hide();
    }
    if (!entered) {
      // A fresh document starts with #app hidden. When startup already belongs
      // to the workspace, the inactive entry never emitted an active-change
      // hook, so routing must reveal the destination explicitly.
      $('#app').hidden = false;
      updateResults();
      // Reconnect can replace the focused retry button with an already-consumed
      // workspace. Complete that keyboard handoff in the routing layer.
      if (reconnectingEntry && startupConsumed && !organizing && !dialog.isOpen()) {
        searchWorkspace.focusWorkspaceTitle();
      }
      await restoreWorkspaceAI();
    }
    if (library.isOnline()) confirmWorkspaceStarted();
    else if (!entered) notify('连不上本地服务，请确认 run.py 还在运行，然后刷新页面');
    document.documentElement.dataset.appStartup = 'ready';
  } catch (error) {
    document.documentElement.dataset.appStartup = 'error';
    console.error('Colophon startup failed.', error);
  }
}

boot();
