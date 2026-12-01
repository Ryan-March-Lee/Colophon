import {transferIcon} from './icons.mjs';

export function createFileBrowser({dialog, requestJSON, escapeHTML:esc}){
  const {root} = dialog;
  const $ = selector => root.querySelector(selector);
  const $$ = selector => [...root.querySelectorAll(selector)];
  let location = null;
  let locationKind = null;
  let roots = [];
  let session = null;
  let sequence = 0;
  let loading = false;
  let directoryError = '';
  const selected = new Set();
  const panel = {close};

  function open(anchor, options){
    const previousLocation = location;
    if(locationKind !== options.kind) location = null;
    session = {anchor, ...options};
    selected.clear();
    dialog.open(panel);
    return loadLocation(previousLocation?.path, !previousLocation);
  }

  function close(){
    if(!dialog.isOpen(panel) || session.status().busy) return;
    const {anchor} = session;
    sequence++;
    loading = false;
    session = null;
    dialog.close(panel, anchor);
  }

  async function loadLocation(path, startAtDesktop = false){
    const seq = ++sequence;
    const {kind} = session;
    session.onNavigate();
    loading = true;
    directoryError = '';
    render();
    const current = () => seq === sequence && dialog.isOpen(panel);
    const list = path => requestJSON('/api/fs/list?kind=' + kind + (path ? '&path=' + encodeURIComponent(path) : ''));
    try{
      const data = await list(path);
      if(!current()) return;
      location = data;
      locationKind = kind;
      selected.clear();
      if(!data.path) roots = data.roots;
      const desktop = startAtDesktop && roots.find(entry => entry.kind === 'desktop');
      if(desktop){
        const contents = await list(desktop.path);
        if(current()) location = contents;
      }
    }catch(error){
      if(current()) directoryError = error.message;
    }finally{
      if(current()){
        loading = false;
        render();
      }
    }
  }
  function render(){
    if(!dialog.isOpen(panel)) return;
    const {busy:submitting, message} = session.status();
    const busy = loading || submitting;
    const disabled = busy ? ' disabled' : '';
    const sharing = session.kind === 'share';
    const locationName = roots.find(entry => entry.path === location?.path)?.name;
    const shortcut = entry => '<button data-act="import-enter" data-path="' + esc(entry.path) + '"' + disabled +
      (entry.path === location?.path ? ' aria-current="location"' : '') + ' title="' + esc(entry.path) + '">' +
      transferIcon(entry.kind) + '<span class="impname">' + esc(entry.name) + '</span></button>';
    const sidebar = roots.filter(entry => entry.kind !== 'drive').map(shortcut).join('') +
      (roots.some(entry => entry.kind === 'drive') ? '<h4>此电脑</h4>' +
        roots.filter(entry => entry.kind === 'drive').map(shortcut).join('') : '');
    const directoryRow = (entry, hint) =>
      '<button class="improw" data-act="import-enter" data-path="' + esc(entry.path) + '"' + disabled + '>' +
        transferIcon(entry.kind) + '<span class="impname">' + esc(entry.name) + '</span>' +
        '<span class="impsize">' + esc(hint) + '</span></button>';
    let rows = '';
    if(location?.path){
      rows = location.dirs.map(entry => directoryRow(entry, '文件夹')).join('') +
        location.files.map(file => '<label class="improw" title="' + esc(file.name) + '">' +
          '<input type="' + (sharing ? 'radio' : 'checkbox') + '" name="import-file" data-import-check data-path="' + esc(file.path) + '"' +
          (selected.has(file.path) ? ' checked' : '') + disabled + '>' +
          '<span class="impname">' + esc(file.name) + '</span><span class="impsize">' + (sharing ? '分享包' : 'PDF') + '</span></label>').join('');
    }else if(location){
      rows = location.roots.map(entry => directoryRow(entry, entry.path)).join('');
    }

    const status = directoryError || message;
    root.classList.add('open');
    root.innerHTML = '<div class="modal-card import-card" role="dialog" aria-modal="true" aria-labelledby="importTitle" tabindex="-1">' +
      '<div class="mhead"><h3 id="importTitle">' + (sharing ? '导入文献分享包' : '导入 PDF 或文件夹') + '</h3>' +
        '<button class="btn icon" data-act="import-close" aria-label="关闭" title="关闭"' +
          (submitting ? ' disabled' : '') + '>×</button></div>' +
      '<div class="importbar"><button class="btn tiny icon" data-act="import-roots" title="常用位置" aria-label="常用位置"' +
        disabled + '>' + transferIcon('home') + '</button>' +
        '<button class="btn tiny icon" data-act="import-up" title="上一级" aria-label="上一级"' +
        (location?.parent && !busy ? '' : ' disabled') + '>' + transferIcon('up') + '</button>' +
        '<div class="importpath" title="' + esc(location?.path || '') + '">' +
        esc(locationName ? locationName + (locationName !== location.path ? '  ›  ' + location.path : '') : location?.path || '常用位置') + '</div></div>' +
      '<div class="importpane"><nav class="importnav" aria-label="常用位置与磁盘">' + sidebar + '</nav>' +
        '<div class="importbody" aria-busy="' + busy + '">' +
        '<div class="impcolumns"><span>名称</span><span>' + (location?.path ? '类型' : '位置') + '</span></div>' +
        ((busy ? '' : rows) || '<div class="impempty">' + (loading ? '正在读取…' : submitting ? '正在处理…' : location?.path ? '没有子文件夹或' + (sharing ? '分享包' : ' PDF') : '没有可显示的位置') +
          '</div>') + '</div></div>' +
      (status ? '<p class="impmessage" role="status">' + esc(status) + '</p>' : '') +
      '<div class="importfoot"><div class="importsum"><span id="importCount" role="status"></span>' +
        (location?.files.length && !busy && !sharing ? ' · <button class="linkbtn" data-act="import-all"></button>' : '') + '</div>' +
        '<div class="importacts"><button class="btn primary" data-act="import-selected"></button>' +
        (sharing ? '' : '<button class="btn" data-act="import-folder"' + (location?.path && !busy ? '' : ' disabled') +
          '>导入当前文件夹（含子文件夹）</button>') + '</div></div></div>';
    paintSelection();
    $('.import-card').focus({preventScroll:true});
  }

  function paintSelection(){
    const {busy} = session.status();
    const sharing = session.kind === 'share';
    const count = selected.size;
    $('#importCount').textContent = busy ? '正在导入…' : loading ? '正在读取…' : location?.path
      ? (location.truncated ? '仅显示前 ' : '') + location.files.length + (sharing ? ' 个分享包 · 已选 ' : ' 个 PDF · 已选 ') + count
      : '选择一个位置';
    const button = $('[data-act="import-selected"]');
    button.disabled = !count || loading || busy;
    button.textContent = sharing ? '预览导入' : '导入选中的 PDF' + (count ? '（' + count + '）' : '');
    const all = $('[data-act="import-all"]');
    if(all) all.textContent = count === location.files.length ? '取消全选' : '全选';
  }

  function toggleSelection(){
    const checked = selected.size !== location.files.length;
    selected.clear();
    if(checked) location.files.forEach(file => selected.add(file.path));
    $$('[data-import-check]').forEach(input => { input.checked = checked; });
    paintSelection();
  }

  root.addEventListener('click', event => {
    if(!dialog.isOpen(panel)) return;
    const button = event.target.closest('button[data-act]');
    if(!button || button.disabled) return;
    const {act, path} = button.dataset;
    if(act === 'import-close'){ close(); return; }
    if(session.status().busy || loading) return;
    if(act === 'import-roots') loadLocation();
    else if(act === 'import-up') loadLocation(location?.parent);
    else if(act === 'import-enter') loadLocation(path);
    else if(act === 'import-all') toggleSelection();
    else if(act === 'import-selected'){
      const paths = [...selected];
      directoryError = '';
      session.onSelect(session.kind === 'share' ? paths[0] : paths, session.anchor);
    }else if(act === 'import-folder'){
      directoryError = '';
      session.onFolder(location.path);
    }
  });

  root.addEventListener('change', event => {
    const input = event.target;
    if(!dialog.isOpen(panel) || loading || session.status().busy || !input.matches('[data-import-check]')) return;
    if(session.kind === 'share') selected.clear();
    if(input.checked) selected.add(input.dataset.path);
    else selected.delete(input.dataset.path);
    paintSelection();
  });

  return {open, close, render};
}
