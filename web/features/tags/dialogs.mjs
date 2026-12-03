import {UNFILED} from '../../retrieval.mjs';
import {tagColor} from '../../library/tag-color.mjs';

export function createTagDialogs({dialog:surface, library, tags, escapeHTML:esc, notify:toast,
  refreshPapers, renderLibrary, renderReader, returnToTags, replaceTagFilter, rememberGroup, focusWorkspaceTitle}) {
  const root = surface.root;
  const $ = (selector, element = root) => element.querySelector(selector);
  const $$ = (selector, element = root) => [...element.querySelectorAll(selector)];
  const state = {dialog:null};
  let definitionRequest = 0;
  const findTagById = library.findTag;
  const findGroupDef = library.findGroup;
  const refreshGroups = library.refreshGroups;
  const renderAll = renderLibrary;
  const panel = {render:() => { if(!root.hasChildNodes()) renderModal(); }, close:closeDialog};

  function show(dialog){
    clearLibraryDrag();
    state.dialog = dialog;
    if(surface.isOpen(panel)) renderModal();
    else surface.open(panel);
  }

  function renderModal(){
    if(!surface.isOpen(panel)) return;
    const kind = state.dialog.kind;
    if(state.dialog.busy && ['create-group', 'tag-def', 'delete-group'].includes(kind) && root.hasChildNodes()) return;
    if(kind === 'tag-def') renderTagDefDialog();
    else if(kind === 'rename-tag') renderTagRenameDialog();
    else renderGroupDialog();
    if(['move-tag', 'pick-tag-group', 'delete-tag', 'delete-group'].includes(kind)){
      ($('[data-act="dialog-cancel"]:not(:disabled)') || $('[role="alertdialog"]'))?.focus({preventScroll:true});
    }
  }

  async function openTagDefDialog(tagId, name){
    // 先取一次最新标签树：弹层里的预填必须是库里的值，
    // 否则一个过期的空定义会把用户之前写的定义覆盖掉。
    const sequence = ++definitionRequest;
    const opener = $('[data-act="tag-def"][data-id="' + CSS.escape(tagId) + '"]');
    const refreshed = await refreshGroups();
    if(sequence !== definitionRequest || !opener?.isConnected || opener.closest('[hidden]')) return;
    if(!refreshed){ toast('无法读取标签定义，请重试'); return; }
    const hit = findTagById(tagId);
    if(!hit) return;
    const def = (hit && hit.tag && hit.tag.definition) || '';
    show({kind:'tag-def', tagId, name:hit.tag.name || name, definition:def,
      libraryScroll:$('.settings-content').scrollTop});
  }

  /* 一句话定义属于标签：它压的是一个概念，不是一篇文献。 */
  function renderTagDefDialog(){
    const modal = root;
    const d = state.dialog || {};
    modal.classList.add('open');
    modal.innerHTML = '<div class="modal-card" role="dialog" aria-modal="true" tabindex="-1" aria-labelledby="tagDefTitle" style="width:min(460px,92vw)">' +
      '<div class="mhead"><div><h3 id="tagDefTitle">「' + esc(d.name) + '」的一句话定义</h3>' +
        '<p>让它说清这个标签收什么。它会出现在标签库的悬停提示里，不进检索。</p></div></div>' +
      '<div class="groupbar">' +
        '<input id="tagDefInput" maxlength="120" placeholder="如「数字预失真，用于功放线性化」" value="' + esc(d.definition || '') + '" autocomplete="off">' +
      '</div>' +
      '<div class="metafoot">' +
        '<button class="btn" data-act="dialog-cancel">取消</button>' +
        '<button class="btn primary" data-act="dialog-confirm">保存定义</button>' +
      '</div>' +
    '</div>';
    const input = $('#tagDefInput');
    input.focus();
    input.select();
  }

  function openLibraryDialog(kind, id, name, count){
    show({kind, tagId:id, name, count, libraryScroll:$('.settings-content')?.scrollTop});
  }

  function openTagRenameDialog(tagId){
    const hit = findTagById(tagId);
    if(!hit) return;
    show({kind:'rename-tag', tagId, name:hit.tag.name, draft:hit.tag.name,
      libraryScroll:$('.settings-content').scrollTop});
    $('#tagRenameInput').select();
  }

  function renderTagRenameDialog(){
    const d = state.dialog;
    const modal = root;
    const plan = d.plan;
    const target = plan?.target;
    const title = plan ? (target ? '合并标签？' : '确认重命名？') : '重命名标签「' + d.name + '」';
    const group = esc((target || plan?.source)?.group_name ?? '未分组');
    let impact = '';
    if(target){
      impact = '「<b>' + esc(plan.name) + '</b>」已存在。将「' + esc(plan.source.name) + '」并入该标签，' +
        '归入「' + group + '」，合并后共关联 ' + plan.item_count + ' 篇文献，重复关联只保留一次。';
      if(plan.source.definition && target.definition && plan.source.definition !== target.definition){
        impact += '<br>原定义：' + esc(plan.source.definition) + '<br>保留的定义：' + esc(target.definition);
      }
    }else if(plan){
      impact = '将「' + esc(plan.source.name) + '」改为「<b>' + esc(plan.name) + '</b>」，' +
        '保留原分组「' + group + '」和 ' + plan.item_count + ' 篇文献的关联。';
    }
    const disabled = d.busy ? ' disabled' : '';
    const submitLabel = plan ? (target ? '确认合并' : '确认改名') : '继续';
    modal.classList.add('open');
    modal.innerHTML = '<form id="tagRenameForm" class="modal-card tag-rename-card" role="' + (plan ? 'alertdialog' : 'dialog') +
      '" tabindex="-1" aria-modal="true" aria-labelledby="tagRenameTitle"' + (plan ? ' aria-describedby="tagRenameImpact"' : '') + '>' +
      '<div class="mhead"><div><h3 id="tagRenameTitle">' + esc(title) + '</h3>' +
      (plan ? '<p id="tagRenameImpact">' + impact + '</p>' : '') + '</div></div>' +
      (plan ? '' : '<div class="groupbar"><input id="tagRenameInput" aria-label="新标签名" maxlength="120" autocomplete="off" value="' +
        esc(d.draft) + '"' + disabled + '></div>') +
      (d.message ? '<p class="lib-move-error" role="alert">' + esc(d.message) + '</p>' : '') +
      '<div class="metafoot">' +
        '<button type="button" class="btn" data-act="dialog-cancel"' + disabled + '>取消</button>' +
        (plan && !d.stale ? '<button type="button" class="btn" data-act="tag-rename-back"' + disabled + '>返回修改</button>' : '') +
        '<button type="submit" class="btn primary"' + (d.stale ? ' disabled' : disabled) + '>' +
          (d.busy ? (plan ? '保存中…' : '检查中…') : submitLabel) + '</button>' +
      '</div></form>';
    const focusTarget = d.busy ? $('#tagRenameForm') : (plan ? $('[data-act="dialog-cancel"]', modal) : $('#tagRenameInput'));
    focusTarget.focus({preventScroll:true});
  }

  function renderGroupDialog(){
    const modal = root;
    const d = state.dialog || {};
    const groups = library.getTagTree().groups || [];
    modal.classList.add('open');

    if(d.kind === 'create-group'){
      modal.innerHTML = '<div class="modal-card" role="dialog" aria-modal="true" tabindex="-1" aria-labelledby="libNewGroupTitle" style="width:min(460px,92vw)">' +
        '<div class="mhead"><h3 id="libNewGroupTitle">新建组</h3></div>' +
        '<div class="groupbar">' +
          '<input id="libNewGroupName" placeholder="组名，如「功放组」" autocomplete="off" maxlength="120">' +
        '</div>' +
        '<div class="metafoot">' +
          '<button class="btn" data-act="dialog-cancel">取消</button>' +
          '<button class="btn primary" data-act="dialog-confirm">建组</button>' +
        '</div>' +
      '</div>';
      $('#libNewGroupName').focus();
      return;
    }

    if(d.kind === 'delete-group' || d.kind === 'delete-tag'){
      const subject = d.kind === 'delete-tag' ? '标签' : '组';
      const impact = d.kind === 'delete-tag'
        ? (d.count ? '将从 ' + d.count + ' 篇文献中移除这个标签，文献和 PDF 会保留。' : '当前有 0 篇文献使用这个标签。') + ' 此操作无法撤销。'
        : '组里的标签会退回未分组，标签本身不会被删掉。';
      const disabled = d.busy ? ' disabled' : '';
      modal.innerHTML = '<div class="modal-card" role="alertdialog" tabindex="-1" aria-modal="true" aria-labelledby="libDeleteTitle" aria-describedby="libDeleteImpact" style="width:min(460px,92vw)">' +
        '<div class="mhead"><div><h3 id="libDeleteTitle">删除' + subject + '「' + esc(d.name) + '」？</h3>' +
          '<p id="libDeleteImpact">' + (d.message ? esc(d.message) + ' ' : '') + impact + '</p></div></div>' +
        '<div class="metafoot">' +
          '<button class="btn" data-act="dialog-cancel"' + disabled + '>取消</button>' +
          '<button class="btn primary" data-act="dialog-confirm" style="background:var(--warn);border-color:var(--warn)"' + disabled + '>' +
            (d.busy ? '删除中…' : '删除' + subject) + '</button>' +
        '</div>' +
      '</div>';
      return;
    }

    if(d.kind === 'move-tag'){
      modal.innerHTML = '<div class="modal-card" role="alertdialog" tabindex="-1" aria-modal="true" aria-labelledby="libMoveTitle" aria-describedby="libMoveImpact" style="width:min(460px,100%)">' +
        '<div class="mhead"><div><h3 id="libMoveTitle">移动标签「' + esc(d.name) + '」？</h3>' +
          '<p id="libMoveImpact">从「<b>' + esc(d.sourceName) + '</b>」移到「<b>' + esc(d.targetName) + '</b>」。' +
          '此操作会改变标签在整库中的分组。已关联的文献会保留这个标签。</p></div></div>' +
        (d.message ? '<p class="lib-move-error" role="alert">' + esc(d.message) + '</p>' : '') +
        '<div class="metafoot">' +
          '<button class="btn" data-act="dialog-cancel"' + (d.busy ? ' disabled' : '') + '>取消</button>' +
          '<button class="btn primary" data-act="dialog-confirm"' + (d.busy || d.stale ? ' disabled' : '') + '>' +
            (d.busy ? '移动中…' : '确认移动') + '</button>' +
        '</div>' +
      '</div>';
      return;
    }

    const destinations = groups.concat(findGroupDef(UNFILED)).filter(g => g.id !== d.sourceId);
    modal.innerHTML = '<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="libPickTitle" style="width:min(460px,100%)">' +
      '<div class="mhead"><h3 id="libPickTitle">移动标签「' + esc(d.name) + '」</h3></div>' +
      '<div class="pickgrouplist">' + destinations.map(function(g){
        return '<button class="pickgroup" data-act="dialog-pick-group" data-id="' + esc(g.id) +
          '" style="--c:' + tagColor(g) + '">' +
          '<span class="gdot"></span>' + esc(g.name) +
          '<span class="cnt">' + g.tags.length + ' 个标签</span></button>';
      }).join('') + '</div>' +
      '<div class="metafoot"><button class="btn" data-act="dialog-cancel">取消</button></div>' +
    '</div>';
  }

  function chooseTagDestination(tagId){
    const hit = findTagById(tagId);
    if(!hit) return;
    const sourceId = hit.group?.id ?? UNFILED;
    show({kind:'pick-tag-group', tagId, name:hit.tag.name, sourceId,
      libraryScroll:$('#settings-tags').parentElement.scrollTop});
  }

  function confirmTagMove(tagId, sourceId, targetId){
    if(sourceId === targetId) return;
    const hit = findTagById(tagId);
    const target = findGroupDef(targetId);
    if(!hit || !target || (hit.group?.id ?? UNFILED) !== sourceId){
      toast('标签或分组已变化，请重新选择');
      return;
    }
    const libraryScroll = state.dialog?.libraryScroll ?? $('#settings-tags').parentElement.scrollTop;
    show({kind:'move-tag', tagId, name:hit.tag.name, sourceId, targetId,
      sourceName:hit.group?.name ?? '未分组', targetName:target.name, libraryScroll});
  }

  let libraryDrag = null;
  let libraryDropTarget = null;

  function clearLibraryDrag(){
    if(!libraryDrag) return;
    libraryDrag.pill.classList.remove('lib-dragging');
    for(const group of $$('.lib-drop-ready')) group.classList.remove('lib-drop-ready', 'lib-drop-active');
    libraryDrag = null;
    libraryDropTarget = null;
  }

  const libraryModal = root;
  libraryModal.addEventListener('dragstart', function(e){
    const handle = e.target.closest('[data-tag-drag]');
    if(!handle || !e.dataTransfer) return;
    clearLibraryDrag();
    const pill = handle.closest('.tag');
    const sourceId = pill.closest('[data-tag-drop]').dataset.tagDrop;
    const targets = $$('[data-tag-drop]', libraryModal).filter(group => group.dataset.tagDrop !== sourceId);
    if(!targets.length){ e.preventDefault(); return; }
    e.dataTransfer.setData('application/x-colophon-tag', handle.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    const rect = pill.getBoundingClientRect();
    e.dataTransfer.setDragImage(pill, e.clientX - rect.left, e.clientY - rect.top);
    libraryDrag = {tagId:handle.dataset.id, sourceId, pill};
    pill.classList.add('lib-dragging');
    for(const group of targets) group.classList.add('lib-drop-ready');
  });

  libraryModal.addEventListener('dragover', function(e){
    if(!libraryDrag) return;
    const target = e.target.closest('[data-tag-drop].lib-drop-ready');
    if(target !== libraryDropTarget){
      libraryDropTarget?.classList.remove('lib-drop-active');
      target?.classList.add('lib-drop-active');
      libraryDropTarget = target;
    }
    if(target){
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    }
  });

  libraryModal.addEventListener('dragleave', function(e){
    if(libraryDropTarget && !libraryDropTarget.contains(e.relatedTarget)){
      libraryDropTarget.classList.remove('lib-drop-active');
      libraryDropTarget = null;
    }
  });

  libraryModal.addEventListener('drop', function(e){
    if(!libraryDrag) return;
    const target = e.target.closest('[data-tag-drop].lib-drop-ready');
    const {tagId, sourceId} = libraryDrag;
    clearLibraryDrag();
    if(!target) return;
    e.preventDefault();
    confirmTagMove(tagId, sourceId, target.dataset.tagDrop);
  });

  libraryModal.addEventListener('dragend', clearLibraryDrag);

  async function moveTagGroup(dialog){
    if(dialog.busy || dialog.stale) return;
    if(!library.isOnline()){ toast('未连接本地服务'); return; }
    dialog.busy = true;
    dialog.message = '';
    renderModal();
    try{
      const moved = await tags.assignTag(dialog.tagId, dialog.sourceId, dialog.targetId);
      if(!moved){
        dialog.stale = true;
        dialog.message = '标签或分组已变化，请取消后重新选择。';
        renderAll();
        return;
      }
      renderAll();
      renderReader();
      dialog.busy = false;
      closeDialog();
      toast('已将「' + esc(dialog.name) + '」移到「' + esc(dialog.targetName) + '」');
    }catch(err){
      dialog.message = '移动失败，请重试。';
    }finally{
      dialog.busy = false;
      if(state.dialog === dialog) renderModal();
    }
  }

  function closeDialog(){
    const dialog = state.dialog;
    if(!dialog || dialog.busy) return;
    const focusActions = {'pick-tag-group':'pick-tag-group', 'move-tag':'pick-tag-group', 'delete-tag':'del-tag',
      'delete-group':'del-group', 'rename-tag':'tag-rename', 'tag-def':'tag-def', 'create-group':'new-group'};
    const focusAction = focusActions[dialog?.kind];
    state.dialog = null;
    if(dialog.opener){
      surface.close(panel);
      const target = dialog.opener.isConnected ? dialog.opener : root.ownerDocument.querySelector('#filterzone [data-act="new-group"]');
      if(target) target.focus({preventScroll:true});
      else focusWorkspaceTitle();
      return;
    }
    returnToTags();
    if(dialog?.libraryScroll !== undefined){
      const content = $('.settings-content');
      if(content) content.scrollTop = dialog.libraryScroll;
    }
    if(focusAction){
      const id = dialog.focusTagId || dialog.tagId;
      const button = $('[data-act="' + focusAction + '"]' + (id ? '[data-id="' + CSS.escape(id) + '"]' : ''));
      (button || $('.settings-nav [aria-current="true"]'))?.focus({preventScroll:dialog?.libraryScroll !== undefined});
    }
  }

  async function submitTagRename(dialog){
    if(dialog.busy || dialog.stale) return;
    const name = dialog.draft.trim();
    if(!name || !library.isOnline()){
      dialog.message = name ? '未连接本地服务。' : '标签名不能为空。';
      renderModal();
      return;
    }
    const plan = dialog.plan;
    dialog.busy = true;
    dialog.message = '';
    renderModal();
    try{
      const {status, result} = await tags.renameTag(dialog.tagId, name, plan?.token);
      if(status === 404){
        dialog.stale = true;
        dialog.message = '这个标签已不存在。';
        await refreshPapers();
        return;
      }
      dialog.name = result.source.name;
      if(result.action === 'unchanged'){
        dialog.plan = null;
        dialog.message = '新旧标签名相同。';
      }else if(status === 409){
        dialog.plan = result;
        dialog.message = '标签或关联信息已变化，请核对后重新确认。';
      }else if(!plan){
        dialog.plan = result;
      }else{
        if(result.target){
          const targetId = result.target.id;
          replaceTagFilter(dialog.tagId, targetId);
          dialog.focusTagId = targetId;
        }
        const synced = await refreshPapers({committed:true});
        dialog.busy = false;
        closeDialog();
        if(synced) toast((result.target ? '已合并到标签「' : '已重命名为「') + esc(result.name) + '」');
      }
    }catch(err){
      dialog.message = plan ? '保存失败，请重试。' : '无法检查标签名，请重试。';
    }finally{
      dialog.busy = false;
      if(state.dialog === dialog) renderModal();
    }
  }

  async function deleteTag(dialog){
    if(dialog.busy) return;
    if(!library.isOnline()){ toast('未连接本地服务'); return; }
    dialog.busy = true;
    dialog.message = '';
    renderModal();
    try{
      const result = await tags.deleteTag(dialog.tagId, dialog.count);
      if(result.affectedItems !== undefined){
        dialog.count = result.affectedItems;
        dialog.message = '关联文献数量已变化，请重新确认。';
        return;
      }
      if(result.missingEndpoint){
        dialog.message = '当前服务缺少删除标签接口，请重启 Colophon 后重试。';
        return;
      }
      renderAll();
      const synced = await refreshPapers({committed:true});
      dialog.busy = false;
      closeDialog();
      if(synced) toast(result.deleted ? '已删除标签 <b>' + esc(dialog.name) + '</b>' : '这个标签已不存在');
    }catch(err){
      dialog.message = '删除失败，请重试。';
    }finally{
      dialog.busy = false;
      if(state.dialog === dialog){
        renderModal();
        $('[data-act="dialog-cancel"]')?.focus();
      }
    }
  }

  async function confirmDialog(dialog){
    if(dialog.busy) return;
    if(dialog.kind === 'move-tag') return moveTagGroup(dialog);
    if(dialog.kind === 'delete-tag') return deleteTag(dialog);
    const input = $('#libNewGroupName') || $('#tagDefInput');
    const value = input?.value.trim();
    if(dialog.kind === 'create-group' && !value){ toast('组名不能为空'); input.focus(); return; }
    if(!library.isOnline()){ toast('未连接本地服务'); return; }
    dialog.busy = true;
    for(const control of $$('button,input')) control.disabled = true;
    $('.modal-card').focus({preventScroll:true});
    try{
      if(dialog.kind === 'create-group'){
        const group = await tags.createGroup(value);
        rememberGroup(group.id);
        renderAll();
        toast('已新建组 <b>' + esc(value) + '</b>');
      }else if(dialog.kind === 'tag-def'){
        await tags.setDefinition(dialog.tagId, value);
        toast('已保存定义');
      }else if(dialog.kind === 'delete-group'){
        const data = await tags.deleteGroup(dialog.tagId);
        if(await refreshPapers({committed:true})){
          toast('已删除组 <b>' + esc(dialog.name) + '</b>' + (data.movedToUnfiled ? '，' + data.movedToUnfiled + ' 个标签退回未分组' : ''));
        }
      }
      dialog.busy = false;
      closeDialog();
    }catch(error){
      dialog.busy = false;
      for(const control of $$('button,input')) control.disabled = false;
      (input || $('[data-act="dialog-confirm"]'))?.focus();
      toast(esc(dialog.kind === 'create-group' && error.groupId ? error.message : '操作失败，请重试'));
    }
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if(!button) return;
    const {act, id, name, count} = button.dataset;
    if(button.closest('#settings-tags')){
      if(act !== 'tag-def') ++definitionRequest;
      if(act === 'new-group') openLibraryDialog('create-group', null, '');
      else if(act === 'del-group') openLibraryDialog('delete-group', id, name);
      else if(act === 'del-tag') openLibraryDialog('delete-tag', id, name, Number(count));
      else if(act === 'pick-tag-group') chooseTagDestination(id);
      else if(act === 'tag-def') openTagDefDialog(id, name);
      else if(act === 'tag-rename') openTagRenameDialog(id);
      return;
    }
    const dialog = state.dialog;
    if(!surface.isOpen(panel) || dialog.busy) return;
    if(act === 'dialog-cancel') closeDialog();
    else if(act === 'dialog-confirm') confirmDialog(dialog);
    else if(act === 'dialog-pick-group' && dialog.kind === 'pick-tag-group') confirmTagMove(dialog.tagId, dialog.sourceId, id);
    else if(act === 'tag-rename-back'){
      dialog.plan = null;
      dialog.message = '';
      renderModal();
    }
  });
  root.addEventListener('input', event => {
    if(event.target.id === 'tagRenameInput') state.dialog.draft = event.target.value;
  });
  root.addEventListener('submit', event => {
    if(event.target.id !== 'tagRenameForm') return;
    event.preventDefault();
    submitTagRename(state.dialog);
  });
  root.addEventListener('keydown', event => {
    if(event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.target.id !== 'libNewGroupName') return;
    event.preventDefault();
    confirmDialog(state.dialog);
  });

  return {clearDrag:clearLibraryDrag, createGroup:opener => show({kind:'create-group', opener})};
}
