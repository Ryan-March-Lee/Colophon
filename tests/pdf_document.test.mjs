import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPdfDocument} from '../web/features/reader/pdf-document.mjs';

test('PDF.js receives the API-provided file URL and retains direct stream loading', async () => {
  let loaded;
  const doc = {};
  const pdf = createPdfDocument({
    getPdfJs:() => ({getDocument:options => {
      loaded = options;
      return {promise:Promise.resolve(doc), destroy:async () => {}};
    }}),
    getFileUrl:id => '/api/items/' + encodeURIComponent(id) + '/file',
  });

  const task = pdf.load('paper/one', async received => { assert.equal(received, doc); });
  assert.equal(await task.ready, 'ready');
  assert.deepEqual(loaded, {url:'/api/items/paper%2Fone/file'});
});
