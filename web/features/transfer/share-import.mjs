import {transferIcon} from './icons.mjs';

export function createShareImport({dialog, browser, pdfImport, imports, escapeHTML:esc, isOnline, notify, refreshLibrary, onImported}){
  const {root} = dialog;
  const panel = {close};
  let view = null;

  function open(anchor){
    if(!isOnline()){ notify('连不上本地服务'); return; }
    view = {mode:'choose', anchor, busy:false, message:''};
    dialog.open(panel);
    render();
  }

  function close(){
    if(!dialog.isOpen(panel) || view.busy) return;
    const {anchor} = view;
    view = null;
    dialog.close(panel, anchor);
  }

  function browse(){
    const {anchor} = view;
    view = null;
    const submission = {busy:false, message:''};
    browser.open(anchor, {
      kind:'share', status:() => submission,
      onNavigate:() => { submission.message = ''; },
      onSelect:previewFile,
    });

    async function previewFile(path, anchor){
      submission.busy = true;
      submission.message = '';
      browser.render();
      let preview;
      try{
        preview = await imports.importShare({path});
      }catch(error){
        submission.message = error.message;
      }finally{
        submission.busy = false;
      }
      if(!preview){
        browser.render();
        return;
      }
      view = {mode:'preview', anchor, path, preview, busy:false, message:''};
      dialog.open(panel);
      render();
    }
  }

  async function submitPreview(confirm){
    const {path, preview, message} = view;
    if(confirm && (message || (!preview.added && !preview.merged))) return;
    view.busy = true;
    view.message = '';
    render();
    let data;
    try{
      data = await imports.importShare(confirm ? {path, token:preview.token} : {path});
    }catch(error){
      view.message = error.message;
    }finally{
      view.busy = false;
    }
    if(!data || !confirm){
      if(data) view.preview = data;
      render();
      return;
    }
    close();
    await refreshLibrary();
    const shown = onImported?.({imported:data.added + data.merged, added:data.added, merged:data.merged,
      conflicts:data.conflicts, pdfsAttached:data.pdfsAttached || 0});
    const pdfNote = data.pdfsAttached ? '；已挂载 ' + data.pdfsAttached + ' 篇原文件' : '';
    if(!shown) notify('分享包已导入：新增 ' + data.added + ' 篇，合并 ' + data.merged + ' 篇，跳过冲突 ' + data.conflicts.length + ' 篇' + pdfNote);
    else if(data.conflicts.length) notify('跳过冲突 ' + data.conflicts.length + ' 篇');
  }

  function render(){
    if(!dialog.isOpen(panel)) return;
    const {mode, busy, message} = view;
    const choosing = mode === 'choose';
    const disabled = busy ? ' disabled' : '';
    const title = choosing ? '导入文献' : '预览导入';
    const variant = choosing ? ' share-choice-card' : '';
    const body = choosing ? '<div class="share-choice">' +
      '<button data-act="share-browse" data-kind="pdf"><span class="share-choice-icon">' + transferIcon('folder') + '</span><strong>PDF 或文件夹</strong><small>本地 PDF</small></button>' +
      '<button data-act="share-browse" data-kind="share"><span class="share-choice-icon">' + transferIcon('package') + '</span><strong>文献分享包</strong><small>.colophon.json / .colophon.zip</small></button></div>' :
      renderPreview(disabled);
    root.classList.add('open');
    root.innerHTML = '<div class="modal-card import-card' + variant + '" role="dialog" aria-modal="true" aria-labelledby="shareTitle" tabindex="-1">' +
      '<div class="mhead"><h3 id="shareTitle">' + title + '</h3><button class="btn icon" data-act="share-close" aria-label="关闭"' + disabled + '>×</button></div>' + body +
      (message ? '<p class="impmessage" role="status">' + esc(message) + '</p>' : '') + '</div>';
    root.querySelector('.import-card').focus({preventScroll:true});
  }

  function renderPreview(disabled){
    const {path, busy, message, preview:{added, merged, conflicts, hasNotes, pdfs}} = view;
    return '<div class="share-body"><p>' + esc(path.split(/[\\/]/).at(-1)) + '</p><p>新增 ' + added + ' 篇 · 合并 ' + merged +
      ' 篇 · 跳过冲突 ' + conflicts.length + ' 篇</p>' + (hasNotes ? '<p>此分享包含有个人笔记，仅填充本地空笔记。</p>' : '') +
      (pdfs ? '<p>此分享包含有 ' + pdfs + ' 篇文献原文件，确认导入后会自动挂到对应文献。</p>' : '') +
      (conflicts.length ? '<ul class="share-conflicts">' + conflicts.map(rec => '<li>' + esc(rec.title + '：' + rec.reason) + '</li>').join('') + '</ul>' : '') + '</div>' +
      '<div class="importfoot"><button class="btn" data-act="share-browse" data-kind="share"' + disabled + '>重新选文件</button>' +
      (message ? '<button class="btn" data-act="share-repreview"' + disabled + '>重新预览</button>' : '') +
      '<button class="btn primary" data-act="share-commit"' + (busy || message || (!added && !merged) ? ' disabled' : '') + '>' +
      (busy ? '正在处理…' : '确认导入') + '</button></div>';
  }

  root.addEventListener('click', event => {
    if(!dialog.isOpen(panel) || view.busy) return;
    const button = event.target.closest('button[data-act]');
    if(!button || button.disabled) return;
    const {act, kind} = button.dataset;
    if(act === 'share-close') close();
    else if(act === 'share-browse' && kind === 'pdf'){
      const {anchor} = view;
      view = null;
      pdfImport.open(anchor);
    }else if(act === 'share-browse') browse();
    else if(act === 'share-repreview') submitPreview(false);
    else if(act === 'share-commit') submitPreview(true);
  });

  root.ownerDocument.addEventListener('click', event => {
    const trigger = event.target.closest('[data-act="import"]');
    if(trigger && !dialog.isOpen()) open(trigger);
  });

  return Object.freeze({open});
}
