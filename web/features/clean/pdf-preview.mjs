import {createPdfDocument} from '../reader/pdf-document.mjs';

export function createCleanPdfPreview({root, getPaper, files, escapeHTML:esc}) {
  const {ownerDocument:document} = root;
  const $ = (selector, element = document) => element.querySelector(selector);
  const {defaultView:window} = document;

  function showCleanPdfPreview(id, opener){
    if($('#cleanPdfPreview')) return;
    const paper = getPaper(id);
    if(!paper?.hasFile) return;
    const pdf = createPdfDocument({getPdfJs:() => window.pdfjsLib, getFileUrl:files.itemFileUrl});
    const dialog = document.createElement('dialog');
    dialog.id = 'cleanPdfPreview';
    dialog.className = 'modal-card clean-dialog clean-pdf-preview';
    dialog.setAttribute('aria-labelledby', 'cleanPdfPreviewTitle');
    dialog.innerHTML = '<div class="mhead"><h3 id="cleanPdfPreviewTitle">' +
      esc(paper.title || paper.fileName || 'PDF 预览') + '</h3>' +
      '<form method="dialog"><button class="btn" autofocus>关闭</button></form></div>' +
      '<div class="clean-pdf-pages" tabindex="0" role="region" aria-label="PDF 页面">' +
        '<p class="clean-pdf-status" role="status">正在载入 PDF…</p></div>';
    root.append(dialog);
    const pages = $('.clean-pdf-pages', dialog);
    const status = $('.clean-pdf-status', pages);
    const visible = new Map();
    let observer;

    function releasePage(slot){
      const job = visible.get(slot);
      if(!job) return;
      visible.delete(slot);
      job.task?.cancel();
      slot.replaceChildren();
    }

    dialog.addEventListener('close', function(){
      observer?.disconnect();
      for(const slot of visible.keys()) releasePage(slot);
      pdf.release();
      dialog.remove();
      const target = opener.isConnected ? opener : $('[data-act="close-clean"]');
      target?.focus({preventScroll:true});
    }, {once:true});

    async function renderPreviewPage(doc, slot){
      const job = {};
      visible.set(slot, job);
      try{
        const page = await doc.getPage(Number(slot.dataset.page));
        if(!dialog.open || visible.get(slot) !== job) return;
        const base = page.getViewport({scale:1});
        const scale = Math.min(slot.clientWidth / base.width * Math.min(window.devicePixelRatio || 1, 2),
          4096 / Math.max(base.width, base.height));
        const viewport = page.getViewport({scale});
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.setAttribute('aria-label', '第 ' + slot.dataset.page + ' 页');
        slot.style.aspectRatio = base.width + ' / ' + base.height;
        job.task = page.render({canvasContext:canvas.getContext('2d'), viewport});
        await job.task.promise;
        if(dialog.open && visible.get(slot) === job) slot.replaceChildren(canvas);
      }catch(err){
        if(dialog.open && visible.get(slot) === job) slot.textContent = '无法显示第 ' + slot.dataset.page + ' 页';
      }
    }

    async function loadPreview(){
      const task = pdf.load(id, async (doc, isCurrent) => {
        const first = (await doc.getPage(1)).getViewport({scale:1});
        if(!dialog.open || !isCurrent()) return;
        const fragment = document.createDocumentFragment();
        for(let n = 1; n <= doc.numPages; n++){
          const slot = document.createElement('div');
          slot.className = 'clean-pdf-page';
          slot.dataset.page = n;
          slot.style.aspectRatio = first.width + ' / ' + first.height;
          fragment.append(slot);
        }
        pages.replaceChildren(fragment);
        observer = new window.IntersectionObserver(entries => {
          if(!dialog.open) return;
          for(const {target, isIntersecting} of entries){
            if(isIntersecting && !visible.has(target)) renderPreviewPage(doc, target);
            else if(!isIntersecting) releasePage(target);
          }
        }, {root:pages, rootMargin:'400px 0px'});
        for(const slot of pages.children) observer.observe(slot);
      });
      if(await task.ready !== 'ready' && dialog.open){
        status.textContent = '无法打开 PDF。文件可能已损坏或被移走。';
        pages.replaceChildren(status);
      }
    }
    dialog.showModal();
    loadPreview();
  }

  return showCleanPdfPreview;
}
