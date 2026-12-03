/*
 * 装配独立功能模块，并启动仍在渐进迁移中的页面功能。
 */
import {createUpdateSettings} from './features/settings/update.mjs';
import {createReader} from './features/reader/reader.mjs';
import {createAsk} from './features/ai/conversation.mjs';
import {createListQuestions} from './features/ai/list-questions.mjs';
import {createReaderQuestions} from './features/ai/reader-questions.mjs';
import {createLibrary} from './library/store.mjs';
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
  legacy.setLibrary(library);
  const tagLibrary = createTagLibrary({request, library});
  legacy.setTagLibrary(tagLibrary);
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
    request, storage, ...legacy.readerOptions(),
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
  const updateSettings = createUpdateSettings({flushPendingWrites:library.flushPendingWrites});
  legacy.setUpdateSettings(updateSettings);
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
