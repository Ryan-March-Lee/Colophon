export function createPdfNavigation({root, pages, storage}) {
  const body = root.querySelector('#readerBody');
  const win = body.ownerDocument.defaultView;
  const pageLabel = root.querySelector('#readerPage');
  const zoomLabel = root.querySelector('#readerZoom');
  const prev = root.querySelector('[data-act="reader-prev"]');
  const next = root.querySelector('[data-act="reader-next"]');
  let itemId = null;
  let current = 1;
  let scale = 1, fitScale = 1, fit = true, rotation = 0;
  let scrollFrame = 0, wheelFrame = 0, wheelDelta = 0, resizeTimer = 0;
  let wheelPointer;
  let scrollTarget = null;

  function updateChrome() {
    const total = pages.count();
    pageLabel.textContent = total ? `${current} / ${total}` : '– / –';
    zoomLabel.textContent = fit ? '适应宽度' : Math.round(scale / fitScale * 100) + '%';
    prev.disabled = !total || current <= 1;
    next.disabled = !total || current >= total;
  }

  function rememberPosition() {
    storage.setItem('colophon:pos:' + itemId, String(current));
  }

  function goToPage(page, smooth = false) {
    if (!pages.count() || !Number.isFinite(page)) return false;
    const target = Math.min(Math.max(1, Math.trunc(page)), pages.count());
    const {wrap} = pages.at(target);
    current = target;
    pages.render(target);
    const top = Math.max(0, Math.min(body.scrollHeight - body.clientHeight, wrap.offsetTop - 8));
    scrollTarget = Math.abs(body.scrollTop - top) > 1 ? top : null;
    body.scrollTo({top, behavior:smooth ? 'smooth' : 'auto'});
    updateChrome();
    rememberPosition();
    return true;
  }

  function syncCurrentPage() {
    if (!pages.count()) return;
    if (scrollTarget !== null) {
      if (Math.abs(body.scrollTop - scrollTarget) <= 1) scrollTarget = null;
      return;
    }
    const page = pages.pageAt(body.scrollTop + Math.min(body.clientHeight * 0.4, 320));
    if (page === current) return;
    current = page;
    updateChrome();
    rememberPosition();
  }

  function availableScale(angle) {
    const style = win.getComputedStyle(body);
    const width = body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return Math.max(0.3, Math.min(3, width / pages.firstPageWidth(angle)));
  }

  function mount(doc, id, isCurrent) {
    itemId = id;
    return pages.mount(doc, isCurrent, () => {
      scale = fitScale = availableScale(rotation);
      pages.layout(scale, rotation);
    });
  }

  function restorePosition() {
    goToPage(parseInt(storage.getItem('colophon:pos:' + itemId), 10) || 1);
  }

  function clear() {
    win.cancelAnimationFrame(scrollFrame);
    win.cancelAnimationFrame(wheelFrame);
    win.clearTimeout(resizeTimer);
    scrollFrame = wheelFrame = wheelDelta = resizeTimer = 0;
    scrollTarget = null;
    pages.clear();
    itemId = null;
    current = scale = fitScale = 1;
    fit = true;
    rotation = 0;
    updateChrome();
  }

  function resizePages(nextScale, nextRotation, pointer, renderDelay = 0) {
    if (nextScale === scale && nextRotation === rotation) {
      updateChrome();
      return;
    }
    const bounds = body.getBoundingClientRect();
    const x = pointer ? pointer.x : bounds.left + body.clientWidth / 2;
    const y = pointer ? pointer.y : bounds.top + body.clientHeight / 2;
    const anchor = pages.anchorAt(body.scrollTop + y - bounds.top);
    const rect = anchor.wrap.getBoundingClientRect();
    const offsetX = Math.max(0, Math.min(rect.width, x - rect.left));
    const offsetY = Math.max(0, Math.min(rect.height, y - rect.top));
    const point = anchor.viewport.convertToPdfPoint(
      offsetX / rect.width * anchor.viewport.width, offsetY / rect.height * anchor.viewport.height);

    scale = nextScale;
    rotation = nextRotation;
    pages.layout(scale, rotation);
    // Keep the PDF point under the pointer in the same position after relayout.
    const nextRect = anchor.wrap.getBoundingClientRect();
    const {viewport} = pages.at(anchor.n);
    const [pageX, pageY] = viewport.convertToViewportPoint(...point);
    scrollTarget = null;
    body.scrollLeft += nextRect.left + pageX / viewport.width * nextRect.width - rect.left - offsetX;
    body.scrollTop += nextRect.top + pageY / viewport.height * nextRect.height - rect.top - offsetY;
    updateChrome();
    pages.scheduleRender(renderDelay, () => current);
  }

  function zoomBy(factor, pointer) {
    if (!pages.count()) return;
    fit = false;
    const relative = Math.min(4, Math.max(0.25, scale / fitScale * factor));
    resizePages(fitScale * relative, rotation, pointer, pointer ? 120 : 0);
  }

  function fitWidth() {
    if (!pages.count()) return;
    fit = true;
    fitScale = availableScale(rotation);
    resizePages(fitScale, rotation);
  }

  function rotate() {
    if (!pages.count()) return;
    const angle = (rotation + 90) % 360;
    const relative = scale / fitScale;
    fitScale = availableScale(angle);
    resizePages(fitScale * relative, angle);
  }

  const actions = {
    'reader-prev':() => goToPage(current - 1, true),
    'reader-next':() => goToPage(current + 1, true),
    'reader-zoom-in':() => zoomBy(1.15),
    'reader-zoom-out':() => zoomBy(1 / 1.15),
    'reader-fit':fitWidth,
    'reader-rotate':rotate,
  };
  const keys = {
    ArrowLeft:'reader-prev', ArrowRight:'reader-next',
    '+':'reader-zoom-in', '=':'reader-zoom-in', '-':'reader-zoom-out',
  };

  root.addEventListener('click', event => {
    const action = event.target.closest('[data-act]')?.dataset.act;
    if (Object.hasOwn(actions, action)) actions[action]();
  });
  body.addEventListener('scroll', () => {
    if (!pages.count() || scrollFrame) return;
    scrollFrame = win.requestAnimationFrame(() => {
      scrollFrame = 0;
      syncCurrentPage();
    });
  });
  body.addEventListener('scrollend', () => { scrollTarget = null; });
  body.addEventListener('wheel', event => {
    if (!event.ctrlKey || !event.deltaY) {
      scrollTarget = null;
      return;
    }
    event.preventDefault();
    if (!pages.count()) return;
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? body.clientHeight : 1;
    wheelDelta += event.deltaY * units;
    wheelPointer = {x:event.clientX, y:event.clientY};
    if (wheelFrame) return;
    wheelFrame = win.requestAnimationFrame(() => {
      const delta = Math.max(-300, Math.min(300, wheelDelta));
      wheelFrame = wheelDelta = 0;
      if (delta) zoomBy(Math.exp(-delta * 0.0014), wheelPointer);
    });
  }, {passive:false});
  win.addEventListener('resize', () => {
    if (!pages.count() || !fit) return;
    win.clearTimeout(resizeTimer);
    resizeTimer = win.setTimeout(() => { if (fit) fitWidth(); }, 200);
  });

  function handleKey(event) {
    if (!Object.hasOwn(keys, event.key)) return false;
    event.preventDefault();
    actions[keys[event.key]]();
    return true;
  }

  return {
    mount, clear, goToPage, restorePosition, handleKey,
    hasPages:() => pages.count() > 0,
    layoutChanged:() => { if (fit) fitWidth(); },
  };
}
