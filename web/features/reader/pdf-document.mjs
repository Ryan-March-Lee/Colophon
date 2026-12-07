// PDF.js owns the worker and page proxies through its loading task, even after it resolves.
export function createPdfDocument({getPdfJs, getFileUrl}) {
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
        // PDF.js directly loads the file stream; only the URL comes from the API layer.
        entry.task = pdfJs.getDocument({url:getFileUrl(itemId)});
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
  };
}
