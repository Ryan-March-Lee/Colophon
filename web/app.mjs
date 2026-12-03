/*
 * 装配独立功能模块，并启动仍在渐进迁移中的页面功能。
 */
import {createUpdateSettings} from './features/settings/update.mjs';
import {createDesktopBridge} from './features/settings/desktop.mjs';
import {createWorkspaceSettings} from './features/settings/workspace.mjs';
import {createModelSettings} from './features/settings/model.mjs';
import {createSettingsPanel} from './features/settings/panel.mjs';
import {createTagDialogs} from './features/tags/dialogs.mjs';
import {renderTagSettings} from './features/tags/view.mjs';
import {createMetadataEditor} from './features/metadata/single.mjs';
import {createMetadataBatch} from './features/metadata/batch.mjs';
import {createMetadataWrites} from './features/metadata/writes.mjs';
import {createCleanPanel} from './features/clean/panel.mjs';
import {createCleanPdfPreview} from './features/clean/pdf-preview.mjs';
import {createReader} from './features/reader/reader.mjs';
import {createAsk} from './features/ai/conversation.mjs';
import {createListQuestions} from './features/ai/list-questions.mjs';
import {createReaderQuestions} from './features/ai/reader-questions.mjs';
import {createLibrary} from './library/store.mjs';
import {createManagementWrites} from './library/management-writes.mjs';
import {createTagLibrary} from './library/tags.mjs';
import {createSearchModel, SCOPE_LABELS, sortPapers} from './features/search/model.mjs';
import {createSearchWorkspace} from './features/search/workspace.mjs';
import {createDetailPanel} from './features/detail/panel.mjs';
import {createFileBrowser} from './features/transfer/file-browser.mjs';
import {createPdfImport} from './features/transfer/pdf-import.mjs';
import {createShareImport} from './features/transfer/share-import.mjs';
import {createShareExport} from './features/transfer/share-export.mjs';
import {transferJSON} from './features/transfer/request.mjs';
import * as legacy from './legacy.mjs';

{
  const request = window.fetch.bind(window);
  const library = createLibrary({request, onSaveError:legacy.showSaveFailure});
  const writes = createManagementWrites(library.flushPendingWrites);
  legacy.setLibrary(library);
  const tagLibrary = createTagLibrary({request, library});
  const search = createSearchModel({library});
  const searchWorkspace = createSearchWorkspace({library, searchModel:search, ...legacy.searchWorkspaceOptions()});
  legacy.setSearchWorkspace(search, searchWorkspace);
  const detail = createDetailPanel({library, ...legacy.detailPanelOptions()});
  legacy.setDetailPanel(detail);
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
  const readerRoot = document.querySelector('#reader');
  const reader = createReader({root:readerRoot, library, tags:tagLibrary,
    request, storage, trackWrite:writes.track, ...legacy.readerOptions(),
    onItemChange:() => readerQuestions.itemChanged(),
    closeAI:restoreFocus => readerQuestions.close(restoreFocus),
    openAI:() => readerQuestions.show(),
  });
  legacy.setReader(reader);
  const ai = legacy.aiOptions();
  const ask = createAsk({request, getSettings:ai.getSettings, missingKey:ai.missingKey});
  const listQuestions = createListQuestions({...ai, document, request, ask, storage,
    getPaper:library.getPaper, getResults:search.matched, canFocus:() => !ai.isModalOpen() && !reader.isOpen(),
    beforeOpen:() => { if (detail.isOpen()) detail.close(); },
    onCitation(id, page) {
      detail.select(id);
      if (page > 0) reader.openAtPage(id, page);
    },
  });
  // Optimistic notes can change scope before the reader closes and the list is redrawn.
  library.subscribe(change => {
    if (change === 'patch') listQuestions.syncScope(search.matched());
  });
  const readerQuestions = createReaderQuestions({root:readerRoot, ask, getSettings:ai.getSettings, escapeHTML:ai.escapeHTML,
    getPaper:reader.getPaper, showSidebar:reader.showSidebar, canFocus:() => !ai.isModalOpen()});
  legacy.setQuestions(listQuestions, readerQuestions);
  const management = legacy.managementOptions();
  const {dialog, notify, escapeHTML} = management;
  const desktop = createDesktopBridge(window);
  const metadataWrites = createMetadataWrites(writes.track);
  const workspace = createWorkspaceSettings({root:dialog.root, desktop, escapeHTML, exit:writes.exit});
  const update = createUpdateSettings({root:dialog.root, desktop, exit:writes.exit});
  const model = createModelSettings({root:dialog.root, request, escapeHTML, notify, trackWrite:writes.track,
    onChange() { management.renderLibrary(); management.renderReaderQuestions(); },
    onSaved:() => settings.close(),
  });
  const settings = createSettingsPanel({dialog, storage,
    canOpen:() => !ai.isModalOpen(), canClose:() => !update.isInstalling() && !writes.isExiting(),
    restoreFocus:management.restoreSettingsFocus,
    beforeSwitch() { tags.clearDrag(); update.suspend(); model.leave(); },
    sections:{
      tags:section => { tags.clearDrag(); renderTagSettings(section, library.getTagTree(), escapeHTML); },
      model:model.show, workspace:workspace.show, update:update.show,
    },
  });
  const tags = createTagDialogs({...management, library, tags:tagLibrary,
    returnToTags:settings.returnToTags, replaceTagFilter:search.tagQuery.replace,
    rememberGroup:reader.rememberGroup,
  });
  const metadata = createMetadataEditor({...management, library, request, writes:metadataWrites});
  const batch = createMetadataBatch({...management, request, writes:metadataWrites, isOnline:library.isOnline,
    getPapers:() => search.papersIn('review'),
    onProgress:searchWorkspace.updateBatchProgress,
  });
  const previewPdf = createCleanPdfPreview({document, getPaper:library.getPaper, escapeHTML});
  createCleanPanel({...management, library, request, trackWrite:writes.track, returnToTags:settings.returnToTags, previewPdf});

  let workspaceConfirmation;
  function confirmWorkspaceStarted(){
    if(workspaceConfirmation || !library.isOnline() || !desktop.has('workspace_ready')) return;
    workspaceConfirmation = desktop.call('workspace_ready').then(result => {
      if(result.error) notify(escapeHTML(result.error));
    }, () => notify('未能确认工作区启动，旧副本已保留。')).finally(() => { workspaceConfirmation = null; });
  }
  desktop.onReady(() => { workspace.refresh(); update.refreshStatus(); confirmWorkspaceStarted(); });
  desktop.onWorkspaceUpdated(workspace.refresh);
  legacy.setManagement({model, settings, tags, metadata, batch, confirmWorkspaceStarted});
  const transfer = legacy.transferOptions();
  const requestJSON = (url, payload) => transferJSON(request, url, payload);
  const browser = createFileBrowser({...transfer, requestJSON});
  const pdfImport = createPdfImport({...transfer, browser, requestJSON});
  const shareImport = createShareImport({...transfer, browser, pdfImport, requestJSON});
  legacy.setShareImport(shareImport);
  const shareExport = createShareExport({
    ...transfer, request, savePendingPatch:library.savePendingPatch,
    getSnapshot:search.exportSnapshot, scopeLabels:SCOPE_LABELS, sortPapers,
  });
  legacy.setShareExport(shareExport);
  document.documentElement.dataset.appStartup = 'starting';
  legacy.boot()
    .then(() => {
      document.documentElement.dataset.appStartup = 'ready';
    })
    .catch((error) => {
      document.documentElement.dataset.appStartup = 'error';
      console.error('Colophon startup failed.', error);
    });
}
