import {UNFILED} from '../../retrieval.mjs';
import {tagColor} from '../../library/tag-color.mjs';

export function createReaderTagPicker({
  getTagTree, findGroupDef, escapeHTML, storage, root,
  getPaper, isOnline, createGroup, persistTag, renderSide, renderLibrary, showError,
  toggleStar, openLibrary, onTagSaved,
}) {
  let groupSel = null;
  let editor = null;
  const pendingByPaper = new Map();
  const select = selector => root.querySelector(selector);

  function findTag(name) {
    const {groups, unfiled} = getTagTree();
    for (const group of groups) {
      for (const tag of group.tags || []) {
        if (tag.name === name) return {group, tag};
      }
    }
    for (const tag of unfiled) {
      if (tag.name === name) return {group: null, tag};
    }
    return null;
  }

  function topicColor(name) {
    const hit = findTag(name);
    return tagColor(hit?.group, hit?.tag);
  }

  function groupPickerHTML() {
    const {groups, unfiled} = getTagTree();
    const optionsGroups = unfiled.length || groupSel === UNFILED ? [...groups, findGroupDef(UNFILED)] : groups;
    const options = optionsGroups.map((group) => '<option value="' + escapeHTML(group.id) + '"' +
      (group.id === groupSel ? ' selected' : '') + '>' + escapeHTML(group.name) + '</option>').join('');
    return '<div class="rs-add">' + (optionsGroups.length ?
      '<select id="rtGroup" aria-label="标签分组"' + (editor?.busy ? ' disabled' : '') + '><option value="" disabled' +
      (groupSel ? '' : ' selected') + '>选择分组</option>' + options + '</select>' : '') +
      '<button id="rtNewGroup" class="' + (optionsGroups.length ? 'linkbtn' : 'btn primary') +
      '" data-act="rt-new-group">＋ 新建分组</button></div>';
  }

  function loadGroupPref() {
    try {
      const saved = storage.getItem('colophon.group');
      if (saved === UNFILED ? getTagTree().unfiled.length : saved && findGroupDef(saved)) return saved;
    } catch (error) {
      // Storage is optional; the picker still works for this session.
    }
    return null;
  }

  function rememberGroup(id) {
    if (!id) return;
    groupSel = id;
    if (id === UNFILED) return;
    try {
      storage.setItem('colophon.group', id);
    } catch (error) {
      // Storage is optional; the picker still works for this session.
    }
  }

  function selectReaderGroup(id) {
    rememberGroup(id);
    resetEditor();
  }

  function syncGroups() {
    if (!findGroupDef(groupSel)) groupSel = loadGroupPref();
  }

  function resetEditor() {
    editor = null;
  }

  function readerGroupTagsHTML(existing, pending, group) {
    const onPaper = new Set(existing);
    const tags = group.tags.slice().sort((left, right) => left.name.localeCompare(right.name, 'zh'));
    return '<div class="rs-quick" role="group" aria-label="' + escapeHTML(group.name) + '的标签">' + tags.map((tag) => {
      const has = onPaper.has(tag.name);
      return '<button class="qtag' + (has ? ' has' : '') + '"' +
        ' data-act="rt-quick" data-name="' + escapeHTML(tag.name) + '"' +
        ' style="--c:' + tagColor(group, tag) + '"' +
        (has || pending?.has(tag.name) ? ' disabled aria-label="' + escapeHTML(tag.name) + (has ? '，已添加' : '，保存中') + '"' : '') +
        (tag.definition ? ' title="' + escapeHTML(tag.definition) + '"' : '') + '>' +
        (has ? '<span aria-hidden="true">✓</span>' : '') + escapeHTML(tag.name) +
      '</button>';
    }).join('') + '<button id="rtNewTag" class="qtag rs-plus" data-act="rt-new-tag"' +
      ' aria-label="新建标签" title="新建标签">' + (tags.length ? '＋' : '＋ 新建标签') + '</button></div>';
  }

  function readerTagPickerHTML(existing, pending) {
    const group = findGroupDef(groupSel);
    const creatingGroup = editor?.kind === 'group';
    let body = creatingGroup ? '' : groupPickerHTML() + (group ? readerGroupTagsHTML(existing, pending, group) : '');
    if (editor) {
      const label = creatingGroup ? '分组名称' : '标签名称';
      const submit = creatingGroup ? '创建分组' : '创建并添加';
      body += '<form id="rtEditor" class="rs-add">' +
        '<input id="rtName" aria-label="' + label + '" placeholder="' + label +
        '" autocomplete="off" maxlength="120" value="' + escapeHTML(editor.draft) + '"' +
        (editor.busy ? ' readonly' : '') + '>' +
        '<button class="btn primary" type="submit"' + (editor.busy ? ' disabled' : '') + '>' +
        (editor.busy ? '保存中…' : submit) + '</button>' +
        '<button class="linkbtn" type="button" data-act="rt-cancel-editor"' +
        (editor.busy ? ' disabled' : '') + '>取消</button></form>';
      if (editor.message) {
        body += '<p id="rtMessage" class="rs-message" role="status">' + escapeHTML(editor.message) +
          (editor.groupId && findGroupDef(editor.groupId) ? ' <button class="linkbtn" data-act="rt-switch-group">切换到该组</button>' : '') + '</p>';
      }
    }
    return '<div class="rs-tag-picker"><div class="rs-lab">添加标签</div>' + body + '</div>';
  }

  function openEditor(kind) {
    if (editor?.busy) return;
    if (editor?.kind !== kind) editor = {kind, draft:'', message:''};
    renderSide();
    select('#rtName')?.focus();
  }

  function cancelEditor() {
    if (!editor || editor.busy) return;
    const {kind} = editor;
    resetEditor();
    renderSide();
    select(kind === 'group' ? '#rtNewGroup' : '#rtNewTag')?.focus({preventScroll:true});
  }

  async function submitEditor() {
    const draft = editor;
    const paper = getPaper();
    if (!draft || draft.busy || !paper) return;
    const name = draft.draft.trim();
    const creatingGroup = draft.kind === 'group';
    const groupId = groupSel;
    draft.groupId = null;
    if (!name || (!creatingGroup && !findGroupDef(groupId))) {
      draft.message = name ? '请先选择标签分组。' : (creatingGroup ? '请输入分组名称。' : '请输入标签名称。');
      renderSide();
      select('#rtName')?.focus();
      return;
    }
    draft.busy = true;
    draft.message = '';
    renderSide();
    try {
      if (creatingGroup) {
        const group = await createGroup(name);
        const active = editor === draft;
        if (active) selectReaderGroup(group.id);
        renderLibrary();
        if (active) select('#rtNewTag')?.focus();
        return;
      }
      await saveTag(paper.id, name, {groupId});
      if (editor !== draft) return;
      resetEditor();
      renderSide();
      select('#rtNewTag')?.focus();
    } catch (error) {
      if (editor !== draft) return;
      draft.busy = false;
      draft.message = error instanceof TypeError ? '保存失败，请重试。' : error.message;
      draft.groupId = error.groupId;
      renderSide();
      select('#rtName')?.focus();
    }
  }

  async function saveTag(paperId, name, {groupId, remove = false, quick = false}) {
    if (!isOnline()) throw new Error('未连接本地服务，请重试');
    const pending = pendingByPaper.get(paperId) || new Map();
    if (pending.has(name)) throw new Error('这个标签正在保存，请稍后重试');
    pendingByPaper.set(paperId, pending);
    // A quick add shows the chip while its write is queued.
    pending.set(name, quick);
    renderSide();
    const paperBefore = getPaper();
    const wasUntagged = paperBefore?.id === paperId && !paperBefore.needsReview &&
      !(paperBefore.topicIds?.length || paperBefore.tags?.topic?.length);
    try {
      await persistTag(paperId, name, {groupId, remove});
      onTagSaved?.(paperId, wasUntagged, remove);
    } finally {
      pending.delete(name);
      if (!pending.size) pendingByPaper.delete(paperId);
      renderLibrary();
    }
  }

  async function editPaperTag(button, remove) {
    const paper = getPaper();
    if (!paper || button.disabled) return;
    const tags = Array.from(root.querySelectorAll('.rs-quick [data-act="rt-quick"]'));
    const nextName = tags.slice(tags.indexOf(button) + 1).find(tag => !tag.disabled)?.dataset.name;
    try {
      const saving = saveTag(paper.id, button.dataset.name, {groupId:groupSel, remove, quick:!remove});
      if (remove) {
        (select('#rtGroup') || select('#rtNewGroup'))?.focus({preventScroll:true});
      } else {
        const available = Array.from(root.querySelectorAll('.rs-quick [data-act="rt-quick"]:not(:disabled)'));
        (available.find(tag => tag.dataset.name === nextName) || select('#rtNewTag'))?.focus({preventScroll:true});
      }
      await saving;
    } catch (error) {
      showError(error instanceof TypeError ? '标签保存失败，请重试' : error.message);
    }
  }

  function bindEvents() {
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-act]');
      const action = button?.dataset.act;
      if (!action?.startsWith('rt-')) return;
      event.stopPropagation();
      switch (action) {
        case 'rt-new-group': openEditor('group'); break;
        case 'rt-new-tag': openEditor('tag'); break;
        case 'rt-cancel-editor': cancelEditor(); break;
        case 'rt-switch-group':
          if (editor?.groupId) {
            selectReaderGroup(editor.groupId);
            renderSide();
            (select('.rs-quick [data-act="rt-quick"]:not(:disabled)') || select('#rtNewTag') || select('#rtGroup'))?.focus();
          }
          break;
        case 'rt-quick': return editPaperTag(button, false);
        case 'rt-del-tag': return editPaperTag(button, true);
        case 'rt-star':
          toggleStar(getPaper()?.id);
          renderLibrary();
          select('[data-act="rt-star"]')?.focus({preventScroll:true});
          break;
        case 'rt-open-lib': openLibrary(button); break;
      }
    });
    root.addEventListener('submit', event => {
      if (event.target.id !== 'rtEditor') return;
      event.stopPropagation();
      event.preventDefault();
      return submitEditor();
    });
    root.addEventListener('change', event => {
      if (event.target.id !== 'rtGroup') return;
      event.stopPropagation();
      if (!findGroupDef(event.target.value)) return;
      selectReaderGroup(event.target.value);
      renderSide();
    });
    root.addEventListener('input', event => {
      if (event.target.id !== 'rtName') return;
      event.stopPropagation();
      if (!editor) return;
      editor.draft = event.target.value;
      editor.message = '';
      editor.groupId = null;
      select('#rtMessage')?.remove();
    });
  }

  function handleEscape(target) {
    if (!editor || !target.closest('.rs-tag-picker')) return false;
    cancelEditor();
    return true;
  }

  function pendingTags(paperId) {
    return new Map(pendingByPaper.get(paperId));
  }

  if (root) bindEvents();
  return Object.freeze({
    findTag,
    groupPickerHTML,
    loadGroupPref,
    readerGroupTagsHTML,
    readerTagPickerHTML,
    rememberGroup,
    selectReaderGroup,
    syncGroups,
    resetEditor,
    handleEscape,
    pendingTags,
    topicColor,
  });
}
