import {createReaderTagPicker} from './tag-picker.mjs';

export function createReaderSidebar({root, library, tags, storage, escapeHTML:esc,
  getPaper, canEditNote, onLayoutChange, onHide, renderLibrary, showError, openLibrary}) {
  const document = root.ownerDocument;
  const side = root.querySelector('#readerSide');
  const pane = side.querySelector('.reader-tags-pane');
  const toggleButton = root.querySelector('#readerTagsBtn');
  let visible = true;
  let noteChanged = false;

  const picker = createReaderTagPicker({
    root:pane, storage, escapeHTML:esc, getPaper,
    getTagTree:library.getTagTree, findGroupDef:library.findGroup, isOnline:library.isOnline,
    createGroup:tags.createGroup, persistTag:tags.writePaperTag, toggleStar:tags.toggleStar,
    renderSide:render, renderLibrary, showError, openLibrary,
  });

  function render() {
    const active = document.activeElement;
    const inPane = pane.contains(active);
    const activeId = inPane ? active.id : '';
    const layoutChanged = side.hidden === visible;
    side.hidden = !visible;
    if (layoutChanged) onLayoutChange();
    toggleButton.setAttribute('aria-pressed', String(visible));
    const paper = getPaper();
    if (!visible || !paper) { pane.replaceChildren(); return; }
    const scroll = pane.scrollTop;
    const pending = picker.pendingTags(paper.id);
    const existing = [...new Set([...paper.tags.topic, ...Array.from(pending)
      .filter(([, adding]) => adding).map(([name]) => name)])];

    const tagHTML = existing.map(name => {
      const def = picker.findTag(name)?.tag?.definition;
      return '<span class="tag" style="--c:' + picker.topicColor(name) + '"' +
        (def ? ' title="' + esc(def) + '"' : '') + '><span class="taglabel">' + esc(name) + '</span>' +
        '<button class="tagx" data-act="rt-del-tag" data-name="' + esc(name) +
        '" aria-label="从本文移除标签「' + esc(name) + '」" title="从本文移除"' +
        (pending.has(name) ? ' disabled' : '') + '>×</button></span>';
    }).join('');
    pane.innerHTML = '<div><div class="rs-lab">本文标签 <span class="hint">' +
      (existing.length ? existing.length + ' 个' : '') + '</span>' +
      '<button class="linkbtn sp" data-act="rt-open-lib">标签库</button>' +
      '<button class="rs-st' + (paper.starred ? ' on' : '') + '" data-act="rt-star">' +
      (paper.starred ? '★ 已标' : '☆ 标星') + '</button></div><div class="rs-tags">' +
      (tagHTML || '<span class="none">还没有标签</span>') + '</div></div>' +
      picker.readerTagPickerHTML(existing, pending) +
      '<section id="readerNoteSection"' + (canEditNote(paper.id) ? '' : ' hidden') + '>' +
      '<label class="rs-lab" for="readerNote">我的笔记 <span class="hint">' +
      (library.isOnline() ? '自动保存' : '未连接') + '</span></label>' +
      '<textarea class="note" id="readerNote" data-item-id="' + esc(paper.id) +
      '" rows="5" placeholder="摘录、疑问、可以借鉴的地方…">\n' + esc(paper.note) + '</textarea></section>';

    const next = activeId ? document.getElementById(activeId) :
      inPane && active.dataset.name ? [...pane.querySelectorAll('[data-act][data-name]')].find(button =>
        button.dataset.act === active.dataset.act && button.dataset.name === active.dataset.name) : null;
    if (next && !next.closest('[hidden], [inert]') &&
        (activeId !== 'readerNote' || active.dataset.itemId === paper.id)) {
      next.focus({preventScroll:true});
      if (typeof active.selectionStart === 'number') {
        next.setSelectionRange(active.selectionStart, active.selectionEnd, active.selectionDirection);
        next.scrollTop = active.scrollTop;
      }
    }
    pane.scrollTop = scroll;
  }

  function syncNoteVisibility() {
    pane.querySelector('#readerNoteSection')?.toggleAttribute('hidden', !canEditNote(getPaper()?.id));
  }

  function show() {
    if (visible) return;
    visible = true;
    render();
  }

  function toggle() {
    visible = !visible;
    if (!visible) onHide();
    render();
    const target = visible ? pane.querySelector('#rtName') || pane.querySelector('#rtGroup') ||
      pane.querySelector('#rtNewGroup') : toggleButton;
    target?.focus({preventScroll:true});
  }

  toggleButton.addEventListener('click', toggle);
  pane.addEventListener('input', ({target}) => {
    if (target.id !== 'readerNote') return;
    const paper = getPaper();
    if (paper?.id !== target.dataset.itemId || !canEditNote(paper.id) || paper.note === target.value) return;
    library.schedulePatch(paper.id, {note_md:target.value});
    noteChanged = true;
  });

  return {
    render, show, toggle, syncNoteVisibility,
    clear:() => { picker.resetEditor(); pane.replaceChildren(); },
    resetEditor:picker.resetEditor,
    handleEscape:picker.handleEscape,
    syncGroups:picker.syncGroups,
    rememberGroup:picker.rememberGroup,
    hasNoteChanges:() => noteChanged,
    markNotesReconciled:() => { noteChanged = false; },
  };
}
