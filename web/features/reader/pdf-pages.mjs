export function createPdfPages({body, pdfJs}) {
  const document = body.ownerDocument;
  const win = document.defaultView;
  let pages = [];
  let observer = null;
  let renderTimer = 0;

  async function mount(doc, isCurrent, initialLayout) {
    const next = [];
    const fragment = document.createDocumentFragment();
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      if (!isCurrent()) return;
      const wrap = document.createElement('div');
      wrap.className = 'rpage-wrap';
      wrap.dataset.page = String(n);
      const textLayer = document.createElement('div');
      textLayer.className = 'rtext';
      const label = document.createElement('span');
      label.className = 'rpage-n';
      label.textContent = String(n);
      label.setAttribute('aria-hidden', 'true');
      wrap.append(textLayer, label);
      fragment.append(wrap);
      next.push({n, page, wrap, textLayer});
    }
    pages = next;
    initialLayout();
    body.replaceChildren(fragment);
    body.scrollLeft = 0;

    observer = new win.IntersectionObserver(entries => {
      if (pages !== next || !isCurrent()) return;
      for (const {target, isIntersecting} of entries) {
        const view = pages[Number(target.dataset.page) - 1];
        view.nearby = isIntersecting;
        if (isIntersecting) render(view.n);
      }
    }, {root:body, rootMargin:'800px 0px'});
    for (const view of pages) observer.observe(view.wrap);
  }

  function viewportAt(page, scale, rotation) {
    return page.getViewport({scale, rotation:(page.rotate + rotation) % 360});
  }

  function layout(scale, rotation) {
    for (const view of pages) {
      const viewport = view.viewport = viewportAt(view.page, scale, rotation);
      // The completed text layer scales with CSS; obsolete raster work can stop now.
      view.rasterJob?.task.cancel();
      view.rasterJob = null;
      view.wrap.style.width = Math.max(1, Math.floor(viewport.width)) + 'px';
      view.wrap.style.height = Math.max(1, Math.floor(viewport.height)) + 'px';
      view.wrap.style.setProperty('--scale-factor', viewport.scale);
      view.textLayer.dataset.mainRotation = viewport.rotation;
      if (view.canvas) view.canvas.hidden = view.canvasRotation !== viewport.rotation;
    }
  }

  function isMounted(view) {
    return pages[view.n - 1] === view;
  }

  async function renderText(view) {
    if (view.textStarted) return;
    view.textStarted = true;
    try {
      view.textTask = pdfJs().renderTextLayer({
        textContentSource:view.page.streamTextContent(), container:view.textLayer, viewport:view.viewport,
      });
      await view.textTask.promise;
    } catch (error) {
      if (isMounted(view) && error.name !== 'AbortException') console.warn('PDF 文本层渲染失败', view.n, error);
    } finally {
      view.textTask = null;
    }
  }

  function releaseCanvas(canvas) {
    if (!canvas) return;
    canvas.remove();
    canvas.width = canvas.height = 0;
  }

  async function renderCanvas(view) {
    const {viewport} = view;
    if (view.canvasViewport === viewport || view.rasterJob?.viewport === viewport) return;
    const canvas = document.createElement('canvas');
    let job;
    try {
      const pixelScale = Math.min(win.devicePixelRatio || 1, 2, 4096 / viewport.width, 4096 / viewport.height);
      canvas.width = Math.max(1, Math.ceil(viewport.width * pixelScale));
      canvas.height = Math.max(1, Math.ceil(viewport.height * pixelScale));
      const task = view.page.render({
        canvasContext:canvas.getContext('2d', {alpha:false}), viewport,
        transform:[pixelScale, 0, 0, pixelScale, 0, 0],
      });
      job = view.rasterJob = {viewport, task};
      await task.promise;
      if (!isMounted(view) || view.rasterJob !== job || view.viewport !== viewport) return;
      releaseCanvas(view.canvas);
      view.wrap.prepend(canvas);
      view.canvas = canvas;
      view.canvasViewport = viewport;
      view.canvasRotation = viewport.rotation;
    } catch (error) {
      if (isMounted(view) && error.name !== 'RenderingCancelledException') console.error('PDF 页渲染失败', view.n, error);
    } finally {
      if (view.rasterJob === job) view.rasterJob = null;
      if (view.canvas !== canvas) releaseCanvas(canvas);
    }
  }

  function render(n) {
    const view = pages[n - 1];
    if (!view) return;
    renderText(view);
    if (!renderTimer) renderCanvas(view);
  }

  function scheduleRender(delay, currentPage) {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => {
      renderTimer = 0;
      const current = currentPage();
      for (const view of pages) if (view.nearby || view.n === current) render(view.n);
    }, delay);
  }

  function clear() {
    clearTimeout(renderTimer);
    renderTimer = 0;
    observer?.disconnect();
    observer = null;
    const previous = pages;
    pages = [];
    for (const view of previous) {
      view.rasterJob?.task.cancel();
      view.textTask?.cancel();
      releaseCanvas(view.canvas);
    }
    body.replaceChildren();
  }

  // Only navigation geometry crosses the view boundary; rendering jobs stay private.
  const geometry = view => view && {n:view.n, wrap:view.wrap, viewport:view.viewport};
  return {
    mount, clear, layout, render, scheduleRender,
    count:() => pages.length,
    at:n => geometry(pages[n - 1]),
    anchorAt:y => geometry(pages.find(view => view.wrap.offsetTop + view.wrap.offsetHeight >= y) || pages.at(-1)),
    pageAt:y => pages.findLast(view => view.wrap.offsetTop <= y)?.n || 1,
    firstPageWidth:rotation => viewportAt(pages[0].page, 1, rotation).width,
  };
}
