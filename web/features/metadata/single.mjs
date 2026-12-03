const fieldLabel = field => ({title:'标题', authors:'作者', year:'年份', venue:'期刊 / 会议', orgs:'单位',
  abstract:'摘要', doi:'DOI', arxiv_id:'arXiv', url:'文献链接'}[field] || field);

export function createMetadataEditor({dialog:surface, library, request, writes, escapeHTML:esc, notify:toast,
  refreshPapers, renderLibrary, renderReader, focusMetadata}) {
  const modal = surface.root;
  const $ = selector => modal.querySelector(selector);
  const document = modal.ownerDocument;
  let edit = null, preview = null, busyItem = null;
  const editorPanel = {close:closeMetaEdit, render:renderMetaModal};
  const previewPanel = {close:closeMetadataRefresh, render:renderMetadataRefresh};

  function openMetaEdit(id, fromDetail = false, opener = null){
    if(!library.getPaper(id)) return;
    if(writes.isBusy(id)){ toast('这篇文献正在更新元数据，请稍后重试'); return; }
    edit = {id, fromDetail, opener, saving:false};
    surface.open(editorPanel);
  }

  function closeMetaEdit(){
    if(!edit || edit.saving) return;
    const {id, opener} = edit;
    edit = null;
    surface.close(editorPanel);
    focusMetadata(id, opener);
  }

  function renderMetaModal(){
    const p = library.getPaper(edit.id);
    if(!p){ closeMetaEdit(); return; }
    if($('.meta-card')?.dataset.itemId === p.id) return;

    const field = (id, value, placeholder, type) =>
      '<input class="textinput" id="' + id + '"' + (type ? ' type="' + type + '"' : '') +
        ' value="' + esc(value || '') + '" placeholder="' + esc(placeholder || '') + '">';
    const row = (label, id, value, placeholder, type) => '<div class="mfrow"><label for="' + id + '">' + label + '</label>' +
      field(id, value, placeholder, type) + '</div>';

    modal.innerHTML = '<div class="modal-card meta-card" data-item-id="' + esc(p.id) + '" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="metaEditTitle">' +
      '<div class="mhead">' +
        '<div><h3 id="metaEditTitle">' + (edit.fromDetail ? '修改元数据' : '补全元数据') + '</h3><p>' + esc(p.title || '未命名') + '</p></div>' +
        '<button class="btn icon" data-act="close-meta" title="关闭" aria-label="关闭">' +
          '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
            '<path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
          '</svg>' +
        '</button>' +
      '</div>' +
      '<div class="metaform">' +
        row('标题', 'mfTitle', p.title, '论文标题') +
        row('作者', 'mfAuthors', (p.authors || []).join('; '), '多个作者用分号分隔') +
        row('单位', 'mfOrgs', (p.tags.org || []).join('; '), '多个单位用分号分隔') +
        row('年份', 'mfYear', p.year, '例如 2024', 'number') +
        row('期刊 / 会议', 'mfVenue', p.venue, '例如 NeurIPS、Nature') +
        row('DOI', 'mfDoi', p.doi, '10.xxxx/...') +
        row('arXiv', 'mfArxiv', p.arxivId, '例如 1706.03762') +
        row('文献链接', 'mfUrl', p.url, 'https://…') +
        '<div class="mfrow"><label for="mfAbstract">摘要</label><textarea id="mfAbstract" placeholder="粘贴原文摘要">\n' + esc(p.abstract || '') + '</textarea></div>' +
      '</div>' +
      '<div class="metafoot">' +
        '<span class="mnote-inline">保存后「待补全」标记会按缺失字段自动更新</span>' +
        '<button class="btn primary" data-act="save-meta">保存</button>' +
      '</div>' +
    '</div>';
    $('#mfTitle').focus({preventScroll:true});
  }

  async function saveMetaFields(){
    const draft = edit;
    const p = library.getPaper(draft.id);
    if(!p || draft.saving) return;
    if(writes.isBusy(p.id)){ toast('这篇文献正在更新元数据，请稍后重试'); return; }
    if(!library.isOnline()){ toast('未连接本地服务，改动不会保存'); return; }

    const val = id => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : '';
    };
    const payload = {};
    const textFields = [['title', 'mfTitle'], ['abstract', 'mfAbstract'], ['venue', 'mfVenue'],
      ['doi', 'mfDoi'], ['arxiv_id', 'mfArxiv'], ['url', 'mfUrl']];
    for(const [key, id] of textFields){
      const value = val(id);
      if(value !== document.getElementById(id).defaultValue.trim()) payload[key] = value;
    }
    for(const [key, id] of [['authors', 'mfAuthors'], ['orgs', 'mfOrgs']]){
      const value = val(id);
      if(value !== document.getElementById(id).defaultValue.trim()){
        const separator = draft.fromDetail ? /[;；]/ : /[;,；、]/;
        payload[key] = value.split(separator).map(s => s.trim()).filter(Boolean);
      }
    }
    const year = val('mfYear');
    if($('#mfYear').validity.badInput || (year && !/^\d{1,4}$/.test(year))){
      toast('请输入有效的年份');
      $('#mfYear').focus();
      return;
    }
    if(year !== $('#mfYear').defaultValue) payload.year = year ? Number(year) : null;

    const controls = [...modal.querySelectorAll('input, textarea, button')];
    draft.saving = true;
    for(const control of controls) control.disabled = true;
    $('.meta-card').focus({preventScroll:true});
    try{
      await writes.run([p.id], async () => {
        const res = await request('/api/items/' + encodeURIComponent(p.id) + '/fields', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if(res.status === 409){
          const err = await res.json().catch(() => ({}));
          throw new Error(err.detail || '文献标识已经在另一条上');
        }
        if(!res.ok) throw new Error('保存失败，请重试');
        library.applyPaperMetadata(await res.json());
      });
      renderLibrary();
      renderReader();
      toast('元数据已保存');
      draft.saving = false;
      if(edit === draft && surface.isOpen(editorPanel)) closeMetaEdit();
    }catch(err){
      toast(esc(err.message || '保存失败，请重试'));
    }finally{
      draft.saving = false;
      for(const control of controls) control.disabled = false;
      if(edit === draft && surface.isOpen(editorPanel)) $('[data-act="save-meta"]')?.focus({preventScroll:true});
    }
  }

  function renderMetadataRefresh(){
    const dialog = preview;
    const plan = dialog.plan;
    const changes = plan?.changes || [];
    const value = v => {
      const text = Array.isArray(v) ? v.join('；') : v;
      return esc(text == null || text === '' ? '（空）' : text);
    };
    const diff = changes.length ? '<table class="meta-refresh-diff"><thead><tr>' +
      '<th scope="col">字段</th><th scope="col">当前值</th><th scope="col">抓取结果</th></tr></thead><tbody>' +
      changes.map(change => '<tr><th scope="row">' + esc(fieldLabel(change.field)) + '</th><td>' +
        value(change.before) + '</td><td>' + value(change.after) + '</td></tr>').join('') + '</tbody></table>' : '';
    const status = dialog.loading ? '正在抓取元数据…' : plan && !changes.length ?
      (plan.found ? '没有可更新的字段。' : '没有抓到可用的元数据。') : '';
    const conflicts = plan?.conflicts?.length ?
      plan.conflicts.map(fieldLabel).join('、') + '已被其他文献使用，将保留当前值。' : '';

    modal.classList.add('open');
    modal.innerHTML = '<div class="modal-card meta-refresh-card" role="dialog" aria-modal="true" tabindex="-1" aria-labelledby="metadataRefreshTitle">' +
      '<div class="mhead"><div><h3 id="metadataRefreshTitle">重新抓取元数据</h3><p>' + esc(dialog.title) + '</p></div></div>' +
      (plan?.source ? '<p class="meta-refresh-status">来源：' + esc(plan.source) + '</p>' : '') +
      (status ? '<p class="meta-refresh-status" role="status">' + status + '</p>' : '') +
      (dialog.message ? '<p class="lib-move-error" role="alert">' + esc(dialog.message) + '</p>' : '') +
      (conflicts ? '<p class="meta-refresh-status">' + esc(conflicts) + '</p>' : '') + diff +
      '<div class="metafoot"><button class="btn" data-act="refresh-meta-close"' + (dialog.saving ? ' disabled' : '') + '>' +
      (dialog.loading || changes.length ? '取消' : '关闭') + '</button>' +
      (changes.length ? '<button class="btn primary" data-act="refresh-meta-confirm"' + (dialog.saving ? ' disabled' : '') + '>' +
        (dialog.saving ? '保存中…' : '确认更新') + '</button>' : '') + '</div></div>';
    const focus = dialog.saving ? $('.meta-refresh-card', modal) : $('[data-act="refresh-meta-close"]', modal);
    focus.focus({preventScroll:true});
  }

  function closeMetadataRefresh(){
    const dialog = preview;
    if(!dialog || dialog.saving) return;
    preview = null;
    surface.close(previewPanel);
    focusMetadata(dialog.itemId, dialog.opener);
  }

  async function openMetadataRefresh(itemId, opener = null){
    if(!library.isOnline()){ toast('未连接本地服务，无法抓取元数据'); return; }
    if(writes.isBusy(itemId)){ toast('这篇文献正在更新元数据，请稍后重试'); return; }
    const paper = library.getPaper(itemId);
    if(!paper) return;
    const dialog = preview = {itemId, opener, title:paper.title, loading:true};
    surface.open(previewPanel);
    try{
      const res = await request('/api/items/' + encodeURIComponent(itemId) + '/metadata/refresh/preview', {method:'POST'});
      if(!res.ok) throw new Error('preview metadata');
      dialog.plan = await res.json();
    }catch(err){
      dialog.message = '重新抓取失败，请稍后重试。';
    }finally{
      dialog.loading = false;
      if(preview === dialog && surface.isOpen(previewPanel)) renderMetadataRefresh();
    }
  }

  async function confirmMetadataRefresh(){
    const dialog = preview;
    if(!dialog?.plan?.changes.length || dialog.saving) return;
    if(writes.isBusy(dialog.itemId)){ dialog.message = '这篇文献正在更新元数据，请稍后重试。'; renderMetadataRefresh(); return; }
    dialog.saving = true;
    dialog.message = '';
    renderMetadataRefresh();
    try{
      const {candidate, token} = dialog.plan;
      const updated = await writes.run([dialog.itemId], async () => {
        const res = await request('/api/items/' + encodeURIComponent(dialog.itemId) + '/metadata/refresh', {
          method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({candidate, token})
        });
        if(res.status === 409){
          const {detail} = await res.json();
          dialog.plan = {...dialog.plan, ...detail};
          dialog.message = '书库中的元数据有变化，请核对更新后的差异。';
          return;
        }
        if(res.status === 404){
          dialog.plan = null;
          dialog.message = '这篇文献已不存在。';
          await refreshPapers();
          return;
        }
        if(!res.ok) throw new Error('apply metadata');
        return (await res.json()).updated;
      });
      if(updated === undefined) return;
      const synced = await refreshPapers({committed:true});
      dialog.saving = false;
      closeMetadataRefresh();
      if(synced) toast(updated ? '已更新 ' + updated + ' 项元数据' : '没有需要更新的元数据');
    }catch(err){
      dialog.message = '更新失败，请重试。';
    }finally{
      dialog.saving = false;
      if(preview === dialog && surface.isOpen(previewPanel)) renderMetadataRefresh();
    }
  }

  async function fetchMeta(itemId){
    if(busyItem) return;
    if(!library.isOnline()){ toast('未连接本地服务，无法抓取元数据'); return; }
    if(writes.isBusy(itemId)){ toast('这篇文献正在更新元数据，请稍后重试'); return; }
    busyItem = itemId;
    renderLibrary();
    renderReader();
    try{
      const data = await writes.run([itemId], async () => {
        const res = await request('/api/items/' + encodeURIComponent(itemId) + '/metadata', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        });
        if(!res.ok) throw new Error('http ' + res.status);
        const result = await res.json();
        if(result.ok && result.item) library.applyPaperMetadata(result.item);
        return result;
      });
      const report = data.report || {};
      if(!data.ok){
        toast(esc(report.message || '没有抓到元数据'));
      }else{
        toast((report.source ? '<b>' + esc(report.source) + '</b> · ' : '') + esc(report.message || '已补全'));
      }
    }catch(err){
      toast('抓取失败：检查网络或模型设置后再试');
    }finally{
      busyItem = null;
      renderLibrary();
      renderReader();
    }
  }

  modal.addEventListener('click', event => {
    const act = event.target.closest('[data-act]')?.dataset.act;
    if(surface.isOpen(editorPanel)){
      if(act === 'close-meta') closeMetaEdit();
      if(act === 'save-meta') saveMetaFields();
    }else if(surface.isOpen(previewPanel)){
      if(act === 'refresh-meta-close') closeMetadataRefresh();
      if(act === 'refresh-meta-confirm') confirmMetadataRefresh();
    }
  });

  return {edit:openMetaEdit, preview:openMetadataRefresh, fetch:fetchMeta, busyItem:() => busyItem};
}
