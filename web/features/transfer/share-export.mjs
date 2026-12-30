import * as Retrieval from '../../retrieval.mjs';
import {transferIcon as importIcon} from './icons.mjs';
import {parseFilterYearRange} from '../search/year-filter.mjs';

export function createShareExport({dialog, imports, escapeHTML:esc, isOnline, notify, getSnapshot, sortPapers, scopeLabels, savePendingPatch}){
  const {root:modal} = dialog;
  const $ = (selector, root = modal) => root.querySelector(selector);
  const $$ = (selector, root = modal) => [...root.querySelectorAll(selector)];
  const panel = {close:closeShare};
  let shareView = null;

  function open(anchor){
    if(!isOnline()){ notify('连不上本地服务'); return; }
    // Keep an owned copy so library edits and search changes cannot modify this draft.
    const snapshot = structuredClone(getSnapshot());
    if(!snapshot.papers.length){ notify('书库没有可导出的文献'); return; }
    const [from, to] = snapshot.groupFilters[Retrieval.YEAR_GROUP]?.terms.find(term => term.range)?.range ?? [];
    const sortOptions = [['year-desc','年份 新→旧'],['year-asc','年份 旧→新']];
    if(snapshot.sort === 'queue') sortOptions.unshift(['queue','队列顺序']);
    shareView = {
      ...snapshot, anchor, mode:'select', busy:false, message:'',
      selected:new Set(), groups:false, notes:false, files:false,
      yearDraft:{from:String(from ?? ''), to:String(to ?? '')}, sortOptions,
    };
    dialog.open(panel);
    renderShareModal();
  }

  function closeShare(){
    if(!dialog.isOpen(panel) || shareView.busy) return;
    const {anchor} = shareView;
    shareView = null;
    dialog.close(panel, anchor);
  }

  function groupFilter(id){
    return shareView.groupFilters[id] ??= {terms:[], includeUnknown:true};
  }

  function shareSelect(id, value, label, options){
    return '<select id="' + id + '" aria-label="' + label + '">' + options.map(([key, text]) =>
      '<option value="' + key + '"' + (key === value ? ' selected' : '') + '>' + text + '</option>').join('') + '</select>';
  }

  function shareCheck(text, kind, value, checked, label = ''){
    return '<label class="share-check"><input type="checkbox" data-share-option="' + esc(kind) + '" value="' + esc(value) + '"' +
      (label ? ' aria-label="' + esc(label) + '"' : '') +
      (checked ? ' checked' : '') + '> ' + esc(text) + '</label>';
  }

  function renderShareFilters(){
    const {choices, filter, papers, yearDraft, tagGroups} = shareView;
    const year = groupFilter(Retrieval.YEAR_GROUP);
    const years = [...new Set(papers.map(p => p.year).filter(Number.isInteger))].sort((a,b) => b-a);
    const section = (id, label, body, controls = '', searchable = false) =>
      '<details class="share-filter"><summary>' + label + '<span class="share-filter-count" data-share-count="' + id + '"></span>' + importIcon('chevron') + '</summary>' +
      '<div class="share-filter-panel">' + controls + (searchable ? '<input type="search" data-share-find aria-label="查找' + label + '" placeholder="查找' + label + '">' : '') +
      '<div class="share-terms">' + (body || '<p class="share-filter-empty">暂无选项</p>') + '</div>' +
      (searchable ? '<p class="share-filter-empty" data-share-find-empty hidden>没有匹配的选项</p>' : '') + '</div></details>';
    const yearRange = '<div class="share-year-range"><label>起始年份<input type="text" inputmode="numeric" autocomplete="off" id="shareYearFrom" value="' + esc(yearDraft.from) + '"></label>' +
      '<label>结束年份<input type="text" inputmode="numeric" autocomplete="off" id="shareYearTo" value="' + esc(yearDraft.to) + '"></label></div>';
    const yearOptions = shareCheck('包含未知年份','unknown','',year.includeUnknown) +
      years.map(value => shareCheck(value,'@year',value,year.terms.includes(value))).join('');
    const metadata = choices.map(choice => {
      const terms = groupFilter(choice.group_id).terms.map(x => Retrieval.termKey(Retrieval.META,x));
      return section(choice.group_id, choice.label, choice.options.map(value =>
        '<div data-share-term="' + esc(value) + '">' + shareCheck(value,choice.group_id,value,terms.includes(Retrieval.termKey(Retrieval.META,value))) + '</div>').join(''), '', Boolean(choice.options.length));
    }).join('');
    const tagOptions = tagGroups.filter(group => group.tags?.length).map(group =>
      '<div data-share-tag-group><div class="share-tag-group">' + esc(group.name) + '</div>' + group.tags.map(tag =>
      '<div class="share-tag-entry" data-share-term="' + esc(group.name + ' ' + tag.name) + '"><span>' + esc(tag.name) + '</span><div class="share-tag-actions">' +
      shareCheck('包含','include',tag.id,filter.tagQuery.include.includes(tag.id),'包含标签 ' + tag.name) + ' ' +
      shareCheck('排除','exclude',tag.id,filter.tagQuery.exclude.includes(tag.id),'排除标签 ' + tag.name) + '</div></div>').join('') + '</div>').join('');
    const tagJoin = shareSelect('shareTagJoin',filter.tagQuery.op,'标签组合',[['and','包含全部标签'],['or','包含任一标签']]);
    const star = groupFilter(Retrieval.STAR_GROUP).terms.length > 0;
    return section(Retrieval.YEAR_GROUP,'年份',yearOptions,yearRange) + metadata +
      section('tags','内容标签',tagOptions,tagJoin,Boolean(tagOptions)) + shareCheck('仅星标','star','',star);
  }

  function renderShareModal(){
    if(!dialog.isOpen(panel)) return;
    const {mode, selected, scope, sort, filter, busy, message} = shareView;
    const title = mode === 'select' ? '选择要导出的文献' : '确认导出分享包';
    const close = '<button class="btn icon" data-act="share-close" aria-label="关闭"' + (busy ? ' disabled' : '') + '>×</button>';
    let body;
    if(mode === 'select'){
      body = '<div class="share-toolbar"><label class="share-search">' + importIcon('search') + '<input type="search" id="shareSearch" aria-label="搜索文献" placeholder="搜索文献" value="' + esc(filter.q) + '"></label>' +
        shareSelect('shareScope',scope,'检索范围',[['all','全库'],...Object.entries(scopeLabels)]) +
        shareSelect('shareSort',sort,'排序',shareView.sortOptions) + '</div>' +
        '<div class="share-workspace"><aside class="share-filters" aria-label="筛选文献"><div class="share-filter-heading"><strong>筛选</strong>' +
        '<button class="linkbtn" data-act="share-reset">清除筛选</button></div><div class="share-filter-list">' + renderShareFilters() + '</div></aside>' +
        '<section class="share-list" aria-label="检索结果"><div class="share-list-head"><span id="shareResultCount"></span>' +
        '<button class="linkbtn" data-act="share-all">全选当前结果</button></div><div class="share-results" id="shareResults"></div></section></div>' +
        '<div class="importfoot"><span class="importsum" id="shareCount" role="status"></span>' +
        '<button class="btn primary" data-act="share-confirm">下一步</button></div>';
    }else{
      const withFiles = Boolean(shareView.files);
      const fileCount = withFiles
        ? [...selected].filter(id => shareView.papers.some(paper => paper.id === id && paper.hasFile)).length
        : 0;
      body = '<div class="share-body share-options"><p>导出 ' + selected.size + ' 篇文献，包含文献信息和标签。</p>' +
        '<div>' + (withFiles
          ? '将连同本地已有的 PDF 原文一起打包导出，请确认你有权分享这些文件。'
          : '分享包不包含 PDF、正文或星标。') + '</div>' +
        '<label><input type="checkbox" id="shareFiles"' + (shareView.files ? ' checked' : '') + (busy ? ' disabled' : '') + '> 连同文献 PDF 原文一起导出（.colophon.zip）</label>' +
        (withFiles ? '<p class="share-file-note">' + (fileCount
          ? '已选 ' + fileCount + ' 篇有本地 PDF，将一并打包；其余文献只导出信息。'
          : '已选文献都没有本地 PDF，只会导出文献信息。') + '</p>' : '') +
        '<label><input type="checkbox" id="shareGroups"' + (shareView.groups ? ' checked' : '') + (busy ? ' disabled' : '') + '> 包含标签分组</label>' +
        '<label><input type="checkbox" id="shareNotes"' + (shareView.notes ? ' checked' : '') + (busy ? ' disabled' : '') + '> 包含我的笔记</label></div>' +
        '<div class="importfoot"><button class="btn" data-act="share-back"' + (busy ? ' disabled' : '') + '>返回选择</button>' +
        '<button class="btn primary" data-act="share-download"' + (busy ? ' disabled' : '') + '>' + (busy ? '正在导出…' : withFiles ? '导出压缩包' : '导出分享包') + '</button></div>';
    }
    modal.classList.add('open');
    const variant = mode === 'select' ? ' share-export-card' : '';
    modal.innerHTML = '<div class="modal-card import-card' + variant + '" role="dialog" aria-modal="true" aria-labelledby="shareTitle" tabindex="-1">' +
      '<div class="mhead"><h3 id="shareTitle">' + title + '</h3>' + close + '</div>' + body +
      (message ? '<p class="impmessage" role="status">' + esc(message) + '</p>' : '') + '</div>';
    if(mode === 'select') paintShareResults();
    ($('#shareSearch') || $('.import-card')).focus({preventScroll:true});
  }

  function shareResults(){
    const {papers, scope, filter, sort, choices} = shareView;
    const year = groupFilter(Retrieval.YEAR_GROUP);
    const groups = [
      {kind:Retrieval.YEAR, group_id:Retrieval.YEAR_GROUP, terms:year.terms.slice(), includeUnknown:year.includeUnknown},
      ...choices.map(g => ({kind:g.kind, group_id:g.group_id, op:'any', terms:groupFilter(g.group_id).terms})),
      {kind:Retrieval.ATTR, group_id:Retrieval.STAR_GROUP, terms:groupFilter(Retrieval.STAR_GROUP).terms},
    ];
    const {matched} = Retrieval.evaluate(papers,{...filter,mode:scope,groups});
    return sort === 'queue' ? matched : matched.slice().sort((a,b) => sortPapers(a,b,sort));
  }

  function paintShareResults(){
    const results = $('#shareResults');
    const papers = shareResults();
    results.innerHTML = papers.map(p => '<label class="share-row"><input type="checkbox" data-share-option="item" value="' + esc(p.id) + '"' +
      (shareView.selected.has(p.id) ? ' checked' : '') + '><span>' + esc(p.title) + '<small>' +
      esc([p.year,p.authors.join('、'),p.venue,scopeLabels[Retrieval.labelState(p)]].filter(Boolean).join(' · ')) + '</small>' +
      (p.hasFile ? '' : '<span class="no-pdf-label" title="无 PDF 附件">' + importIcon('metadata') + '仅元数据</span>') + '</span></label>').join('') ||
      '<div class="impempty">没有符合条件的文献</div>';
    results.scrollTop = 0;
    for(const badge of $$('[data-share-count]')){
      const key = badge.dataset.shareCount;
      const {filter} = shareView;
      const count = key === 'tags' ? filter.tagQuery.include.length + filter.tagQuery.exclude.length :
        groupFilter(key).terms.length;
      badge.textContent = count || '';
      if(key === Retrieval.YEAR_GROUP && !groupFilter(key).includeUnknown) badge.textContent = count + 1;
    }
    paintShareCount();
  }

  function paintShareCount(){
    const checks = $$('#shareResults input');
    const visible = checks.filter(input => input.checked).length;
    const count = shareView.selected.size;
    const hidden = count - visible;
    $('#shareResultCount').textContent = checks.length + ' 篇结果';
    $('#shareCount').textContent = '已选 ' + count + ' 篇' + (hidden ? '（' + hidden + ' 篇不在当前结果）' : '');
    const all = $('[data-act="share-all"]');
    all.disabled = !checks.length;
    all.textContent = visible === checks.length && visible ? '取消全选当前结果' : '全选当前结果';
    $('[data-act="share-confirm"]').disabled = !count;
  }

  function toggleShareSelection(){
    const checks = $$('#shareResults input');
    const checked = !checks.every(input => input.checked);
    for(const input of checks){
      input.checked = checked;
      if(checked) shareView.selected.add(input.value);
      else shareView.selected.delete(input.value);
    }
    paintShareCount();
  }

  function resetShareFilters(){
    shareView.groupFilters = {};
    shareView.yearDraft = {from:'',to:''};
    shareView.filter = {q:'',tagQuery:{op:'and',include:[],exclude:[]}};
    renderShareModal();
  }

  function findShareTerms(input){
    const panel = input.closest('.share-filter-panel');
    const query = input.value.trim().toLocaleLowerCase();
    let matches = 0;
    for(const term of $$('[data-share-term]',panel)){
      term.hidden = !term.dataset.shareTerm.toLocaleLowerCase().includes(query);
      if(!term.hidden) matches++;
    }
    for(const group of $$('[data-share-tag-group]',panel)) group.hidden = !$('[data-share-term]:not([hidden])',group);
    $('[data-share-find-empty]',panel).hidden = Boolean(matches);
  }

  function changeShareOption(input){
    const {filter, selected} = shareView;
    const {value, checked, id} = input;
    const opt = input.dataset.shareOption;
    if(opt === 'item'){
      if(checked) selected.add(value);
      else selected.delete(value);
      paintShareCount();
      return;
    }
    if(id === 'shareGroups' || id === 'shareNotes' || id === 'shareFiles'){
      shareView[id === 'shareGroups' ? 'groups' : id === 'shareNotes' ? 'notes' : 'files'] = checked;
      if(id === 'shareFiles') renderShareModal();
      return;
    }
    if(id === 'shareScope') shareView.scope = value;
    else if(id === 'shareSort') shareView.sort = value;
    else if(id === 'shareTagJoin') filter.tagQuery.op = value;
    else if(opt === 'include' || opt === 'exclude'){
      filter.tagQuery[opt] = filter.tagQuery[opt].filter(tag => tag !== value);
      if(checked){
        filter.tagQuery[opt].push(value);
        const other = opt === 'include' ? 'exclude' : 'include';
        filter.tagQuery[other] = filter.tagQuery[other].filter(tag => tag !== value);
        $$('.share-filters input').find(el => el.dataset.shareOption === other && el.value === value).checked = false;
      }
    }else if(opt === 'unknown') groupFilter(Retrieval.YEAR_GROUP).includeUnknown = checked;
    else if(opt === 'star') groupFilter(Retrieval.STAR_GROUP).terms = checked ? [{star:true}] : [];
    else if(opt){
      const group = groupFilter(opt);
      const kind = opt === Retrieval.YEAR_GROUP ? Retrieval.YEAR : Retrieval.META;
      const term = kind === Retrieval.YEAR ? Number(value) : value;
      const key = Retrieval.termKey(kind,term);
      group.terms = group.terms.filter(t => Retrieval.termKey(kind,t) !== key);
      if(checked) group.terms.push(term);
    }else return;
    paintShareResults();
  }

  function changeYearRange(input){
    const {yearDraft} = shareView;
    yearDraft[input.id === 'shareYearFrom' ? 'from' : 'to'] = input.value;
    const term = parseFilterYearRange(yearDraft.from,yearDraft.to);
    const year = groupFilter(Retrieval.YEAR_GROUP);
    const current = year.terms.find(t => t.range);
    if(term ? current && current.range[0] === term.range[0] && current.range[1] === term.range[1] : !current) return;
    year.terms = year.terms.filter(Number.isInteger);
    if(term) year.terms.unshift(term);
    paintShareResults();
  }

  async function downloadShare(){
    if(shareView.busy || !shareView.selected.size) return;
    shareView.busy = true;
    shareView.message = '';
    renderShareModal();
    try{
      if(shareView.notes) await Promise.all([...shareView.selected].map(savePendingPatch));
      const blob = await imports.exportShare({
        item_ids:[...shareView.selected], groups:shareView.groups, notes:shareView.notes, files:shareView.files,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const timestamp = new Date().toISOString().replaceAll(':','-');
      link.download = 'Colophon-文献分享包-' + timestamp + (shareView.files ? '.colophon.zip' : '.colophon.json');
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      shareView.busy = false;
      closeShare();
    }catch(err){
      shareView.busy = false;
      shareView.message = '导出失败：' + err.message;
      renderShareModal();
    }
  }

  modal.addEventListener('click', event => {
    if(!dialog.isOpen(panel) || shareView.busy) return;
    const button = event.target.closest('button[data-act]');
    if(!button || button.disabled) return;
    switch(button.dataset.act){
      case 'share-close': closeShare(); break;
      case 'share-all': toggleShareSelection(); break;
      case 'share-reset': resetShareFilters(); break;
      case 'share-confirm':
        shareView.mode = 'confirm';
        renderShareModal();
        break;
      case 'share-back':
        shareView.mode = 'select';
        renderShareModal();
        break;
      case 'share-download': downloadShare(); break;
    }
  });

  modal.addEventListener('change', event => {
    if(dialog.isOpen(panel) && !shareView.busy) changeShareOption(event.target);
  });

  modal.addEventListener('input', event => {
    if(!dialog.isOpen(panel) || shareView.mode !== 'select') return;
    const input = event.target;
    if(input.matches('[data-share-find]')) findShareTerms(input);
    else if(input.id === 'shareSearch'){
      shareView.filter.q = input.value;
      paintShareResults();
    }else if(input.id === 'shareYearFrom' || input.id === 'shareYearTo') changeYearRange(input);
  });

  $('header [data-act="export-share"]', modal.ownerDocument).addEventListener('click', event => {
    if(!dialog.isOpen()) open(event.currentTarget);
  });
}
