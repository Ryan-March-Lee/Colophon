// PDF.js owns the worker and page proxies through its loading task, even after it resolves.
export function createPdfDocument({getPdfJs}) {
  let active = null;

  function release() {
    const previous = active;
    active = null;
    if (previous?.task) previous.task.destroy().catch(() => {});
  }

  function load(itemId, preparePages) {
    release();
    const entry = active = {itemId, task:null, doc:null};
    const isCurrent = () => active === entry;
    const ready = (async () => {
      try {
        const pdfJs = getPdfJs();
        if (!pdfJs) return 'unavailable';
        entry.task = pdfJs.getDocument({url:'/api/items/' + encodeURIComponent(itemId) + '/file'});
        const doc = await entry.task.promise;
        if (!isCurrent()) return 'stale';
        entry.doc = doc;
        await preparePages(doc, isCurrent);
        return isCurrent() ? 'ready' : 'stale';
      } catch (error) {
        if (!isCurrent()) return 'stale';
        return error?.name === 'MissingPDFException' ? 'missing' : 'broken';
      }
    })();
    return {ready, isCurrent};
  }

  return {
    load, release,
    itemId:() => active?.itemId,
    pageCount:() => active?.doc?.numPages || 0,
  };
}
