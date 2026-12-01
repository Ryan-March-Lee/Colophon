/*
 * 装配独立功能模块，并启动仍在渐进迁移中的页面功能。
 */
import {createUpdateSettings} from './features/settings/update.mjs';
import {createReaderTagPicker} from './features/reader/tag-picker.mjs';
import {createWriteQueue} from './library/writes.mjs';
import {createTagLibrary} from './library/tags.mjs';
import {createTagQuery} from './features/search/tag-query.mjs';
import * as legacy from './legacy.mjs';

{
  const writes = createWriteQueue({
    request: window.fetch.bind(window),
    isDeleted: legacy.isPaperDeleted,
    onSaveError: legacy.showSaveFailure,
  });
  legacy.setWriteQueue(writes);
  const tagLibrary = createTagLibrary({
    ...legacy.tagLibraryOptions(),
    request:window.fetch.bind(window),
    enqueue:writes.enqueue,
  });
  legacy.setTagLibrary(tagLibrary);
  const tagQuery = createTagQuery();
  legacy.setTagQuery(tagQuery);
  tagQuery.bindEvents(document.getElementById('app'), {onChange:legacy.renderTagQueryChange});
  const readerTagPicker = createReaderTagPicker({
    ...legacy.readerTagPickerOptions(tagLibrary),
    storage: {
      getItem(key) {
        try { return window.localStorage.getItem(key); } catch (error) { return null; }
      },
      setItem(key, value) {
        try { window.localStorage.setItem(key, value); } catch (error) { /* Storage is optional. */ }
      },
    },
  });
  legacy.setReaderTagPicker(readerTagPicker);
  const updateSettings = createUpdateSettings({flushPendingWrites: writes.flush});
  legacy.setUpdateSettings(updateSettings);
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
