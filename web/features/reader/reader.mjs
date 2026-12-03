import {createPdfDocument} from './pdf-document.mjs';
import {createPdfPages} from './pdf-pages.mjs';
import {createPdfNavigation} from './navigation.mjs';
import {createReaderSidebar} from './sidebar.mjs';
import {missingPdfHTML} from './missing-pdf.mjs';

export function createReader({root, library, tags, storage, request, trackWrite, escapeHTML:esc, notify,
  refreshPapers, renderLibrary, focusWorkspaceTitle, openTagLibrary, editMetadata, previewMetadata, onItemChange, closeAI, openAI}) {
  const document = root.ownerDocument;
  const body = root.querySelector('#readerBody');
  const loading = root.querySelector('#readerLoading');
  const fileInput = root.querySelector('#attachInput');
  const underlay = [...document.querySelectorAll('.topbar, #app')];
  const pdfJs = () => document.defaultView.pdfjsLib;
  const pdf = createPdfDocument({getPdfJs:pdfJs});
  const pages = createPdfPages({body, pdfJs});
  const navigation = createPdfNavigation({root, pages, storage});
  let itemId = null, opener = null, openerPanel = null;
  let blockedUnderlay = [];
  let uploadRevision = 0;
  let loadingPdf = null;
  let jumpRevision = 0;
  const getPaper = () => itemId === null ? null : library.getPaper(itemId);
  const canEditNote = id => id != null && itemId === id && pdf.itemId() === id && navigation.hasPages();
  const sidebar = createReaderSidebar({
    root, library, tags, storage, escapeHTML:esc, getPaper, canEditNote,
    onLayoutChange:() => { if (pdf.itemId() === itemId) navigation.layoutChanged(); },
    onHide:() => closeAI(false),
    renderLibrary:() => { renderLibrary(); sidebar.render(); },
    showError:message => notify(esc(message)),
    openLibrary:() => { close(); openTagLibrary(); },
  });

  function setLoading(on, text) {
    if (text) loading.textContent = text;
    loading.classList.toggle('show', on);
  }

  function releasePdf() {
    loadingPdf = null;
    navigation.clear();
    pdf.release();
  }

  function showMissing(paper) {
    releasePdf();
    body.classList.add('blank');
    body.innerHTML = missingPdfHTML(paper, esc);
    sidebar.syncNoteVisibility();
    setLoading(false);
  }

  function loadPdf(paper) {
    releasePdf();
    body.classList.remove('blank');
    sidebar.syncNoteVisibility();
    setLoading(true, '正在载入 PDF…');
    const task = pdf.load(paper.id, (doc, isCurrent) => navigation.mount(doc, paper.id, isCurrent));
    const ready = task.ready.then(status => {
      if (!task.isCurrent()) return false;
      if (status === 'ready') {
        navigation.restorePosition();
        setLoading(false);
        sidebar.syncNoteVisibility();
        return true;
      }
      if (status === 'missing') {
        showMissing(paper);
      } else {
        releasePdf();
        setLoading(false);
        body.classList.add('blank');
        body.innerHTML = status === 'unavailable'
          ? '<div class="rmissing"><div class="em">⚠</div><p>PDF 组件没有加载成功。<br>请确认 web/vendor/pdfjs/ 下的文件存在。</p></div>'
          : '<div class="rmissing"><div class="em">⚠</div>' +
            '<p>这个 PDF 打不开。文件可能已损坏，或已不在原来的位置。</p>' +
            '<button class="btn" data-act="reader-close">关闭</button></div>';
      }
      return false;
    });
    loadingPdf = ready;
  }

  function open(id, anchor = document.activeElement, tagging = false) {
    const paper = library.getPaper(id);
    if (!paper) return false;
    jumpRevision++;
    if (itemId === null) {
      opener = anchor instanceof document.defaultView.HTMLElement ? anchor : null;
      openerPanel = opener?.closest('#detail, #papers');
      blockedUnderlay = underlay.filter(element => !element.inert);
    }
    closeAI(false);
    const changed = itemId !== id;
    if (changed) {
      uploadRevision++;
      releasePdf();
      sidebar.resetEditor();
    }
    itemId = id;
    root.hidden = false;
    renderTitle(paper);
    if (tagging) sidebar.show();
    sidebar.render();
    if (changed) onItemChange();
    if (!paper.hasFile) showMissing(paper);
    else if (!loadingPdf) loadPdf(paper);
    body.focus({preventScroll:true});
    for (const element of blockedUnderlay) element.inert = true;
    return true;
  }

  function renderTitle(paper){
    root.querySelector('#readerTitle').innerHTML = '<span>' + esc(paper.title || '未命名') + '</span>' +
      (paper.fileName ? '<span class="rname">' + esc(paper.fileName) + '</span>' : '');
  }

  async function openAtPage(id, page) {
    if (!open(id) || !loadingPdf) return false;
    const revision = jumpRevision;
    const task = loadingPdf;
    const ready = await task;
    return ready && jumpRevision === revision && loadingPdf === task && navigation.goToPage(page);
  }

  function close() {
    if (itemId === null) return;
    closeAI(false);
    itemId = null;
    uploadRevision++;
    jumpRevision++;
    onItemChange();
    root.hidden = true;
    body.classList.remove('blank');
    setLoading(false);
    releasePdf();
    sidebar.clear();
    for (const element of blockedUnderlay) element.inert = false;
    blockedUnderlay = [];
    // Notes participate in search. Reconcile results before restoring the reader opener.
    if (sidebar.hasNoteChanges()) renderLibrary();
    const {act, id} = opener?.dataset || {};
    const isFocusable = element => element && element !== document.body && element.getClientRects().length &&
      !element.closest('[inert]');
    const replacement = act && id && [...(openerPanel || document).querySelectorAll('[data-act][data-id]')]
      .find(button => button.dataset.act === act && button.dataset.id === id && isFocusable(button));
    const target = isFocusable(opener) ? opener : replacement;
    opener = openerPanel = null;
    if (target) target.focus({preventScroll:true});
    else focusWorkspaceTitle();
  }

  async function attachPdf(id, file) {
    if (!library.isOnline()) { notify('未连接本地服务，无法上传 PDF'); return; }
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { notify('只接受 PDF 文件'); return; }
    const form = new FormData();
    form.append('file', file, file.name);
    const revision = ++uploadRevision;
    const isCurrent = () => itemId === id && uploadRevision === revision;
    setLoading(true, '正在上传…');
    try {
      const data = await trackWrite(async () => {
        const res = await request('/api/items/' + encodeURIComponent(id) + '/file', {method:'POST', body:form});
        if (!res.ok) throw new Error('http ' + res.status);
        return res.json();
      });
      const duplicate = data.status === 'duplicate' && data.item_id && data.item_id !== id;
      const targetId = duplicate ? data.item_id : id;
      if (!duplicate || !library.getPaper(targetId)?.hasFile) await refreshPapers();
      if (!isCurrent()) return;
      if (!library.getPaper(targetId)?.hasFile) {
        setLoading(false);
        notify(duplicate ? '这个 PDF 已属于另一条文献，但暂时无法打开。' : '上传后没有找到这个文件');
        return;
      }
      open(targetId);
      if (duplicate) notify('这个文件已经在库里的另一条上，已跳过去');
    } catch (error) {
      if (!isCurrent()) return;
      setLoading(false);
      notify('上传失败，请检查本地服务是否在运行');
    }
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    const action = button?.dataset.act;
    if (action === 'reader-close') close();
    if (action === 'reader-attach') fileInput.click();
    if (action === 'reader-edit-meta' && itemId !== null) editMetadata(itemId, button);
    if (action === 'reader-refresh-meta' && itemId !== null) previewMetadata(itemId, button);
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (itemId !== null && file) attachPdf(itemId, file);
  });

  function keepTabInside(event) {
    const scope = root.querySelector('#readerAiPanel.open') || root;
    const controls = [...scope.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
      .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') &&
        !element.closest('[inert]') && element.getClientRects().length &&
        document.defaultView.getComputedStyle(element).visibility === 'visible');
    const retry = document.querySelector('#library-sync:not([hidden]):not([inert]) button:not(:disabled)');
    if (scope === root && retry) controls.push(retry);
    const active = document.activeElement;
    const boundary = event.shiftKey ? controls.at(0) : controls.at(-1);
    if (controls.includes(active) && active !== boundary) return;
    event.preventDefault();
    const target = event.shiftKey ? controls.at(-1) : controls.at(0);
    (target || scope).focus({preventScroll:true});
  }

  function handleKey(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (sidebar.handleEscape(event.target)) return;
      if (event.target.matches('input,textarea,select')) event.target.blur();
      else close();
      return;
    }
    if (event.target.closest('.reader-tags-pane') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (navigation.handleKey(event)) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if (event.key === 't' || event.key === 'T') { event.preventDefault(); sidebar.toggle(); }
    if (event.key === 'a' || event.key === 'A') { event.preventDefault(); openAI(); }
  }

  return {
    open, openAtPage, close, getPaper, handleKey, keepTabInside,
    isOpen:() => itemId !== null,
    itemId:() => itemId,
    renderSidebar() {
      const paper = getPaper();
      if(paper) renderTitle(paper);
      sidebar.render();
    },
    showSidebar:sidebar.show,
    markNotesReconciled:sidebar.markNotesReconciled,
    syncGroups:sidebar.syncGroups,
    rememberGroup:sidebar.rememberGroup,
  };
}
