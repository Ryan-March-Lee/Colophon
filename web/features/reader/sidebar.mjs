import {createReaderTagPicker} from './tag-picker.mjs';
import {fieldLabel} from '../metadata/fields.mjs';
import * as Retrieval from '../../retrieval.mjs';

export function createReaderSidebar({root, library, tags, storage, escapeHTML:esc,
  getPaper, canEditNote, onLayoutChange, onHide, renderLibrary, showError, openLibrary,
  getNextUntagged, onNextUntagged}) {
  const document = root.ownerDocument;
  const side = root.querySelector('#readerSide');
  const pane = side.querySelector('.reader-tags-pane');
  const toggleButton = root.querySelector('#readerTagsBtn');
  let visible = true;
  let noteChanged = false;
  let taggedNotice = null;

  const picker = createReaderTagPicker({
    root:pane, storage, escapeHTML:esc, getPaper,
    getTagTree:library.getTagTree, findGroupDef:library.findGroup, isOnline:library.isOnline,
    createGroup:tags.createGroup, persistTag:tags.writePaperTag, toggleStar:tags.toggleStar,
    renderSide:render, renderLibrary, showError, openLibrary,
    onTagSaved(paperId, wasUntagged, remove) {
      const after = library.getPaper(paperId);
      if(remove || (after && Retrieval.labelState(after) === 'untagged')) taggedNotice = null;
      else if(wasUntagged && after && Retrieval.labelState(after) === 'tagged') taggedNotice = paperId;
    },
  });

  function resetEditor() {
    picker.resetEditor();
    taggedNotice = null;
  }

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
    const state = Retrieval.labelState(paper);
    const missing = (paper.missing || []).map(fieldLabel);
    const guidance = state === 'review'
      ? '<div class="reader-review-guidance"><span>' + (missing.length ? '待补全：缺 ' + esc(missing.join(' · ')) : '元数据已齐全，等待你核对') + '</span><button class="btn" data-act="reader-complete-meta">补全元数据</button></div>'
      : state === 'untagged' ? '<p class="reader-state-guidance">读完后加几个标签，之后更容易检索。</p>'
      : '<p class="reader-state-guidance tagged">已添加 ' + existing.length + ' 个标签</p>';
    const nextUntagged = taggedNotice === paper.id ? getNextUntagged() : null;
    const completed = taggedNotice === paper.id ? '<div class="reader-tagged-next" role="status">' +
      '<span>这篇已打标，从未打标队列移除</span><button class="btn" data-act="rt-next-untagged">' +
      (nextUntagged ? '打开下一篇未打标' : '返回整理队列') + '</button></div>' : '';
    pane.innerHTML = '<div><div class="rs-lab">本文标签 <span class="hint">' +
      (existing.length ? existing.length + ' 个' : '') + '</span>' +
      '<button class="linkbtn sp" data-act="rt-open-lib">标签库</button>' +
      '<button class="rs-st' + (paper.starred ? ' on' : '') + '" data-act="rt-star">' +
      (paper.starred ? '★ 已标' : '☆ 标星') + '</button></div><div class="rs-tags">' +
      (tagHTML || '<span class="none">还没有标签</span>') + '</div></div>' +
      guidance + completed +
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
  pane.addEventListener('click', event => {
    const action = event.target.closest('[data-act]')?.dataset.act;
    if(action === 'rt-next-untagged'){
      event.stopPropagation();
      onNextUntagged();
    }
  });
  pane.addEventListener('input', ({target}) => {
    if (target.id !== 'readerNote') return;
    const paper = getPaper();
    if (paper?.id !== target.dataset.itemId || !canEditNote(paper.id) || paper.note === target.value) return;
    library.schedulePatch(paper.id, {note_md:target.value});
    noteChanged = true;
  });

  return {
    render, show, toggle, syncNoteVisibility,
    clear:() => { picker.resetEditor(); taggedNotice = null; pane.replaceChildren(); },
    resetEditor,
    handleEscape:picker.handleEscape,
    syncGroups:picker.syncGroups,
    rememberGroup:picker.rememberGroup,
    hasNoteChanges:() => noteChanged,
    markNotesReconciled:() => { noteChanged = false; },
  };
}
