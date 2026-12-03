import {metadataValues} from '../../retrieval.mjs';

function cleanOperation(item){
  if(item.action === 'drop') return {id:item.id, action:'drop'};
  if(item.suggest?.trim() && item.suggest !== item.name){
    return {id:item.id, action:'rename', value:item.suggest};
  }
  return null;
}

function cleanBatch(data){
  // 「待确认」的建议只能逐条应用，不纳入批量操作。
  const ops = list => list.filter(it => it.action !== 'review').map(cleanOperation).filter(Boolean);
  return {authors:ops(data.authors), orgs:ops(data.orgs)};
}

export function createCleanPanel({dialog:surface, library, request, trackWrite, escapeHTML:esc, notify:toast,
  refreshPapers, returnToTags, previewPdf}) {
  const modal = surface.root;
  const document = modal.ownerDocument;
  const $ = (selector, element = modal) => element.querySelector(selector);
  let scan = null;
  const panel = {render:renderCleanModal, close:closeClean};

  function cleanPdfSources(){
    const sources = {authors:new Map(), orgs:new Map()};
    for(const paper of library.getPapers()){
      if(!paper.hasFile) continue;
      for(const [kind, field] of [['authors', 'author'], ['orgs', 'org']]){
        for(const name of new Set(metadataValues(paper, field))){
          const byName = sources[kind];
          if(!byName.has(name)) byName.set(name, []);
          byName.get(name).push(paper);
        }
      }
    }
    return sources;
  }

  function renderCleanModal(){
    const s = scan;
    const scrollTop = $('.clean-list', modal)?.scrollTop || 0;

    if(s.loading){
      modal.innerHTML = '<div class="modal-card clean-card" role="dialog" aria-modal="true" aria-labelledby="cleanTitle"><div class="mhead"><div>' +
        '<h3 id="cleanTitle">检查作者 / 单位</h3><p>正在扫一遍词表…</p></div>' +
        '<button class="btn icon" data-act="close-clean" aria-label="关闭">✕</button></div></div>';
      return;
    }
    if(s.error){
      modal.innerHTML = '<div class="modal-card clean-card" role="dialog" aria-modal="true" aria-labelledby="cleanTitle"><div class="mhead"><div>' +
        '<h3 id="cleanTitle">检查作者 / 单位</h3><p style="color:var(--warn)">' + esc(s.error) + '</p></div>' +
        '<button class="btn icon" data-act="close-clean" title="关闭">✕</button></div>' +
        '<div class="metafoot"><button class="btn" data-act="open-clean">重试</button></div></div>';
      return;
    }

    const batch = cleanBatch(s.data);
    const batchCount = batch.authors.length + batch.orgs.length;
    const pdfSources = cleanPdfSources();
    const disabled = s.busy ? ' disabled' : '';
    const row = function(kind, it){
      const op = cleanOperation(it);
      const hasPdf = pdfSources[kind].has(it.name);
      const original = esc(it.name || '（空）');
      let suggestion = '<span class="cempty">无明确建议</span>';
      if(op?.action === 'drop'){
        suggestion = '<span class="cdelete"><s>' + original + '</s>（删除）</span>';
      }else if(op){
        suggestion = '<span class="cnew">' + esc(op.value) + '</span>';
      }
      return '<div class="crow" data-kind="' + kind + '" data-id="' + esc(it.id) + '">' +
        '<div class="cname">' +
          '<div class="cvalue"><span class="clabel">修改前</span><span>' + original + '</span></div>' +
          '<div class="cvalue"><span class="clabel">建议修改</span>' + suggestion + '</div>' +
          '<div class="cwhy">' + (it.action === 'review' ? '待确认 · ' : '') +
            esc(it.reason || '') + ' · ' + it.count + ' 篇</div>' +
        '</div>' +
        '<div class="cact">' +
          '<button class="btn tiny" data-act="clean-apply-one" aria-label="应用：' + original + '"' +
            (op ? disabled : ' disabled') + '>应用</button>' +
          '<button class="btn tiny" data-act="clean-ignore" aria-label="忽略：' + original + '"' + disabled + '>忽略</button>' +
          '<button class="btn tiny" data-act="clean-open-pdf" aria-label="打开 PDF：' + original + '"' +
            (hasPdf ? disabled : ' disabled title="没有关联的 PDF"') + '>打开 PDF</button>' +
        '</div>' +
      '</div>';
    };

    const sect = function(title, kind){
      const list = s.data[kind];
      return '<section class="csec">' +
        '<div class="slabel">' + title + ' <span class="hint">' + list.length + ' 条待处理</span></div>' +
        (list.length
          ? list.map(it => row(kind, it)).join('')
          : '<p class="hintline">没有待处理记录。</p>') +
      '</section>';
    };

    modal.innerHTML = '<div class="modal-card clean-card" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="cleanTitle">' +
      '<div class="mhead">' +
        '<div><h3 id="cleanTitle">检查作者 / 单位</h3><p>本次扫描：' +
          s.data.totals.authors + ' 位作者、' + s.data.totals.orgs + ' 个单位</p></div>' +
        '<button class="btn icon" data-act="close-clean" aria-label="关闭"' + disabled + '>✕</button>' +
      '</div>' +
      '<div class="clean-list">' + sect('作者', 'authors') + sect('单位', 'orgs') + '</div>' +
      '<div class="metafoot">' +
        '<span class="mnote-inline">待确认项不参与批量应用</span>' +
        '<button class="btn primary" data-act="clean-apply-all"' + (batchCount ? disabled : ' disabled') + '>' +
          (s.busy ? '应用中…' : '全部应用' + (batchCount ? '（' + batchCount + '）' : '')) + '</button>' +
      '</div>' +
    '</div>';
    $('.clean-list', modal).scrollTop = scrollTop;
  }

  async function openClean(){
    const current = scan = {loading:true};
    surface.open(panel);
    $('[data-act="close-clean"]')?.focus({preventScroll:true});
    try{
      const res = await request('/api/clean/scan', {cache:'no-store'});
      if(!res.ok) throw new Error('http ' + res.status);
      current.data = await res.json();
    }catch(err){
      current.error = '读取失败，请重试';
    }
    current.loading = false;
    if(scan === current && surface.isOpen(panel)){
      renderCleanModal();
      $('[data-act="close-clean"]')?.focus({preventScroll:true});
    }
  }

  function closeClean(){
    if(scan?.busy) return;
    scan = null;
    returnToTags();
    $('[data-act="open-clean"]')?.focus({preventScroll:true});
  }

  function openCleanPdf(opener){
    const s = scan;
    if(!s?.data || s.busy) return;
    const {kind, id} = opener.closest('.crow').dataset;
    const item = s.data[kind].find(it => it.id === id);
    const papers = cleanPdfSources()[kind].get(item?.name) || [];
    if(!papers.length) return;

    const preview = function(paper){
      if(scan === s && surface.isOpen(panel)) previewPdf(paper.id, opener);
    };
    if(papers.length === 1){ preview(papers[0]); return; }

    const dialog = document.createElement('dialog');
    dialog.className = 'modal-card clean-dialog clean-pdf-picker';
    dialog.setAttribute('aria-labelledby', 'cleanPdfTitle');
    dialog.innerHTML = '<form method="dialog">' +
      '<div class="mhead"><h3 id="cleanPdfTitle">选择 PDF 核对</h3></div>' +
      '<div class="pickgrouplist">' + papers.map(paper =>
        '<button class="pickgroup" value="' + esc(paper.id) + '">' + esc(paper.title || paper.fileName || '未命名') + '</button>'
      ).join('') + '</div>' +
      '<div class="metafoot"><button class="btn" value="" autofocus>取消</button></div></form>';
    modal.append(dialog);
    dialog.addEventListener('close', function(){
      dialog.remove();
      const paper = papers.find(p => p.id === dialog.returnValue);
      if(paper) preview(paper);
    }, {once:true});
    dialog.showModal();
  }


  function confirmCleanBatch(){
    const s = scan;
    if(!s?.data || s.busy || $('.clean-confirm[open]')) return;
    const batch = cleanBatch(s.data);
    const ops = batch.authors.concat(batch.orgs);
    if(!ops.length) return;
    const dropCount = ops.filter(op => op.action === 'drop').length;

    const dialog = document.createElement('dialog');
    dialog.className = 'modal-card clean-dialog clean-confirm';
    dialog.setAttribute('aria-labelledby', 'cleanConfirmTitle');
    dialog.setAttribute('aria-describedby', 'cleanConfirmImpact');
    dialog.innerHTML = '<div class="mhead"><div><h3 id="cleanConfirmTitle">全部应用清洗建议？</h3>' +
      '<p id="cleanConfirmImpact">将修改 ' + (ops.length - dropCount) + ' 条、删除 ' + dropCount +
      ' 条。此操作无法撤销。</p></div></div>' +
      '<form method="dialog" class="metafoot"><button class="btn" value="cancel" autofocus>取消</button>' +
      '<button class="btn primary" value="apply">确认应用</button></form>';
    modal.append(dialog);
    dialog.addEventListener('close', function(){
      dialog.remove();
      if(dialog.returnValue === 'apply' && scan === s && surface.isOpen(panel)) applyClean(batch);
    }, {once:true});
    dialog.showModal();
  }

  async function applyClean(ops){
    const s = scan;
    if(!s?.data || s.busy) return;
    s.busy = true;
    renderCleanModal();
    $('.clean-card').focus({preventScroll:true});
    try{
      const r = await trackWrite(async () => {
        const res = await request('/api/clean/apply', {
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body: JSON.stringify(ops)
        });
        if(!res.ok) throw new Error('apply');
        return res.json();
      });
      for(const kind of ['authors', 'orgs']){
        const appliedIds = new Set(ops[kind].map(op => op.id));
        s.data[kind] = s.data[kind].filter(it => !appliedIds.has(it.id));
      }
      if(await refreshPapers({committed:true})){
        toast('已改 ' + (r.authorsRenamed + r.orgsRenamed) + ' 条、删 ' +
          (r.authorsDropped + r.orgsDropped) + ' 条，涉及 ' + r.itemsTouched + ' 篇');
      }
    }catch(err){
      toast('应用失败，请重试');
    }finally{
      s.busy = false;
      if(scan === s && surface.isOpen(panel)){
        renderCleanModal();
        $('[data-act="close-clean"]')?.focus({preventScroll:true});
      }
    }
  }

  modal.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if(!button) return;
    const {act} = button.dataset;
    if(act === 'open-clean' && (button.closest('#settings-tags') || surface.isOpen(panel))) openClean();
    if(!surface.isOpen(panel)) return;
    if(act === 'close-clean') closeClean();
    else if(act === 'clean-open-pdf') openCleanPdf(button);
    else if(act === 'clean-apply-all') confirmCleanBatch();
    else if((act === 'clean-apply-one' || act === 'clean-ignore') && scan?.data && !scan.busy){
      const {kind, id} = button.closest('.crow').dataset;
      const list = scan.data[kind];
      const item = list.find(entry => entry.id === id);
      if(!item) return;
      if(act === 'clean-ignore'){
        scan.data[kind] = list.filter(entry => entry.id !== id);
        renderCleanModal();
        $('[data-act="close-clean"]')?.focus({preventScroll:true});
      }else{
        const op = cleanOperation(item);
        if(op) applyClean({authors:[], orgs:[], [kind]:[op]});
      }
    }
  });
}
