/* ============================================================
   数据：全部从 /api/items 读取；连不上就显示重连提示，没有演示数据
   ============================================================ */
import * as Retrieval from './retrieval.mjs';
const METADATA_FACETS = [
  {key:'year', label:'年份'},
  {key:'author', label:'作者'},
  {key:'org', label:'单位'},
  {key:'venue', label:'期刊'}
];
let apiOnline = false;
let PAPERS = [];


/* ============================================================
   工具
   ============================================================ */
const $  = (s, el=document) => el.querySelector(s);
const $$ = (s, el=document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labelOf = k => k === 'topic' ? '标签' : (METADATA_FACETS.find(f => f.key === k) || {}).label || k;
const LABEL_STATE_LABELS = {review:'待补全', untagged:'未打标', tagged:'已打标'};
const fieldLabel = k => ({title:'标题', authors:'作者', year:'年份', venue:'期刊 / 会议', orgs:'单位', abstract:'摘要'}[k] || k);
const ORGANIZE_HASH = '#organize';

function initialFacets(){
  return {
    groupFilters:{'@year':{terms:[], includeUnknown:true}},
    yearDraft:{yearFrom:'', yearTo:'', yearSingle:'', adding:false},
    metadataDraft:{}
  };
}

const state = {
  q:'',
  organizeQ:'',
  sort:'year-desc',
  workspace:'search',
  queue:'review',
  searchListScroll:0,
  searchSidebarScroll:0,
  searchExpandedPapers:new Set(),
  searchFacets:initialFacets(),
  queueFacets:{review:initialFacets(), untagged:initialFacets()},
  metadataOpen:{search:false, organize:true},
  groupsExpanded:false,
  expandedGroups:new Set(),
  filtersOpen:false,
  eval:null,
  queueEval:null,
  rescue:[],
  paperId:null,
  detailOpen:false,
  detailReturnTo:null,
  tab:'info',
  chat:[],
  busy:false,
  modalOpen:false,
  modalMode:'tags',
  metaItemId:null,
  metaEditFromDetail:false,
  metaRefresh:null,
  metaBusy:null,
  batchProgress:null,
  ai:{baseUrl:'', model:'', hasKey:false, keyHint:''},
  conversationId:null,
  scopeIds:undefined,
  scopeRevision:0,
  multiAiOpen:false,
  multiAiPendingScroll:false,
  readerAiPendingScroll:false,
  readerAiSessions:{},
  readerOpen:false,
  pendingScroll:null,
  groups:[],          // 后端按组返回的标签树
  unfiled:[],         // 未分组的标签（后端算出来的，不是数据库行）
  clean:null,         // 数据清洗的扫描结果与待处理记录
  readerTags:true,    // 阅读器右侧的打标栏是否展开
  readerAiOpen:false,
  readerItemId:null   // 阅读器里正在读的条目（loadPdf 完成前也有效）
};
let tagQuery = null;
function setTagQuery(query){ tagQuery = query; }

function labelState(p){
  return Retrieval.labelState(p);
}

let toastTimer = null;
function toast(msg){
  const t = $('#toast');
  t.innerHTML = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

/* ============================================================
   检索状态与求值
   ============================================================ */
function activeFacets(){
  return state.workspace === 'organize' ? state.queueFacets[state.queue] : state.searchFacets;
}

function getGroupFilter(id, op, facets = activeFacets()){
  const filters = facets.groupFilters;
  if(!filters[id]) filters[id] = {op:op || 'any', terms:[]};
  if(!Array.isArray(filters[id].terms)) filters[id].terms = [];
  return filters[id];
}

function metadataValues(p, key){
  return key === 'year' ? (Number.isFinite(p.year) ? [String(p.year)] : []) : Retrieval.metadataValues(p,key);
}

function groupKind(id){
  if(id === Retrieval.YEAR_GROUP) return Retrieval.YEAR;
  if(id === Retrieval.STAR_GROUP) return Retrieval.ATTR;
  if(METADATA_FACETS.some(f => '@' + f.key === id)) return Retrieval.META;
  return Retrieval.TAG;
}

function searchPapers(){
  return PAPERS.filter(p => labelState(p) === 'tagged');
}

function metadataGroups(papers, facets){
  const groups = [];
  const year = getGroupFilter(Retrieval.YEAR_GROUP,'any',facets);
  groups.push({kind:Retrieval.YEAR, group_id:Retrieval.YEAR_GROUP, terms:year.terms.slice(), includeUnknown:year.includeUnknown});

  METADATA_FACETS.slice(1).forEach(function(f){
    const id = '@' + f.key;
    const filter = getGroupFilter(id,'any',facets);
    const options = new Map();
    papers.forEach(p => metadataValues(p,f.key).forEach(function(value){
      const key = Retrieval.termKey(Retrieval.META,value);
      if(!options.has(key)) options.set(key,value);
    }));
    groups.push({kind:Retrieval.META, group_id:id, op:'any', terms:filter.terms.slice(), options:Array.from(options.values()).sort((a,b) => a.localeCompare(b,'zh'))});
  });
  return groups;
}

function retrievalGroups(papers){
  const groups = metadataGroups(papers,state.searchFacets);
  const star = getGroupFilter(Retrieval.STAR_GROUP,'any',state.searchFacets);
  groups.push({kind:Retrieval.ATTR, group_id:Retrieval.STAR_GROUP, terms:star.terms.slice(), options:[{star:true}]});

  (state.groups || []).forEach(function(g){
    groups.push({kind:Retrieval.TAG, group_id:g.id, op:'any', terms:[], options:(g.tags || []).map(t => t.id)});
  });
  groups.push({kind:Retrieval.TAG, group_id:Retrieval.UNFILED, op:'any', terms:[], options:(state.unfiled || []).map(t => t.id)});
  return groups;
}

function retrievalFilter(papers){
  return {q:state.q, tagQuery:tagQuery.get(), groups:retrievalGroups(papers)};
}

function currentEvaluation(){
  if(!state.eval){
    const papers = searchPapers();
    state.eval = Retrieval.evaluate(papers, retrievalFilter(papers));
  }
  return state.eval;
}

function sorter(a,b, sort = state.sort){
  if(a.year == null) return b.year == null ? 0 : 1;
  if(b.year == null) return -1;
  return sort === 'year-asc' ? a.year - b.year : b.year - a.year;
}

function getFiltered(){
  return currentEvaluation().matched.slice().sort(sorter);
}

function tagSelection(id){
  return tagQuery.selection(id);
}

function findGroupDef(id){
  if(id === Retrieval.UNFILED) return {id:id,name:'未分组',color:'var(--warn)',tags:state.unfiled || []};
  return (state.groups || []).find(g => g.id === id) || null;
}

function findTagById(id){
  for(const g of (state.groups || [])) for(const t of (g.tags || [])) if(t.id === id) return {group:g,tag:t};
  for(const t of (state.unfiled || [])) if(t.id === id) return {group:null,tag:t};
  return null;
}

function groupEval(id){
  const evaluation = state.workspace === 'organize' ? queueEvaluation() : currentEvaluation();
  return evaluation.groups.find(g => g.group_id === id) || null;
}

function optionEval(id,key){
  const g = groupEval(id);
  return g ? g.options.find(o => o.key === key) || null : null;
}

function termLabel(kind,term){
  if(kind === Retrieval.META) return term;
  if(kind === Retrieval.TAG){
    const hit = findTagById(term);
    return hit ? hit.tag.name : '已失效的标签';
  }
  if(kind === Retrieval.YEAR){
    if(typeof term === 'number') return String(term);
    return term.range[0] + '–' + term.range[1];
  }
  if(term && 'star' in term) return term.star ? '星标' : '非星标';
  return '';
}

function opLabel(op){ return op === 'all' ? '全部' : op === 'none' ? '排除' : '任一'; }

function checkSVG(){
  return '<svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden="true">' +
    '<path d="M2 5.1 4.1 7.2 8 3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';
}

/* ============================================================
   渲染：列表
   ============================================================ */
function groupColor(id){
  const def = findGroupDef(id);
  return id === Retrieval.UNFILED ? 'var(--warn)' : ((def && def.color) || 'var(--c-topic)');
}

function opControl(groupId,current){
  const ops = [['any','任一'],['all','全部'],['none','排除']];
  const def = findGroupDef(groupId);
  const name = (def && def.name) || '标签组';
  return '<select class="op-select" data-change="group-op" data-group="' + esc(groupId) + '" aria-label="' + esc(name) + '操作符">' +
    ops.map(([value,label]) => '<option value="' + value + '"' + (value === current ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>';
}

function renderYearOptions(){
  const filter = getGroupFilter(Retrieval.YEAR_GROUP);
  const draft = activeFacets().yearDraft;
  const chips = filter.terms.filter(Number.isInteger).map(y =>
    '<button class="filter-option" data-act="year-remove" data-year="' + y + '" aria-label="移除单年 ' + y + '" title="移除单年 ' + y + '">' + y + '<span aria-hidden="true">×</span></button>').join('');
  const rangeForm = '<span class="year-form" role="group" aria-label="年份区间">' +
    yearInput('yearFrom','起年','起始年份') + '<span class="year-dash">–</span>' + yearInput('yearTo','止年','结束年份') + '</span>';
  const singleForm = draft.adding ? '<span class="year-form">' + yearInput('yearSingle','单年','输入单年') +
    '<button class="btn tiny" data-act="year-single-confirm">确定</button></span>' :
    '<button id="yearSingleAdd" class="btn tiny" data-act="year-single-add">＋ 添加单年</button>';
  return '<span class="attr-label">年份</span>' + rangeForm +
    '<div class="year-singles" role="group" aria-label="单年筛选">' +
    (chips ? '<div class="year-chips">' + chips + '</div>' : '') + singleForm + '</div>' +
    '<label class="filter-check"><input id="yearIncludeUnknown" type="checkbox"' + (filter.includeUnknown ? ' checked' : '') + '>包含未知年份</label>';
}

function yearInput(id,placeholder,label){
  return '<input id="' + id + '" type="text" inputmode="numeric" autocomplete="off" placeholder="' + placeholder +
    '" aria-label="' + label + '" value="' + esc(activeFacets().yearDraft[id]) + '">';
}

function renderMetadataFilters(){
  const draft = activeFacets().metadataDraft;
  return '<div class="metadata-filters" role="group" aria-label="元数据检索">' + METADATA_FACETS.slice(1).map(function(f){
    const id = '@' + f.key;
    const inputId = 'metadataSearch-' + f.key;
    const listId = 'metadataList-' + f.key;
    const group = groupEval(id);
    const filter = getGroupFilter(id);
    const options = group.options.filter(o => !o.selected).map(o =>
      '<option value="' + esc(o.term) + '">' + esc(o.term) + ' · ' + o.count + '</option>').join('');
    const selected = filter.terms.map(value =>
      '<button class="filter-option" data-act="metadata-toggle" data-group="' + id + '" data-value="' + esc(value) + '" aria-pressed="true" title="移除' + f.label + '条件">' + esc(value) + ' ×</button>').join('');
    return '<div class="metadata-filter" data-group="' + id + '"><input id="' + inputId + '" type="search" list="' + listId +
      '" data-metadata-search="' + id + '" autocomplete="off" placeholder="检索' + f.label + '" aria-label="检索' + f.label +
      '" value="' + esc(draft[id] || '') + '">' +
      '<datalist id="' + listId + '">' + options + '</datalist>' +
      (selected ? '<div class="metadata-chips">' + selected + '</div>' : '') + '</div>';
  }).join('') + '</div>';
}

function renderStarFilter(){
  const starId = Retrieval.STAR_GROUP;
  const star = optionEval(starId,Retrieval.termKey(Retrieval.ATTR,{star:true}));
  return '<label class="filter-check" data-group="' + starId + '"><input id="starFilter" type="checkbox"' + (star?.selected ? ' checked' : '') +
    '>仅星标 <span class="fcount" aria-hidden="true">' + (star ? star.count : 0) + '</span></label>';
}

function renderTagGroup(groupId,isUnfiled){
  const def = findGroupDef(groupId);
  if(!def || !(def.tags || []).length) return '';
  const result = groupEval(groupId);
  const tags = def.tags.slice();
  const expanded = state.expandedGroups.has(groupId);
  const visible = expanded ? tags : tags.slice(0,4);
  const color = groupColor(groupId);
  const options = visible.map(function(t){
    const option = result && result.options.find(o => o.key === t.id);
    const selection = tagSelection(t.id);
    const definition = t.definition ? ' · ' + t.definition : '';
    const id = esc(t.id);
    return '<span class="tag-controls"><button id="tag-toggle-' + id + '" class="filter-option tag-option" style="--tc:' + color + '" data-act="tag-toggle" data-group="' + esc(groupId) + '" data-id="' + id + '"' +
      ' aria-pressed="' + (selection === 'include') + '" data-selection="' + selection + '"' +
      ' title="' + esc(t.name + ' · ' + (option ? option.count : 0) + ' 篇' + definition) + '"><span class="tname">' + esc(t.name) + '</span><span class="fcount">' + (option ? option.count : 0) + '</span></button>' +
      '<button id="tag-exclude-' + id + '" class="tag-exclude-toggle" data-act="tag-exclude" data-id="' + id + '" aria-pressed="' + (selection === 'exclude') + '" aria-label="排除标签「' + esc(t.name) + '」" title="' + (selection === 'exclude' ? '取消排除' : '排除包含此标签的文献') + '">−</button></span>';
  }).join('');
  const more = tags.length > 4 ? '<button class="qg-more" data-act="group-expand" data-group="' + esc(groupId) + '">' + (expanded ? '收起' : '+' + (tags.length - 4)) + '</button>' : '';
  const foot = result && result.foot !== null ? result.foot : '';
  return '<section class="query-group' + (isUnfiled ? ' unfiled' : '') + (expanded ? ' expanded' : '') + '" style="--gc:' + color + '">' +
    '<div class="qg-head"><span class="qg-name" title="' + esc(def.name) + '">' + esc(def.name) + '</span>' +
    (isUnfiled ? '<span class="qg-mark">整理</span>' : '') + '<span class="qg-foot">' + foot + '</span></div>' +
    '<div class="qg-controls"><div class="qg-options">' + options + '</div>' + more + '</div></section>';
}

function renderGroups(){
  const el = $('#filterzone');
  const active = document.activeElement;
  const inputId = active && (active.dataset.metadataSearch || /^year(From|To|Single|IncludeUnknown)$/.test(active.id)) ? active.id : null;
  const caret = inputId && active.selectionStart !== null ? [active.selectionStart,active.selectionEnd] : null;
  const previous = $('#advancedFilters');
  if(previous) state.metadataOpen[previous.dataset.workspace] = previous.open;
  const metadata = '<details class="advanced-filters" id="advancedFilters" data-workspace="' + state.workspace + '"' + (state.metadataOpen[state.workspace] ? ' open' : '') + '><summary>元数据筛选</summary>' +
    '<div class="year-controls" data-group="@year" role="group" aria-label="年份筛选">' + renderYearOptions() + '</div>' + renderMetadataFilters() + '</details>';
  el.innerHTML = state.workspace === 'organize' ? metadata : renderSearchGroups(metadata);
  if(inputId){
    const input = document.getElementById(inputId);
    if(input){
      input.focus({preventScroll:true});
      if(caret) input.setSelectionRange(caret[0],caret[1]);
    }
  }
}

function renderSearchGroups(metadata){
  const regular = (state.groups || []).filter(g => (g.tags || []).length);
  const limit = 6;
  const visibleRegular = state.groupsExpanded ? regular : regular.slice(0,limit);
  const hiddenN = Math.max(0,regular.length-visibleRegular.length);
  const hasUnfiled = (state.unfiled || []).length > 0;
  const tagGroups = visibleRegular.map(g => renderTagGroup(g.id,false)).join('') + (hasUnfiled ? renderTagGroup(Retrieval.UNFILED,true) : '');
  const noGroups = !regular.length && !hasUnfiled;
  return metadata + '<div class="tag-search-bar"><h3>标签筛选</h3>' +
    '<div class="tag-join" role="group" aria-label="标签组合逻辑">' +
      '<button id="tagJoinAnd" data-act="tag-join" data-op="and" aria-pressed="' + (tagQuery.get().op === 'and') + '">AND</button><button id="tagJoinOr" data-act="tag-join" data-op="or" aria-pressed="' + (tagQuery.get().op === 'or') + '">OR</button></div>' +
      renderStarFilter() +
      (tagQuery.get().exclude.length ? '<span class="tag-excluded">排除 ' + tagQuery.get().exclude.length + '</span>' : '') + '</div>' +
    (noGroups ? '<div class="group-empty"><span>暂无标签分组</span><button class="btn tiny" data-act="new-group">＋ 新建分组</button></div>' : '<div class="group-grid">' + tagGroups + '</div>') +
    (regular.length > limit ? '<div class="group-overflow"><button id="groupsExpand" data-act="groups-expand" aria-expanded="' + state.groupsExpanded + '">' + (hiddenN ? '更多组 ' + hiddenN : '收起分组') + '</button></div>' : '');
}

function queuePapers(queue){
  return PAPERS.filter(p => labelState(p) === queue);
}

function queueEvaluation(){
  if(!state.queueEval){
    const papers = queuePapers(state.queue);
    state.queueEval = Retrieval.evaluate(papers, {q:state.organizeQ, groups:metadataGroups(papers,activeFacets())});
  }
  return state.queueEval;
}

function defaultQueue(){
  if(!queuePapers('review').length && queuePapers('untagged').length) return 'untagged';
  return 'review';
}

function renderQueueHeader(){
  const evaluation = queueEvaluation();
  $('#queueCount').textContent = evaluation.count + ' / ' + evaluation.total + ' 篇';
  for(const tab of $$('.queue-tabs [role="tab"]')){
    const queue = tab.dataset.queue;
    const selected = state.queue === queue;
    tab.setAttribute('aria-selected',String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.querySelector('span').textContent = queuePapers(queue).length;
  }
  $('#papers').setAttribute('aria-labelledby','queue-' + state.queue);
  if(state.queue !== 'review'){
    $('#queueActions').innerHTML = '';
    return;
  }
  const count = evaluation.total;
  $('#queueActions').innerHTML = state.batchProgress
    ? '<span class="batch-progress" id="batchProgress" role="status">' + batchProgressText(state.batchProgress) + '</span>'
    : '<button class="btn primary" data-act="fetch-all" title="补全整个待补全队列，不受搜索和筛选限制"' + (count ? '' : ' disabled') + '>补全全部 · ' + count + ' 篇</button>';
}

function renderRescueButton(fix){
  const label = fix.action === 'include-unknown' ? '勾选「包含未知年份」' : '去掉「' + termLabel(fix.kind,fix.term) + '」';
  const text = fix.action === 'remove-tag' ? '去掉标签「' + termLabel(fix.kind,fix.term || fix.key) + '」' : label;
  return '<button class="relax-row" data-act="apply-rescue" data-kind="' + fix.action + '" data-field="' + (fix.field || '') + '" data-group="' + esc(fix.group_id) + '" data-key="' + esc(fix.key) + '"><span>' + esc(text) + '</span><b>能救回 ' + fix.rescued + ' 篇</b></button>';
}

function renderSearchHeader(ps){
  $('#searchHeader').innerHTML = '<div class="countrow"><div class="results-title"><h1 id="resultsTitle" tabindex="-1">文献检索</h1><span class="count" aria-live="polite">' + ps.length + ' / ' + currentEvaluation().total + ' 篇</span></div>' +
    '<div class="countacts"><button class="btn filter-toggle" id="filterToggle" data-act="open-filters" aria-controls="sidebar" aria-expanded="' + state.filtersOpen + '">筛选</button><select class="sel" id="sort" aria-label="排序"><option value="year-desc"' + (state.sort === 'year-desc' ? ' selected' : '') + '>年份 新→旧</option>' +
    '<option value="year-asc"' + (state.sort === 'year-asc' ? ' selected' : '') + '>年份 旧→新</option></select></div></div>';
}

function metadataLink(key,value){
  const id = '@' + key;
  const filter = getGroupFilter(id);
  const term = Retrieval.termKey(Retrieval.META,value);
  const isYear = key === 'year';
  const on = isYear ? filter.terms.includes(Number(value)) : filter.terms.some(t => Retrieval.termKey(Retrieval.META,t) === term);
  return '<button class="meta-link" data-group="' + id + '" ' +
    (isYear ? 'data-act="year-toggle" data-year="' + esc(value) : 'data-act="metadata-toggle" data-value="' + esc(value)) +
    '" aria-pressed="' + on + '" title="' + esc(labelOf(key) + '：' + value) + '">' + esc(value) + '</button>';
}

function renderPaperMetadata(p){
  const year = metadataValues(p,'year')[0];
  const authors = metadataValues(p,'author');
  const venue = metadataValues(p,'venue')[0];
  const orgs = metadataValues(p,'org');
  const main = [year ? metadataLink('year',year) : '<span class="missing-meta">年份待补</span>'];
  if(authors.length){
    main.push('<span class="meta-author">' + metadataLink('author',authors[0]) +
      (authors.length > 1 ? '<span class="meta-extra">等 ' + authors.length + ' 人</span>' : '') + '</span>');
  }
  if(venue) main.push(metadataLink('venue',venue));
  const more = (authors.length > 1 ? '<div><b>其他作者</b>' + authors.slice(1).map(v => metadataLink('author',v)).join('') + '</div>' : '') +
    (orgs.length ? '<div><b>单位</b>' + orgs.map(v => metadataLink('org',v)).join('') + '</div>' : '');
  const attachmentStatus = p.hasFile ? '' : '<span class="no-pdf-label" title="无 PDF 附件">' + importIcon('metadata') + '仅元数据</span>';
  return '<div class="paper-meta">' + main.join('<span class="meta-dot" aria-hidden="true">·</span>') + attachmentStatus + '</div>' +
    (more ? '<details class="paper-meta-more"><summary>' + (orgs.length && authors.length > 1 ? '单位与其他作者' : orgs.length ? '查看单位' : '其他作者') + '</summary><div class="meta-more-body">' + more + '</div></details>' : '');
}

function renderList(ps){
  const el = $('#papers');
  const organizing = state.workspace === 'organize';
  const scroll = el.scrollTop;
  const expanded = new Set($$('.paper-meta-more[open]',el).map(x => x.closest('.paper').dataset.id));
  if(!ps.length){
    if(!apiOnline) el.innerHTML = '<div class="empty"><div class="em">○</div><p>连不上本地服务</p><div style="font-size:11px;color:var(--muted-2);line-height:1.7;margin-bottom:12px">确认 run.py 还在运行，然后点下面重试。</div><button class="btn" data-act="reconnect">重试连接</button></div>';
    else if(organizing){
      if(queueEvaluation().total){
        el.innerHTML = '<div class="empty"><p>没有符合这些条件的文献</p><button class="btn tiny" data-act="reset-all">清除搜索与筛选</button></div>';
      }else{
        const otherQueue = state.queue === 'review' ? 'untagged' : 'review';
        const next = queuePapers(otherQueue).length
          ? '<button class="btn" data-act="switch-queue" data-queue="' + otherQueue + '">查看' + LABEL_STATE_LABELS[otherQueue] + '</button>'
          : '';
        el.innerHTML = '<div class="empty"><p>没有' + LABEL_STATE_LABELS[state.queue] + '的文献</p>' + next + '</div>';
      }
    }
    else if(!currentEvaluation().total){
      el.innerHTML = PAPERS.length
        ? '<div class="empty"><p>还没有已打标的文献</p></div>'
        : '<div class="empty"><p>书库还是空的</p><button class="btn primary" data-act="import">导入文献</button></div>';
    }
    else {
      const papers = searchPapers();
      const fixes = Retrieval.rescue(papers,retrievalFilter(papers),5);
      const suggestions = fixes.map(renderRescueButton).join('');
      el.innerHTML = '<div class="empty"><div class="em">○</div><p>没有符合这些条件的文献</p>' + suggestions + '<button class="btn tiny" data-act="reset-all">清除搜索与筛选</button></div>';
    }
    el.scrollTop = 0;
    return;
  }
  const topics = new Map();
  state.groups.forEach(g => (g.tags || []).forEach(t => topics.set(t.id,{group:g.id,color:g.color || 'var(--c-topic)'})));
  state.unfiled.forEach(t => topics.set(t.id,{group:Retrieval.UNFILED,color:'var(--warn)'}));
  el.innerHTML = ps.map(function(p){
    const tags = (p.tags.topic || []).map(function(name,i){
      const id = (p.topicIds || [])[i];
      const hit = topics.get(id);
      if(organizing || !hit) return '<span class="tag" style="--c:' + esc(hit?.color || 'var(--c-topic)') + '">' + esc(name) + '</span>';
      return '<button class="tag" style="--c:' + esc(hit.color) + '" data-act="tag-toggle" data-group="' + esc(hit.group) + '" data-id="' + esc(id) +
        '" aria-pressed="' + Boolean(tagSelection(id)) + '" data-selection="' + tagSelection(id) + '">' + esc(name) + '</button>';
    }).join('');
    const current = state.detailOpen && state.tab === 'info' && p.id === state.paperId;
    const id = esc(p.id);
    const review = organizing && state.queue === 'review';
    const readerAction = organizing && !review ? 'tag-paper' : 'open-pdf';
    const readerLabel = p.hasFile ? '打开 PDF' : '补 PDF';
    const reviewActions = review ? '<div class="paper-tools queue-paper-tools">' +
      '<button class="btn" data-act="fetch-meta" data-id="' + id + '"' + (state.metaBusy ? ' disabled' : '') + '>' +
      (state.metaBusy === p.id ? '抓取中…' : '抓取元数据') + '</button>' +
      '<button class="btn" data-act="edit-meta" data-id="' + id + '" aria-haspopup="dialog">手动补全</button></div>' : '';
    return '<article class="paper' + (current ? ' on' : '') + '" data-id="' + id + '">' +
       '<div class="paper-content">' +
         '<h2 class="ptitle"><button data-act="select" data-id="' + id + '" aria-controls="detail" aria-expanded="' + current + '" title="' + esc(p.title) + '"><span>' + esc(p.title) + '</span></button></h2>' +
         renderPaperMetadata(p) +
        (tags ? '<div class="ptags" aria-label="内容标签">' + tags + '</div>' : '') +
       '</div>' +
       '<div class="paper-actions">' +
          '<div class="paper-tools paper-primary-tools">' +
             '<button class="btn primary pdf-btn" data-act="' + readerAction + '" data-id="' + id + '">' + readerLabel + '</button>' +
            '<button class="btn" data-act="copy-cite" data-id="' + id + '">复制引用</button>' +
            '<button class="btn delete-paper-action delete-paper-trigger" data-act="delete-paper" data-id="' + id + '" aria-haspopup="dialog">删除文献</button>' +
          '</div>' +
           reviewActions +
       '</div></article>';
  }).join('');
  $$('.paper-meta-more',el).forEach(x => { x.open = expanded.has(x.closest('.paper').dataset.id); });
  syncDetailListLayout(true);
  el.scrollTop = scroll;
}

/* ============================================================
   渲染：详情
   ============================================================ */
function renderDetail(){
  const el = $('#detail');
  el.hidden = !state.detailOpen;
  syncDetailListLayout();
  syncWorkspaceFocus();
  el.setAttribute('aria-label','文献详情');
  if(el.hidden){
    el.innerHTML = '';
    return;
  }
  const p = PAPERS.find(x => x.id === state.paperId);
  const prevScroll = $('#dhead') ? $('#dhead').scrollTop : 0;
  if(!p){
    return;
  }

  const organizing = state.workspace === 'organize';
  const review = organizing && state.queue === 'review';
  const readerAction = organizing && !review ? 'tag-paper' : 'open-pdf';
  const abstract = p.abstract.trim();
  const missingCount = (p.missing || []).length;
  const identifiers = [p.doi ? 'DOI: ' + p.doi : '', p.arxivId ? 'arXiv: ' + p.arxivId : ''].filter(Boolean);

  el.innerHTML = '<div class="dtopbar">' +
      '<span class="dtopbar-title">文献详情</span>' +
      '<button class="btn icon detail-close" data-act="close-detail" aria-label="关闭详情" title="关闭详情">' +
        settingsIcon('<path d="m18 6-12 12M6 6l12 12"/>') + '</button>' +
    '</div><div class="dhead" id="dhead">' +
      '<div class="detail-actions"><button class="btn primary" data-act="' + readerAction + '" data-id="' + esc(p.id) + '">' + (p.hasFile ? '打开 PDF' : '补 PDF') + '</button>' +
        '<button class="btn" data-act="copy-cite" data-id="' + esc(p.id) + '">复制引用</button>' +
        '<button class="btn delete-paper-action delete-paper-trigger" data-act="delete-paper" data-id="' + esc(p.id) + '" aria-haspopup="dialog">删除文献</button></div>' +
      '<section class="detail-abstract"><h3 class="slabel">摘要</h3>' +
      (abstract ? '<p class="dabs">' + esc(abstract) + '</p>' :
        '<p class="dabs-miss">暂无摘要</p>') + '</section>' +
       '<section class="dmeta" aria-label="元数据">' +
         '<div class="dmeta-head"><h3 class="slabel">元数据</h3>' +
           '<details class="dmeta-menu"><summary title="元数据操作" aria-label="元数据操作">' +
             '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
             '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></summary>' +
             '<div class="dmeta-menu-actions">' +
               '<button data-act="edit-meta" data-id="' + esc(p.id) + '" aria-haspopup="dialog">修改元数据</button>' +
               '<button data-act="refresh-meta" data-id="' + esc(p.id) + '" aria-haspopup="dialog">重新抓取元数据</button>' +
             '</div></details></div>' +
         '<div class="dmeta-info">' +
           (missingCount ? '<p class="dmeta-missing">缺 ' + missingCount + ' 项元数据</p>' : '') +
           identifiers.map(value => '<p>' + esc(value) + '</p>').join('') +
         '</div>' +
      '</section>' +
      '<section class="dnote">' +
        '<h3 class="slabel">我的笔记 <span class="hint">打开 PDF 后编辑</span></h3>' +
        (p.note ? '<p class="dnote-text">' + esc(p.note) + '</p>' : '<p class="dabs-miss">暂无笔记</p>') +
      '</section>' +
    '</div>';

  el.scrollTop = 0;

  const dh = $('#dhead');
  if(dh){
    if(state.pendingScroll === 'top') dh.scrollTop = 0;
    else dh.scrollTop = prevScroll;
  }
  state.pendingScroll = null;
}

/* ---------- 确认 / 归组弹层 ---------- */
async function openTagDefDialog(tagId, name){
  // 先取一次最新标签树：弹层里的预填必须是库里的值，
  // 否则一个过期的空定义会把用户之前写的定义覆盖掉。
  await refreshGroups();
  const hit = findTag(name);
  const def = (hit && hit.tag && hit.tag.definition) || '';
  state.modalMode = 'tag-def';
  state.modalOpen = true;
  state.dialog = { kind: 'tag-def', tagId: tagId, name: name, definition: def };
  renderModal();
}

/* 一句话定义属于标签：它压的是一个概念，不是一篇文献。 */
function renderTagDefDialog(){
  const modal = $('#modal');
  const d = state.dialog || {};
  modal.classList.add('open');
  modal.innerHTML = '<div class="modal-card" style="width:min(460px,92vw)">' +
    '<div class="mhead"><div><h3>「' + esc(d.name) + '」的一句话定义</h3>' +
      '<p>让它说清这个标签收什么。它会出现在标签库的悬停提示里，不进检索。</p></div></div>' +
    '<div class="groupbar">' +
      '<input id="tagDefInput" maxlength="120" placeholder="如「数字预失真，用于功放线性化」" value="' + esc(d.definition || '') + '" autocomplete="off">' +
    '</div>' +
    '<div class="metafoot">' +
      '<button class="btn" data-act="dialog-cancel">取消</button>' +
      '<button class="btn primary" data-act="dialog-confirm">保存定义</button>' +
    '</div>' +
  '</div>';
  setTimeout(function(){ const i = $('#tagDefInput'); if(i){ i.focus(); i.select(); } }, 0);
}

function openLibraryDialog(kind, id, name, count){
  state.modalMode = 'group-dialog';
  state.modalOpen = true;
  state.dialog = { kind, tagId: id, name, count, groupId: kind === 'delete-group' ? id : null };
  renderModal();
  if(kind === 'delete-tag') $('[data-act="dialog-cancel"]').focus();
}

function openTagRenameDialog(tagId){
  const hit = findTagById(tagId);
  if(!hit) return;
  state.dialog = {kind:'rename-tag', tagId, name:hit.tag.name, draft:hit.tag.name,
    libraryScroll:$('.settings-content').scrollTop};
  state.modalMode = 'tag-rename';
  renderModal();
  $('#tagRenameInput').select();
}

function renderTagRenameDialog(){
  const d = state.dialog;
  const modal = $('#modal');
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
  const modal = $('#modal');
  const d = state.dialog || {};
  const groups = state.groups || [];
  modal.classList.add('open');

  if(d.kind === 'create-group'){
    modal.innerHTML = '<div class="modal-card" style="width:min(460px,92vw)">' +
      '<div class="mhead"><h3>新建组</h3></div>' +
      '<div class="groupbar">' +
        '<input id="libNewGroupName" placeholder="组名，如「功放组」" autocomplete="off" maxlength="120">' +
      '</div>' +
      '<div class="metafoot">' +
        '<button class="btn" data-act="dialog-cancel">取消</button>' +
        '<button class="btn primary" data-act="dialog-confirm">建组</button>' +
      '</div>' +
    '</div>';
    setTimeout(function(){ const i = $('#libNewGroupName'); if(i) i.focus(); }, 0);
    return;
  }

  if(d.kind === 'delete-group' || d.kind === 'delete-tag'){
    const subject = d.kind === 'delete-tag' ? '标签' : '组';
    const impact = d.kind === 'delete-tag'
      ? (d.count ? '将从 ' + d.count + ' 篇文献中移除这个标签，文献和 PDF 会保留。' : '当前有 0 篇文献使用这个标签。') + ' 此操作无法撤销。'
      : '组里的标签会退回未分组，标签本身不会被删掉。';
    const disabled = d.busy ? ' disabled' : '';
    modal.innerHTML = '<div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="libDeleteTitle" aria-describedby="libDeleteImpact" style="width:min(460px,92vw)">' +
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

  const destinations = groups.concat(findGroupDef(Retrieval.UNFILED)).filter(g => g.id !== d.sourceId);
  modal.innerHTML = '<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="libPickTitle" style="width:min(460px,100%)">' +
    '<div class="mhead"><h3 id="libPickTitle">移动标签「' + esc(d.name) + '」</h3></div>' +
    '<div class="pickgrouplist">' + destinations.map(function(g){
      return '<button class="pickgroup" data-act="dialog-pick-group" data-id="' + esc(g.id) +
        '" style="--c:' + esc(g.color || 'var(--c-topic)') + '">' +
        '<span class="gdot"></span>' + esc(g.name) +
        '<span class="cnt">' + g.tags.length + ' 个标签</span></button>';
    }).join('') + '</div>' +
    '<div class="metafoot"><button class="btn" data-act="dialog-cancel">取消</button></div>' +
  '</div>';
}

function chooseTagDestination(tagId){
  const hit = findTagById(tagId);
  if(!hit) return;
  const sourceId = hit.group?.id ?? Retrieval.UNFILED;
  state.dialog = {kind:'pick-tag-group', tagId, name:hit.tag.name, sourceId,
    libraryScroll:$('#settings-tags').parentElement.scrollTop};
  state.modalMode = 'group-dialog';
  renderModal();
}

function confirmTagMove(tagId, sourceId, targetId){
  if(sourceId === targetId) return;
  const hit = findTagById(tagId);
  const target = findGroupDef(targetId);
  if(!hit || !target || (hit.group?.id ?? Retrieval.UNFILED) !== sourceId){
    toast('标签或分组已变化，请重新选择');
    return;
  }
  const libraryScroll = state.dialog?.libraryScroll ?? $('#settings-tags').parentElement.scrollTop;
  state.dialog = {kind:'move-tag', tagId, name:hit.tag.name, sourceId, targetId,
    sourceName:hit.group?.name ?? '未分组', targetName:target.name, libraryScroll};
  state.modalMode = 'group-dialog';
  renderModal();
}

let libraryDrag = null;
let libraryDropTarget = null;

function clearLibraryDrag(){
  if(!libraryDrag) return;
  libraryDrag.pill.classList.remove('lib-dragging');
  for(const group of $$('#modal .lib-drop-ready')) group.classList.remove('lib-drop-ready', 'lib-drop-active');
  libraryDrag = null;
  libraryDropTarget = null;
}

const libraryModal = $('#modal');
libraryModal.addEventListener('dragstart', function(e){
  const handle = e.target.closest('[data-tag-drag]');
  if(state.modalMode !== 'tags' || !handle || !e.dataTransfer) return;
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

function isTagMoveDialog(){
  return state.modalMode === 'group-dialog' &&
    (state.dialog?.kind === 'move-tag' || state.dialog?.kind === 'pick-tag-group');
}

/* ---------- 组 ---------- */
let readerTagPicker = null;
let updateSettingsApi = null;
let tagLibrary = null;
function setReaderTagPicker(picker){ readerTagPicker = picker; }
function setUpdateSettings(api){ updateSettingsApi = api; }
function setTagLibrary(library){ tagLibrary = library; }
function findTag(name){ return readerTagPicker.findTag(name); }
function topicColor(name){ return readerTagPicker.topicColor(name); }
/* ---------- 阅读器右侧打标栏 ---------- */
function readerPaper(){
  // 打开阅读器时 pdfView.itemId 还没赋值（loadPdf 是异步的），
  // 所以用 state.readerItemId 作为唯一来源，避免侧栏先渲染成「不在书库」。
  const id = state.readerItemId || pdfView.itemId;
  return PAPERS.find(x => x.id === id) || null;
}

function canEditReaderNote(itemId){
  return state.readerOpen && state.readerItemId === itemId &&
    pdfView.itemId === itemId && pdfView.pages.length > 0;
}

function readerAISession(){
  const p = readerPaper();
  if(!p) return null;
  if(!state.readerAiSessions[p.id]){
    state.readerAiSessions[p.id] = {chat:[], busy:false, conversationId:null};
  }
  return state.readerAiSessions[p.id];
}

function renderReaderSide(){
  const el = $('#readerSide');
  const tagsPane = $('.reader-tags-pane', el);
  const active = document.activeElement;
  const inTagsPane = tagsPane.contains(active);
  const activeId = inTagsPane ? active.id : '';
  const tagsOn = state.readerTags !== false;
  const layoutChanged = el.hidden !== !tagsOn;
  el.hidden = !tagsOn;
  if(layoutChanged && pdfView.fit && pdfView.itemId === state.readerItemId) fitWidth();
  const tagsButton = $('#readerTagsBtn');
  if(tagsButton) tagsButton.setAttribute('aria-pressed', String(tagsOn));
  if(!tagsOn){ tagsPane.replaceChildren(); return; }
  const tagsScroll = tagsPane.scrollTop;

  const p = readerPaper();
  const pending = p ? readerTagPicker.pendingTags(p.id) : new Map();
  const existing = p ? [...new Set([...p.tags.topic, ...Array.from(pending || [])
    .filter(([, adding]) => adding).map(([name]) => name)])] : [];
    const tagsHTML = !p
    ? '<p class="rs-now">这一篇不在书库里，无法打标。</p>'
    :
    '<div>' +
      '<div class="rs-lab">本文标签 <span class="hint">' + (existing.length ? existing.length + ' 个' : '') + '</span>' +
        '<button class="linkbtn sp" data-act="rt-open-lib">标签库</button>' +
        '<button class="rs-st' + (p.starred ? ' on' : '') + '" data-act="rt-star">' +
          (p.starred ? '★ 已标' : '☆ 标星') + '</button>' +
      '</div>' +
      '<div class="rs-tags">' +
        (existing.length
          ? existing.map(function(t){
              const hit = findTag(t);
              const def = (hit && hit.tag && hit.tag.definition) ? hit.tag.definition : '';
              return '<span class="tag" style="--c:' + topicColor(t) + '"' +
                (def ? ' title="' + esc(def) + '"' : '') + '>' +
                '<span class="taglabel">' + esc(t) + '</span>' +
                '<button class="tagx" data-act="rt-del-tag" data-name="' + esc(t) +
                '" aria-label="从本文移除标签「' + esc(t) + '」" title="从本文移除"' +
                (pending?.has(t) ? ' disabled' : '') + '>×</button>' +
              '</span>';
            }).join('')
          : '<span class="none">还没有标签</span>') +
      '</div>' +
    '</div>' +
    readerTagPicker.readerTagPickerHTML(existing, pending) +
    '<section id="readerNoteSection"' + (canEditReaderNote(p.id) ? '' : ' hidden') + '>' +
      '<label class="rs-lab" for="readerNote">我的笔记 <span class="hint">' + (apiOnline ? '自动保存' : '未连接') + '</span></label>' +
      '<textarea class="note" id="readerNote" data-item-id="' + esc(p.id) + '" rows="5" placeholder="摘录、疑问、可以借鉴的地方…">\n' + esc(p.note) + '</textarea>' +
    '</section>';

  tagsPane.innerHTML = tagsHTML;

  const nextActive = activeId ? document.getElementById(activeId) :
    inTagsPane && active.dataset.name ? $$("[data-act='" + active.dataset.act + "']", tagsPane)
      .find(button => button.dataset.name === active.dataset.name) : null;
  if(nextActive && !nextActive.closest('[hidden]') &&
     (activeId !== 'readerNote' || active.dataset.itemId === p?.id)){
    nextActive.focus({preventScroll:true});
    if(typeof active.selectionStart === 'number'){
      nextActive.setSelectionRange(active.selectionStart, active.selectionEnd, active.selectionDirection);
      nextActive.scrollTop = active.scrollTop;
    }
  }
  tagsPane.scrollTop = tagsScroll;
}

function toggleReaderSide(){
  state.readerTags = state.readerTags === false;
  if(!state.readerTags && state.readerAiOpen) closeReaderAI(false);
  renderReaderSide();
  const target = state.readerTags ? ($('#rtName') || $('#rtGroup') || $('#rtNewGroup')) : $('#readerTagsBtn');
  target?.focus({preventScroll:true});
}

function renderReaderAI(){
  const launcher = $('#readerAiLauncher');
  const panel = $('#readerAiPanel');
  const paper = state.readerOpen && readerPaper();
  const open = Boolean(paper && state.readerAiOpen);
  launcher.innerHTML = paper ? aiLauncherButton('reader-ai-open', panel.id, open, '1 篇') : '';
  syncAiPanel(launcher, panel, open);
  $('#readerSide .reader-tags-pane').inert = open;
  if(!paper){ panel.innerHTML = ''; return; }
  if(!open) return;

  const input = $('#readerAiInput', panel);
  const draft = input?.value || '';
  const previousFocus = panel.contains(document.activeElement);
  const previousScroll = $('#readerAiMsgs', panel)?.scrollTop || 0;
  panel.innerHTML = aiPanelHeading('单篇问答', paper.title || '未命名', 'reader-ai-close', '关闭单篇问答') + renderAI({mode:'reader'});
  const messages = $('#readerAiMsgs', panel);
  messages.scrollTop = state.readerAiPendingScroll ? messages.scrollHeight : previousScroll;
  state.readerAiPendingScroll = false;
  const nextInput = $('#readerAiInput', panel);
  if(nextInput) nextInput.value = draft;
  if(previousFocus && !state.modalOpen) focusReaderAI();
}

function focusReaderAI(){
  const panel = $('#readerAiPanel');
  const target = $('#readerAiInput:not(:disabled)', panel) || $('[data-act="open-settings"]', panel) ||
    $('[data-act="reader-ai-close"]', panel);
  (target || panel).focus({preventScroll:true});
}

function openReaderAI(){
  if(!state.readerOpen || !readerPaper()) return;
  if(state.readerTags === false){
    state.readerTags = true;
    renderReaderSide();
  }
  state.readerAiOpen = true;
  renderReaderAI();
  focusReaderAI();
}

function closeReaderAI(restoreFocus = true){
  state.readerAiOpen = false;
  if(document.activeElement.closest('#readerAiPanel')) document.activeElement.blur();
  renderReaderAI();
  if(restoreFocus) $('#readerAiLauncher .multi-ai-trigger')?.focus({preventScroll:true});
}

function aiScope(){
  return currentListPapers();
}

function renderAI(options = {}){
  const readerMode = options.mode === 'reader';
  const paper = readerMode ? readerPaper() : null;
  const session = readerMode ? readerAISession() : null;
  const messages = readerMode ? (session ? session.chat : []) : state.chat;
  const total = readerMode ? (paper ? 1 : 0) : aiScope().length;
  const busy = readerMode ? Boolean(session && session.busy) : state.busy;
  const inputId = readerMode ? 'readerAiInput' : 'chatInput';
  const formId = readerMode ? 'readerAiChatForm' : 'chatForm';
  const messagesId = readerMode ? 'readerAiMsgs' : 'msgs';
  const clearAction = readerMode ? 'reader-ai-clear' : 'clear-chat';
  const quickAction = readerMode ? 'reader-ai-quick' : 'quick';
  const inner = messages.length
    ? messages.map(msgHTML).join('')
    : '<div class="chatempty">' +
        '<div class="ce-ic">✦</div>' +
        '<p>' + (readerMode
          ? '范围已锁定在当前文献。<br>可以直接询问方法、结论或局限。'
          : '范围已锁定在当前文献列表。<br>问它们的差异、共识或时间线。') + '</p>' +
      '</div>';
  const prompts = readerMode
    ? ['这篇文献解决了什么问题？', '总结方法与主要结论', '它的局限性是什么？']
    : ['这几篇的方法有什么差异？', '按时间梳理这个方向', '总结共同结论', '哪些结论互相矛盾？'];

  let scopeBar;
  if(readerMode){
    scopeBar = '<div class="scopebar">' +
      '<span class="lockic">' +
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
          '<rect x="3" y="7" width="10" height="7" rx="1.8" stroke="currentColor" stroke-width="1.3"/>' +
          '<path d="M5.5 7V5.4a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" stroke-width="1.3"/>' +
        '</svg>' +
      '</span>' +
      '<div class="scope-txt"><b>只读当前文献</b></div>' +
      '<div class="scope-acts">' +
        (messages.length && !busy ? '<button class="linkbtn" data-act="' + clearAction + '">清空</button>' : '') +
      '</div>' +
    '</div>';
  }else{
    scopeBar = '<div class="scopebar">' +
      '<span class="lockic">' +
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
          '<rect x="3" y="7" width="10" height="7" rx="1.8" stroke="currentColor" stroke-width="1.3"/>' +
          '<path d="M5.5 7V5.4a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" stroke-width="1.3"/>' +
        '</svg>' +
      '</span>' +
      '<div class="scope-txt"><b>只读当前列表的 ' + total + ' 篇</b>' +
        '<span>回答不会引用列表外文献，每个结论都带出处</span></div>' +
      '<div class="scope-acts">' +
        (messages.length && !busy ? '<button class="linkbtn" data-act="' + clearAction + '">清空</button>' : '') +
      '</div>' +
      '</div>';
  }

  const composer = state.ai.hasKey
    ? '<form class="composer" id="' + formId + '">' +
        '<input id="' + inputId + '" aria-label="' + (readerMode ? '单篇文献问题' : '多文献问题') + '" placeholder="' + (readerMode ? '在这篇文献里提问…' : '只在这 ' + total + ' 篇里提问…') + '" autocomplete="off"' + (total && !busy ? '' : ' disabled') + '>' +
        '<button class="btn primary" type="submit"' + (total && !busy ? '' : ' disabled') + '>' + (busy ? '回答中…' : '发送') + '</button>' +
      '</form>'
    : '<div class="nokey">' +
        '<div><b>还没有配置模型</b><span>自带 OpenAI 兼容 Key，配置后才能提问。</span></div>' +
        '<button class="btn tiny primary" data-act="open-settings" data-section="model" aria-haspopup="dialog">配置模型</button>' +
      '</div>';

  return '<div class="dbody chat">' +
    '<div class="chat-top">' + scopeBar + '</div>' +
    '<div class="msgs" id="' + messagesId + '">' + inner + '</div>' +
    '<div class="composer-wrap">' +
      (!messages.length
        ? '<div class="quick">' + prompts.map(q =>
            '<button data-act="' + quickAction + '" data-q="' + esc(q) + '">' + esc(q) + '</button>'
          ).join('') + '</div>'
        : '') +
      composer +
      '<p class="footnote">' +
        (state.ai.hasKey ? '模型：' + esc(state.ai.model || '—') + ' · ' : '') +
        '只把问题与这段范围的摘录发给模型服务；库文件和笔记不会整体上传。' +
      '</p>' +
    '</div>' +
  '</div>';
}

function msgHTML(m){
  if(m.role === 'user'){
    return '<div class="msg user"><div class="bubble">' + esc(m.text) + '</div></div>';
  }
  if(m.pending){
    return '<div class="msg ai"><div class="typing"><i></i><i></i><i></i></div></div>';
  }
  const cites = m.cites || [];
  const citesHTML = cites.length
    ? '<div class="cites">' + cites.map(function(c, i){
        const itemId = c.itemId || c;
        const found = PAPERS.find(x => x.id === itemId);
        const title = c.title || (found ? found.title : itemId);
        const page = c.page || 0;
        return '<button data-act="cite" data-id="' + esc(itemId) + '" data-page="' + page + '"' +
          ' title="' + (page > 0 ? '打开第 ' + page + ' 页' : '打开这条文献') + '">' +
          '<b>' + (i + 1) + '</b><span class="ct">' + esc(title) + '</span>' +
          (page > 0 ? '<span class="cp">p.' + page + '</span>' : '') +
        '</button>';
      }).join('') + '</div>'
    : '';
  if(m.error){
    return '<div class="msg ai">' +
      '<div class="aimeta">AI · 出错</div>' +
      '<div class="aitext aierr">' + esc(m.text) + '</div>' +
    '</div>';
  }
  return '<div class="msg ai">' +
    '<div class="aimeta">AI · 范围 ' + (m.n || 0) + ' 篇' +
      (cites.length ? ' · ' + cites.length + ' 条引用' : '') +
      (m.model ? ' · ' + esc(m.model) : '') + '</div>' +
    '<div class="aitext">' + fmtAI(m.text, cites) + '</div>' +
    citesHTML +
  '</div>';
}

function fmtAI(text, cites){
  let h = esc(text || '');
  h = h.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  if(cites.length){
    h = h.replace(/\[(\d+)\]/g, function(match, i){
      const citation = cites[parseInt(i, 10) - 1];
      if(!citation) return match;
      const itemId = citation.itemId || citation;
      const page = citation.page || 0;
      return '<button class="cite" data-act="cite" data-id="' + esc(itemId) + '" data-page="' + page + '">[' + i + ']</button>';
    });
  }
  h = h.replace(/\n/g, '<br>');
  return h;
}

/* AI 回答由后端 /api/ai/ask 生成 */

async function send(text, options = {}){
  const readerMode = options.mode === 'reader';
  const session = readerMode ? readerAISession() : null;
  if(readerMode ? !session || session.busy : state.busy) return;
  const scope = readerMode ? [readerPaper()].filter(Boolean) : aiScope();
  if(!scope.length) return;
  if(!state.ai.hasKey){ toast('先配置模型 Key'); openSettings('model'); return; }

  const messages = readerMode ? session.chat : state.chat;
  const readerRequestItemId = readerMode ? readerPaper()?.id : null;
  const listRequestScope = readerMode ? '' : scope.map(p => p.id).sort().join(',');
  const listRequestRevision = state.scopeRevision;
  const listScopeIsCurrent = () => state.scopeRevision === listRequestRevision &&
    currentListPapers().map(p => p.id).sort().join(',') === listRequestScope;
  messages.push({role:'user', text:text});
  messages.push({role:'ai', pending:true});
  if(readerMode) session.busy = true;
  else state.busy = true;
  if(readerMode){
    state.readerAiPendingScroll = true;
    const input = $('#readerAiInput');
    if(input) input.value = '';
    renderReaderAI();
  }else{
    state.multiAiPendingScroll = true;
    renderMultiAI(currentListPapers());
  }

  try{
    const res = await fetch('/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: text,
        itemIds: scope.map(p => p.id),
        conversationId: readerMode ? session.conversationId : state.conversationId,
        includeCitations: !readerMode
      })
    });
    const data = await res.json().catch(function(){ return {}; });
    if(!res.ok){
      const detail = typeof data.detail === 'string' ? data.detail : ('请求失败（' + res.status + '）');
      throw new Error(detail);
    }
    if(!readerMode && !listScopeIsCurrent()) return;
    if(readerMode) session.conversationId = data.conversationId || null;
    else{
      state.conversationId = data.conversationId || null;
      rememberConversation();
    }
    let answer = String(data.answer || '');
    let citations = !readerMode && Array.isArray(data.citations) ? data.citations : [];
    if(citations.length){
      const used = [];
      answer = answer.replace(/\[(\d+)\]/g, function(match, digit){
        const index = parseInt(digit, 10) - 1;
        if(index < 0 || index >= citations.length) return match;
        let position = used.indexOf(index);
        if(position === -1){
          used.push(index);
          position = used.length - 1;
        }
        return '[' + (position + 1) + ']';
      });
      if(used.length){
        citations = used.map(function(index){ return citations[index]; });
      }
    }
    messages.pop();
    messages.push({
      role: 'ai',
      text: answer,
      cites: citations,
      n: data.scopeCount || scope.length,
      model: data.model || ''
    });
  }catch(err){
    messages.pop();
    messages.push({
      role: 'ai',
      error: true,
      text: String((err && err.message) || err)
    });
  }finally{
    if(readerMode) session.busy = false;
    else state.busy = false;
    if(readerMode){
      if(state.readerOpen && state.readerItemId === readerRequestItemId){
        state.readerAiPendingScroll = true;
        if(state.readerAiOpen) renderReaderAI();
      }
    }else{
      state.multiAiPendingScroll = listScopeIsCurrent();
      renderMultiAI(currentListPapers());
    }
    const input = readerMode
      ? (state.readerAiOpen && state.readerItemId === readerRequestItemId ? $('#readerAiInput') : null)
      : (listScopeIsCurrent() && $('#multiAiPanel').classList.contains('open') ? $('#chatInput') : null);
    if(input && !state.modalOpen) input.focus({preventScroll:true});
  }
}

function citeJump(itemId, page){
  selectPaper(itemId);
  openReader(itemId);
  let tries = 0;
  (function step(){
    tries++;
    if(!state.readerOpen) return;
    if(pdfView.itemId === itemId && pdfView.pages.length){
      goToPage(page, false);
      return;
    }
    if(tries < 120) setTimeout(step, 100);
  })();
}

/* ============================================================
   通用设置
   ============================================================ */
const SETTINGS_SECTIONS = [
  {id:'appearance', label:'外观设置', icon:'<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>'},
  {id:'workspace', label:'工作区', icon:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'},
  {id:'tags', label:'标签设置', icon:'<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>'},
  {id:'model', label:'模型配置', icon:'<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2"/>'},
  {id:'update', label:'关于与更新', icon:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>'},
];
const settingsIcon = inner => '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
let settingsOpener = null;

function isSettingsMode(){
  return SETTINGS_SECTIONS.some(section => section.id === state.modalMode);
}

function openSettings(section = 'appearance', opener = null){
  settingsOpener = opener;
  state.modalOpen = true;
  selectSettingsSection(section);
  $('.settings-nav [aria-current="true"]').focus();
}

function closeSettings(){
  if(updateSettingsApi?.isInstalling()) return;
  state.modalOpen = false;
  renderModal();
  const opener = settingsOpener?.isConnected ? settingsOpener : $('.topacts [data-act="open-settings"]');
  if(state.readerOpen && state.readerAiOpen) focusReaderAI();
  else opener?.focus({preventScroll:true});
  settingsOpener = null;
}

function selectSettingsSection(section){
  if(updateSettingsApi?.isInstalling()) return;
  state.modalMode = section;
  renderModal();
  $('.settings-content').scrollTop = 0;
}

function renderSettingsModal(){
  const modal = $('#modal');
  modal.classList.add('open');
  if(!$('.settings-card', modal)){
    const themeOption = (value, label, icon) => '<label class="theme-option"><input type="radio" name="theme" value="' + value + '"' +
      (document.documentElement.dataset.theme === value ? ' checked' : '') + '><span>' + settingsIcon(icon) + label + '</span></label>';
    modal.innerHTML = '<div class="modal-card settings-card" role="dialog" aria-modal="true" aria-labelledby="settingsTitle">' +
      '<header class="mhead"><h3 id="settingsTitle">通用设置</h3>' +
        '<button class="btn icon" data-act="close-settings" title="关闭" aria-label="关闭通用设置">' +
          settingsIcon('<path d="m18 6-12 12M6 6l12 12"/>') + '</button>' +
      '</header>' +
      '<div class="settings-layout"><nav class="settings-nav" aria-label="设置分类">' +
        SETTINGS_SECTIONS.map(({id, label, icon}) => '<button data-act="settings-section" data-section="' + id +
          '" aria-controls="settings-' + id + '">' + settingsIcon(icon) + label + '</button>').join('') +
      '</nav><div class="settings-content">' +
        '<section id="settings-appearance" hidden><h4>外观设置</h4><fieldset class="settings-field"><legend>主题</legend><div class="theme-options">' +
          themeOption('light', '日间', '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42m-11.3 11.3-1.42 1.42"/>') +
          themeOption('dark', '夜间', '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6.5 6.5 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>') +
        '</div></fieldset></section><section id="settings-workspace" hidden></section><section id="settings-tags" hidden></section><section id="settings-model" hidden></section><section id="settings-update" hidden></section>' +
      '</div></div></div>';
  }
  $$('.settings-nav button', modal).forEach(function(button){
    const active = button.dataset.section === state.modalMode;
    button.setAttribute('aria-current', active ? 'true' : 'false');
    document.getElementById(button.getAttribute('aria-controls')).hidden = !active;
  });
  if(state.modalMode === 'tags') renderTagSettings();
  if(state.modalMode === 'model' && !$('#settings-model').hasChildNodes()) renderModelSettings();
  if(state.modalMode === 'workspace' && !$('#settings-workspace').hasChildNodes()) loadWorkspaceSettings();
  if(state.modalMode === 'update'){
    updateSettingsApi?.render();
    updateSettingsApi?.refreshStatus();
  }
}

let workspaceInfo = null;
let workspaceTarget = null;
let workspaceMessage = '';
let workspaceBusy = false;

function workspaceSize(bytes){
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let unit = 0;
  while(bytes >= 1024 && unit < units.length - 1){ bytes /= 1024; unit++; }
  return bytes.toLocaleString(undefined, {maximumFractionDigits:1}) + ' ' + units[unit];
}

function renderWorkspaceSettings(){
  const section = $('#settings-workspace');
  if(!section) return;
  const info = workspaceInfo;
  const target = workspaceTarget;
  const disabled = workspaceBusy ? ' disabled' : '';
  section.innerHTML = '<h4>工作区</h4>' + (info?.path ?
    '<dl class="workspace-settings-paths"><dt>当前位置</dt><dd>' + esc(info.path) + '</dd>' +
    (target ? '<dt>新位置</dt><dd>' + esc(target.target) + '</dd><dt>待复制</dt><dd>' +
      esc(workspaceSize(target.bytes)) + ' · ' + target.files + ' 个文件</dd><dt>目标磁盘剩余</dt><dd>' +
      esc(workspaceSize(target.free)) + '</dd>' : '') + '</dl>' +
    '<div class="metafoot workspace-settings-actions"><button class="btn" data-act="workspace-open"' + disabled + '>打开文件夹</button>' +
    '<button class="btn' + (target ? '' : ' primary') + '" data-act="workspace-choose"' +
      (info.disabled ? ' disabled' : disabled) + '>' + (target ? '重新选择…' : '更改工作区…') + '</button></div>' : '') +
    (target ? '<p class="setnote">应用将暂停使用书库，迁移完成后自动打开新位置。确认新书库可用后，将清理旧副本。</p>' +
      '<div class="metafoot"><button class="btn" data-act="workspace-cancel"' + disabled + '>取消</button>' +
      '<button class="btn primary" data-act="workspace-start"' + disabled + '>确认迁移</button></div>' : '') +
    '<p class="settings-sub" role="status">' + esc(workspaceMessage || info?.notice || info?.disabled || (!info ? '正在读取工作区…' : '')) + '</p>';
}

async function loadWorkspaceSettings(){
  renderWorkspaceSettings();
  try{
    const api = window.pywebview?.api;
    workspaceInfo = api ? await api.workspace_info() : {disabled:'请在 Windows 桌面版管理工作区。'};
    if(workspaceInfo.error) workspaceMessage = workspaceInfo.error;
  }catch(err){
    workspaceInfo = {disabled:'无法读取工作区设置。'};
  }
  renderWorkspaceSettings();
}

async function workspaceAction(action){
  if(workspaceBusy) return;
  workspaceMessage = '';
  if(action === 'cancel'){
    workspaceTarget = null;
    renderWorkspaceSettings();
    $('.settings-content [data-act="workspace-choose"]')?.focus();
    return;
  }
  if(action === 'choose') workspaceTarget = null;
  workspaceBusy = true;
  if(action === 'start') workspaceMessage = '正在关闭书库并准备迁移…';
  renderWorkspaceSettings();
  try{
    const result = await window.pywebview.api['workspace_' + action]();
    if(result.error) workspaceMessage = result.error;
    else if(action === 'choose' && result.target) workspaceTarget = result;
  }catch(err){
    workspaceMessage = '工作区操作失败，请重试。';
  }finally{
    workspaceBusy = false;
    renderWorkspaceSettings();
    $('.settings-content [data-act="workspace-' + (action === 'choose' && workspaceTarget ? 'start' : action) + '"]')?.focus();
  }
}

async function confirmWorkspaceStarted(){
  const api = window.pywebview?.api;
  if(!api?.workspace_ready || !apiOnline) return;
  try{
    const result = await api.workspace_ready();
    if(result.error) toast(result.error);
  }catch(err){
    toast('未能确认工作区启动，旧副本已保留。');
  }
}

window.addEventListener('pywebviewready', function(){
  if($('#settings-workspace')) loadWorkspaceSettings();
  updateSettingsApi?.refreshStatus();
  confirmWorkspaceStarted();
});
window.addEventListener('colophon-workspace-updated', function(){
  if($('#settings-workspace')) loadWorkspaceSettings();
});

function renderModelSettings(){
  const ai = state.ai;

  const field = (id, value, placeholder, type) =>
    '<input class="textinput" id="' + id + '"' + (type ? ' type="' + type + '"' : '') +
      ' value="' + esc(value ?? '') + '" placeholder="' + esc(placeholder || '') + '">';
  const row = (label, id, value, placeholder, type) => '<div class="mfrow"><label for="' + id + '">' + label + '</label>' +
    field(id, value, placeholder, type) + '</div>';

  $('#settings-model').innerHTML = '<h4>模型配置</h4><p class="settings-sub">OpenAI 兼容接口；Key 只保存在本地书库</p>' +
    '<div class="metaform">' +
      row('接口地址', 'setBaseUrl', ai.baseUrl || 'https://api.openai.com/v1', 'https://api.openai.com/v1') +
      row('模型', 'setModel', ai.model || 'gpt-4o-mini', 'gpt-4o-mini') +
      row('API Key', 'setKey', '', ai.hasKey ? ('已保存' + (ai.keyHint ? ' ' + ai.keyHint : '') + '，留空不改') : 'sk-...', 'password') +
    '</div>' +
    '<p class="setnote">' +
      'Key 只写在本机的 <code>library/library.db</code>，不会出现在页面或日志里。' +
      '提问时只把问题与命中文献的摘录发给这个接口；「抓取元数据」在规则补不全时，会发 PDF 前两页文本，扫描件则发首页图片。整库文件不会上传。' +
      '换成本地模型（Ollama、LM Studio 等）时，把接口地址指向它的 /v1 即可；识图需要模型支持 image_url，纯文本模型只能读有文本层的 PDF。' +
    '</p>' +
    '<div class="metafoot">' +
      (ai.hasKey ? '<button class="btn tiny" data-act="clear-key">清除 Key</button>' : '<span></span>') +
      '<button class="btn primary" data-act="save-settings">保存</button>' +
    '</div>';
}

async function saveAISettings(button){
  const val = id => {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  };
  const payload = { baseUrl: val('setBaseUrl'), model: val('setModel') };
  const key = val('setKey');
  if(key) payload.apiKey = key;
  button.disabled = true;
  try{
    const res = await fetch('/api/settings/ai', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if(!res.ok) throw new Error('http ' + res.status);
    state.ai = await res.json();
    renderAll();
    if(button.isConnected){
      if(state.modalMode === 'model') closeSettings();
      else renderModelSettings();
    }
    if(state.readerOpen && state.readerAiOpen){
      renderReaderAI();
      if(!state.modalOpen) focusReaderAI();
    }
    toast(state.ai.hasKey ? '模型配置已保存' : '已保存，但还没有填 Key');
  }catch(err){
    toast('保存失败，请重试');
  }finally{
    button.disabled = false;
  }
}

async function clearAIKey(button){
  button.disabled = true;
  try{
    const res = await fetch('/api/settings/ai', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearKey: true })
    });
    if(!res.ok) throw new Error('http ' + res.status);
    state.ai = await res.json();
    if(button.isConnected){
      renderModelSettings();
      if(state.modalMode === 'model') $('#setKey').focus();
    }
    renderDetail();
    renderMultiAI(currentListPapers());
    if(state.readerOpen && state.readerAiOpen) renderReaderAI();
    toast('已清除模型 Key');
  }catch(err){
    toast('操作失败，请重试');
  }finally{
    button.disabled = false;
  }
}

async function loadAISettings(){
  try{
    const res = await fetch('/api/settings/ai', { cache: 'no-store' });
    if(res.ok) state.ai = await res.json();
  }catch(err){
    /* 离线时保留默认值，界面会提示配置 */
  }
}

function rememberConversation(){
  try{
    localStorage.setItem('colophon:conv', JSON.stringify({
      id: state.conversationId,
      ids: state.scopeIds || ''
    }));
  }catch(err){ /* 隐私模式 */ }
}

function forgetConversation(){
  try{ localStorage.removeItem('colophon:conv'); }catch(err){ /* 隐私模式 */ }
}

async function restoreConversation(){
  let saved = null;
  try{ saved = JSON.parse(localStorage.getItem('colophon:conv') || 'null'); }catch(err){ saved = null; }
  if(!saved || !saved.id) return;
  const current = currentListPapers().map(p => p.id).sort().join(',');
  if(saved.ids !== current) return;
  try{
    const res = await fetch('/api/conversations/' + encodeURIComponent(saved.id));
    if(!res.ok) return;
    const data = await res.json();
    const messages = (data.messages || []).filter(m => m.role !== 'system');
    if(!messages.length) return;
    state.conversationId = saved.id;
    state.chat = messages.map(function(m){
      if(m.role === 'assistant'){
        return {
          role: 'ai',
          text: m.content,
          cites: m.citations || [],
          n: (data.scope && data.scope.count) || 0,
          model: m.model || ''
        };
      }
      return { role: 'user', text: m.content };
    });
  }catch(err){
    /* 恢复失败就当没有历史 */
  }
}

/* ============================================================
   渲染：标签库
   ============================================================ */
/* ============================================================
   渲染：补全元数据
   ============================================================ */
function focusMetadataAction(itemId){
  if(state.detailOpen && state.paperId === itemId){
    $('#detail .dmeta-menu summary')?.focus({preventScroll:true});
  }else{
    focusWorkspaceTitle();
  }
}

function closeMetaEdit(){
  state.modalOpen = false;
  renderModal();
  if(state.metaEditFromDetail) focusMetadataAction(state.metaItemId);
}

function renderMetaModal(){
  const modal = $('#modal');
  const p = PAPERS.find(x => x.id === state.metaItemId);
  if(!p){ state.modalOpen = false; modal.classList.remove('open'); modal.innerHTML = ''; return; }
  if($('.meta-card', modal)?.dataset.itemId === p.id) return;
  modal.classList.add('open');

  const field = (id, value, placeholder, type) =>
    '<input class="textinput" id="' + id + '"' + (type ? ' type="' + type + '"' : '') +
      ' value="' + esc(value || '') + '" placeholder="' + esc(placeholder || '') + '">';
  const row = (label, id, value, placeholder, type) => '<div class="mfrow"><label for="' + id + '">' + label + '</label>' +
    field(id, value, placeholder, type) + '</div>';

  modal.innerHTML = '<div class="modal-card meta-card" data-item-id="' + esc(p.id) + '" role="dialog" aria-modal="true" aria-labelledby="metaEditTitle">' +
    '<div class="mhead">' +
      '<div><h3 id="metaEditTitle">' + (state.metaEditFromDetail ? '修改元数据' : '补全元数据') + '</h3><p>' + esc(p.title || '未命名') + '</p></div>' +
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
  const p = PAPERS.find(x => x.id === state.metaItemId);
  if(!p) return;
  if(!apiOnline){ toast('未连接本地服务，改动不会保存'); return; }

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
      const separator = state.metaEditFromDetail ? /[;；]/ : /[;,；、]/;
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

  const save = $('[data-act="save-meta"]');
  save.disabled = true;
  try{
    const res = await fetch('/api/items/' + encodeURIComponent(p.id) + '/fields', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if(res.status === 409){
      const err = await res.json().catch(function(){ return {}; });
      toast(esc(err.detail || '文献标识已经在另一条上'));
      return;
    }
    if(!res.ok) throw new Error('http ' + res.status);
    toast('元数据已保存');
    await refreshPapers();
    if(state.readerOpen) renderReaderSide();
    if(state.modalMode === 'meta' && state.metaItemId === p.id && state.modalOpen) closeMetaEdit();
  }catch(err){
    toast('保存失败，请重试');
  }finally{
    save.disabled = false;
  }
}

const refreshFieldLabel = field => ({doi:'DOI', arxiv_id:'arXiv', url:'文献链接'}[field] || fieldLabel(field));

function renderMetadataRefresh(){
  const dialog = state.metaRefresh;
  const modal = $('#modal');
  const plan = dialog.plan;
  const changes = plan?.changes || [];
  const value = v => {
    const text = Array.isArray(v) ? v.join('；') : v;
    return esc(text == null || text === '' ? '（空）' : text);
  };
  const diff = changes.length ? '<table class="meta-refresh-diff"><thead><tr>' +
    '<th scope="col">字段</th><th scope="col">当前值</th><th scope="col">抓取结果</th></tr></thead><tbody>' +
    changes.map(change => '<tr><th scope="row">' + esc(refreshFieldLabel(change.field)) + '</th><td>' +
      value(change.before) + '</td><td>' + value(change.after) + '</td></tr>').join('') + '</tbody></table>' : '';
  const status = dialog.loading ? '正在抓取元数据…' : plan && !changes.length ?
    (plan.found ? '没有可更新的字段。' : '没有抓到可用的元数据。') : '';
  const conflicts = plan?.conflicts?.length ?
    plan.conflicts.map(refreshFieldLabel).join('、') + '已被其他文献使用，将保留当前值。' : '';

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
  const dialog = state.metaRefresh;
  if(!dialog || dialog.saving) return;
  state.metaRefresh = null;
  state.modalOpen = false;
  renderModal();
  focusMetadataAction(dialog.itemId);
}

async function openMetadataRefresh(itemId){
  if(!apiOnline){ toast('未连接本地服务，无法抓取元数据'); return; }
  const paper = PAPERS.find(p => p.id === itemId);
  if(!paper) return;
  const dialog = {itemId, title:paper.title, loading:true};
  state.metaRefresh = dialog;
  state.modalOpen = true;
  state.modalMode = 'meta-refresh';
  renderModal();
  try{
    const res = await fetch('/api/items/' + encodeURIComponent(itemId) + '/metadata/refresh/preview', {method:'POST'});
    if(!res.ok) throw new Error('preview metadata');
    dialog.plan = await res.json();
  }catch(err){
    dialog.message = '重新抓取失败，请稍后重试。';
  }finally{
    dialog.loading = false;
    if(state.metaRefresh === dialog) renderModal();
  }
}

async function confirmMetadataRefresh(){
  const dialog = state.metaRefresh;
  if(!dialog?.plan?.changes.length || dialog.saving) return;
  dialog.saving = true;
  dialog.message = '';
  renderModal();
  try{
    const {candidate, token} = dialog.plan;
    const res = await fetch('/api/items/' + encodeURIComponent(dialog.itemId) + '/metadata/refresh', {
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
    const {updated} = await res.json();
    await refreshPapers();
    dialog.saving = false;
    closeMetadataRefresh();
    toast(updated ? '已更新 ' + updated + ' 项元数据' : '没有需要更新的元数据');
  }catch(err){
    dialog.message = '更新失败，请重试。';
  }finally{
    dialog.saving = false;
    if(state.metaRefresh === dialog) renderModal();
  }
}

async function fetchMeta(itemId){
  if(state.metaBusy) return;
  if(!apiOnline){ toast('未连接本地服务，无法抓取元数据'); return; }
  state.metaBusy = itemId;
  renderAll();
  if(state.readerOpen) renderReaderSide();
  try{
    const res = await fetch('/api/items/' + encodeURIComponent(itemId) + '/metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    if(!res.ok) throw new Error('http ' + res.status);
    const data = await res.json();
    const report = data.report || {};
    if(!data.ok){
      toast(esc(report.message || '没有抓到元数据'));
    }else{
      toast((report.source ? '<b>' + esc(report.source) + '</b> · ' : '') + esc(report.message || '已补全'));
    }
    await refreshPapers();
  }catch(err){
    toast('抓取失败：检查网络或模型设置后再试');
  }finally{
    state.metaBusy = null;
    renderAll();
    if(state.readerOpen) renderReaderSide();
  }
}

function batchProgressText(batch){
  return '补全中 ' + batch.done + '/' + batch.total;
}

async function fetchAllMissing(){
  if(state.batchProgress) return;
  if(!apiOnline){ toast('未连接本地服务，无法抓取元数据'); return; }
  const papers = queuePapers('review');
  if(!papers.length) return;
  const batch = {done:0, total:papers.length};
  state.batchProgress = batch;
  renderQueueHeader();
  let completed = 0;
  let attempted = 0;
  let summary;
  try{
    for(const {id} of papers){
      const res = await fetch('/api/import/queue/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({itemId:id, limit:1})
      });
      if(!res.ok) throw new Error('http ' + res.status);
      const data = await res.json();
      completed += data.completed ?? data.results.filter(result => result.complete).length;
      attempted += data.total;
      batch.done++;
      const progress = $('#batchProgress');
      if(progress) progress.textContent = batchProgressText(batch);
    }
    summary = '已补全 <b>' + completed + '</b> / ' + attempted + ' 篇' +
      (batch.total > attempted ? '，跳过 ' + (batch.total - attempted) + ' 篇' : '') +
      (attempted > completed ? '，其余仍待补全' : '');
  }catch(err){
    summary = '批量抓取中断，已处理 ' + batch.done + '/' + batch.total + ' 篇，请稍后再试';
  }finally{
    await refreshPapers();
    state.batchProgress = null;
    if(state.workspace === 'organize') renderQueueHeader();
  }
  toast(summary);
}

function renderModal(){
  const modal = $('#modal');
  clearLibraryDrag();
  if(!state.modalOpen){ modal.classList.remove('open'); modal.innerHTML = ''; return; }
  if(state.modalMode === 'delete-paper'){ renderDeletePaperDialog(); return; }
  if(state.modalMode === 'import'){ renderImportModal(); return; }
  if(state.modalMode === 'share'){ renderShareModal(); return; }
  if(state.modalMode === 'meta'){ renderMetaModal(); return; }
  if(state.modalMode === 'meta-refresh'){ renderMetadataRefresh(); return; }
  if(isSettingsMode()){ renderSettingsModal(); return; }
  if(state.modalMode === 'group-dialog'){
    renderGroupDialog();
    if(isTagMoveDialog()) ($('[data-act="dialog-cancel"]:not(:disabled)') || $('[role="alertdialog"]', modal)).focus();
    return;
  }
  if(state.modalMode === 'tag-def'){ renderTagDefDialog(); return; }
  if(state.modalMode === 'tag-rename'){ renderTagRenameDialog(); return; }
  if(state.modalMode === 'clean'){ renderCleanModal(); return; }
}

function renderTagSettings(){
  const tagCount = (state.groups || []).reduce((n, g) => n + g.tags.length, (state.unfiled || []).length);

  const tagPill = function(t, color){
    const def = (t.definition || '').trim();
    const hint = def || '还没有一句话定义';
    const id = esc(t.id);
    const moveLabel = esc('移动标签「' + t.name + '」');
    const renameLabel = esc('重命名标签「' + t.name + '」');
    const deleteLabel = esc('删除标签「' + t.name + '」');
    return '<span class="tag" style="--c:' + color + '" title="' + esc(hint) + '">' +
      ((state.groups || []).length ? '<button class="tagx tagmove" data-act="pick-tag-group" data-id="' + id +
        '" data-tag-drag draggable="true" title="' + moveLabel + '（可拖拽）" aria-label="' + moveLabel + '">' +
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
        '<circle cx="9" cy="5" r="1.5"/><circle cx="15" cy="5" r="1.5"/><circle cx="9" cy="12" r="1.5"/>' +
        '<circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="19" r="1.5"/><circle cx="15" cy="19" r="1.5"/></svg></button>' : '') +
      '<button class="taglabel defopen" data-act="tag-def" data-id="' + id + '" data-name="' + esc(t.name) + '">' + esc(t.name) + '</button>' +
      '<b>' + t.count + '</b>' +
      '<button class="tagx tagrename" data-act="tag-rename" data-id="' + id + '" title="' + renameLabel + '" aria-label="' + renameLabel + '">' +
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
        '<path d="m15 5 4 4M4 20l4-1L20 7l-4-4L4 15z"/></svg></button>' +
      '<button class="tagx" data-act="del-tag" data-id="' + id + '" data-name="' + esc(t.name) + '" data-count="' + t.count +
        '" title="' + deleteLabel + '" aria-label="' + deleteLabel + '">×</button></span>';
  };

  const groupsHTML = (state.groups || []).map(function(g){
    const vals = g.tags.slice().sort(function(a,b){ return b.count - a.count || a.name.localeCompare(b.name,'zh'); });
    return '<section class="libgroup" data-tag-drop="' + esc(g.id) + '" style="--c:' + (g.color || 'var(--c-topic)') + '">' +
      '<div class="libhead"><span>' + esc(g.name) + '</span><span>' + (vals.length ? vals.length + ' 个' : '空组') + '</span></div>' +
      '<div class="libvals">' + (vals.length
        ? vals.map(function(t){
            return tagPill(t, g.color || 'var(--c-topic)');
          }).join('')
        : '<span class="none">还没有标签。打标时选这个组，标签就落进来。</span>') +
      '</div>' +
      '<div class="libacts">' +
        '<button class="linkbtn" data-act="del-group" data-id="' + g.id + '" data-name="' + esc(g.name) + '">删除组</button>' +
      '</div>' +
    '</section>';
  }).join('');

  const unfiledHTML = '<section class="libgroup" data-tag-drop="' + Retrieval.UNFILED + '" style="--c:var(--warn)">' +
    '<div class="libhead"><span>未分组</span><span>' + ((state.unfiled || []).length || '无') + '</span></div>' +
    '<div class="libvals">' + ((state.unfiled || []).length
      ? state.unfiled.map(function(t){
          return tagPill(t, 'var(--warn)');
        }).join('')
      : '<span class="none">没有落在未分组的标签。</span>') +
    '</div>' +
  '</section>';

  const groupCount = (state.groups || []).length;

  $('#settings-tags').innerHTML = '<h4>标签库</h4><p class="settings-sub">标签 ' + tagCount + ' · ' + groupCount + ' 个组</p>' +
    '<section>' +
      '<div class="slabel">分组 <button class="linkbtn" data-act="new-group" style="margin-left:auto">＋ 新建组</button></div>' +
      groupsHTML + unfiledHTML +
    '</section>' +
    '<section>' +
       '<div class="slabel">数据清洗 <span class="hint">作者 / 单位的脏写法</span>' +
         '<button class="linkbtn" data-act="open-clean" style="margin-left:auto">检查</button></div>' +
       '<p class="hintline" style="margin:0">PDF 抽字会把上标、重音、邮箱和正文片段粘进作者名；单位常有 HTML 实体和截断。检查后逐条确认，不会自动写库。</p>' +
    '</section>';
}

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

function cleanPdfSources(){
  const sources = {authors:new Map(), orgs:new Map()};
  for(const paper of PAPERS){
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
  const modal = $('#modal');
  const s = state.clean || { loading: true };
  const scrollTop = $('.clean-list', modal)?.scrollTop || 0;
  modal.classList.add('open');

  if(s.loading){
    modal.innerHTML = '<div class="modal-card clean-card"><div class="mhead"><div>' +
      '<h3>检查作者 / 单位</h3><p>正在扫一遍词表…</p></div>' +
      '<button class="btn icon" data-act="close-clean" aria-label="关闭">✕</button></div></div>';
    return;
  }
  if(s.error){
    modal.innerHTML = '<div class="modal-card clean-card"><div class="mhead"><div>' +
      '<h3>检查作者 / 单位</h3><p style="color:var(--warn)">' + esc(s.error) + '</p></div>' +
      '<button class="btn icon" data-act="close-clean" title="关闭">✕</button></div>' +
      '<div class="metafoot"><button class="btn" data-act="open-clean">重试</button></div></div>';
    return;
  }

  const batch = cleanBatch(s.data);
  const batchCount = batch.authors.length + batch.orgs.length;
  s.pdfSources = cleanPdfSources();
  const disabled = s.busy ? ' disabled' : '';
  const row = function(kind, it){
    const op = cleanOperation(it);
    const hasPdf = s.pdfSources[kind].has(it.name);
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

  modal.innerHTML = '<div class="modal-card clean-card" role="dialog" aria-modal="true" aria-labelledby="cleanTitle">' +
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
  state.modalMode = 'clean';
  state.modalOpen = true;
  const scan = state.clean = {loading:true};
  renderModal();
  try{
    const res = await fetch('/api/clean/scan', {cache:'no-store'});
    if(!res.ok) throw new Error('http ' + res.status);
    scan.data = await res.json();
  }catch(err){
    scan.error = '读取失败，请重试';
  }
  scan.loading = false;
  if(state.clean === scan && state.modalMode === 'clean'){
    renderModal();
    $('[data-act="close-clean"]')?.focus({preventScroll:true});
  }
}

function closeClean(){
  if(state.clean?.busy) return;
  state.modalMode = 'tags';
  state.clean = null;
  renderModal();
  $('[data-act="open-clean"]')?.focus({preventScroll:true});
}

function openCleanPdf(opener){
  const s = state.clean;
  if(!s?.data || s.busy) return;
  const {kind, id} = opener.closest('.crow').dataset;
  const item = s.data[kind].find(it => it.id === id);
  const papers = s.pdfSources[kind].get(item?.name) || [];
  if(!papers.length) return;

  const preview = function(paper){
    if(state.clean === s) showCleanPdfPreview(paper, opener);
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
  $('#modal').append(dialog);
  dialog.addEventListener('close', function(){
    dialog.remove();
    const paper = papers.find(p => p.id === dialog.returnValue);
    if(paper) preview(paper);
  }, {once:true});
  dialog.showModal();
}

function showCleanPdfPreview(paper, opener){
  if($('#cleanPdfPreview')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'cleanPdfPreview';
  dialog.className = 'modal-card clean-dialog clean-pdf-preview';
  dialog.setAttribute('aria-labelledby', 'cleanPdfPreviewTitle');
  dialog.innerHTML = '<div class="mhead"><h3 id="cleanPdfPreviewTitle">' +
    esc(paper.title || paper.fileName || 'PDF 预览') + '</h3>' +
    '<form method="dialog"><button class="btn" autofocus>关闭</button></form></div>' +
    '<div class="clean-pdf-pages" tabindex="0" role="region" aria-label="PDF 页面">' +
      '<p class="clean-pdf-status" role="status">正在载入 PDF…</p></div>';
  document.body.append(dialog);
  const pages = $('.clean-pdf-pages', dialog);
  const status = $('.clean-pdf-status', pages);
  const visible = new Map();
  let observer, loading;

  function releasePage(slot){
    const job = visible.get(slot);
    if(!job) return;
    visible.delete(slot);
    job.task?.cancel();
    slot.replaceChildren();
  }

  dialog.addEventListener('close', function(){
    observer?.disconnect();
    for(const slot of visible.keys()) releasePage(slot);
    if(loading) loading.destroy().catch(() => {});
    dialog.remove();
    const target = opener.isConnected ? opener : $('[data-act="close-clean"]');
    target?.focus({preventScroll:true});
  }, {once:true});

  async function renderPreviewPage(doc, slot){
    const job = {};
    visible.set(slot, job);
    try{
      const page = await doc.getPage(Number(slot.dataset.page));
      if(!dialog.open || visible.get(slot) !== job) return;
      const base = page.getViewport({scale:1});
      const scale = Math.min(slot.clientWidth / base.width * Math.min(devicePixelRatio || 1, 2),
        4096 / Math.max(base.width, base.height));
      const viewport = page.getViewport({scale});
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute('aria-label', '第 ' + slot.dataset.page + ' 页');
      slot.style.aspectRatio = base.width + ' / ' + base.height;
      job.task = page.render({canvasContext:canvas.getContext('2d'), viewport});
      await job.task.promise;
      if(dialog.open && visible.get(slot) === job) slot.replaceChildren(canvas);
    }catch(err){
      if(dialog.open && visible.get(slot) === job) slot.textContent = '无法显示第 ' + slot.dataset.page + ' 页';
    }
  }

  async function loadPreview(){
    try{
      loading = window.pdfjsLib.getDocument({url:'/api/items/' + encodeURIComponent(paper.id) + '/file'});
      const doc = await loading.promise;
      const first = (await doc.getPage(1)).getViewport({scale:1});
      if(!dialog.open) return;
      const fragment = document.createDocumentFragment();
      for(let n = 1; n <= doc.numPages; n++){
        const slot = document.createElement('div');
        slot.className = 'clean-pdf-page';
        slot.dataset.page = n;
        slot.style.aspectRatio = first.width + ' / ' + first.height;
        fragment.append(slot);
      }
      pages.replaceChildren(fragment);
      observer = new IntersectionObserver(entries => {
        if(!dialog.open) return;
        for(const {target, isIntersecting} of entries){
          if(isIntersecting && !visible.has(target)) renderPreviewPage(doc, target);
          else if(!isIntersecting) releasePage(target);
        }
      }, {root:pages, rootMargin:'400px 0px'});
      for(const slot of pages.children) observer.observe(slot);
    }catch(err){
      if(dialog.open){
        status.textContent = '无法打开 PDF。文件可能已损坏或被移走。';
        pages.replaceChildren(status);
      }
    }
  }
  dialog.showModal();
  loadPreview();
}

function confirmCleanBatch(){
  const s = state.clean;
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
  $('#modal').append(dialog);
  dialog.addEventListener('close', function(){
    dialog.remove();
    if(dialog.returnValue === 'apply' && state.clean === s) applyClean(batch);
  }, {once:true});
  dialog.showModal();
}

async function applyClean(ops){
  const s = state.clean;
  if(!s?.data || s.busy) return;
  s.busy = true;
  renderModal();
  try{
    const res = await fetch('/api/clean/apply', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify(ops)
    });
    if(!res.ok) throw new Error('apply');
    const r = await res.json();
    for(const kind of ['authors', 'orgs']){
      const appliedIds = new Set(ops[kind].map(op => op.id));
      s.data[kind] = s.data[kind].filter(it => !appliedIds.has(it.id));
    }
    await refreshPapers();
    toast('已改 ' + (r.authorsRenamed + r.orgsRenamed) + ' 条、删 ' +
      (r.authorsDropped + r.orgsDropped) + ' 条，涉及 ' + r.itemsTouched + ' 篇');
  }catch(err){
    toast('应用失败，请重试');
  }finally{
    s.busy = false;
    if(state.clean === s) renderModal();
  }
}

/* ============================================================
   交互
   ============================================================ */
function toggleTerm(groupId, term){
  const filter = getGroupFilter(groupId,'any');
  const kind = groupKind(groupId);
  const key = Retrieval.termKey(kind,term);
  const i = filter.terms.findIndex(t => Retrieval.termKey(kind,t) === key);
  if(i >= 0) filter.terms.splice(i,1); else filter.terms.push(term);
  state.eval = null;
  state.pendingScroll = 'top';
  renderAll();
}

function toggleYear(year){
  if(Number.isInteger(year)) toggleTerm(Retrieval.YEAR_GROUP,year);
}

function renderFilterChange(focusId){
  state.eval = null;
  state.pendingScroll = 'top';
  renderAll();
  if(focusId) document.getElementById(focusId)?.focus({preventScroll:true});
}

function parseFilterYear(value){
  const text = value.trim();
  return /^[0-9]{1,4}$/.test(text) ? Number(text) : null;
}

function updateYearRange(){
  const draft = activeFacets().yearDraft;
  const from = parseFilterYear(draft.yearFrom), to = parseFilterYear(draft.yearTo);
  const filter = getGroupFilter(Retrieval.YEAR_GROUP);
  const current = filter.terms.find(t => t.range);
  const valid = from !== null && to !== null && from <= to;
  if(valid ? current && current.range[0] === from && current.range[1] === to : !current) return;

  filter.terms = filter.terms.filter(Number.isInteger);
  if(valid) filter.terms.unshift({range:[from,to]});
  renderFilterChange();
}

function confirmSingleYear(){
  const draft = activeFacets().yearDraft;
  const year = parseFilterYear(draft.yearSingle);
  if(year === null){ toast('请输入 0 到 9999 之间的整数年份'); $('#yearSingle').focus(); return; }
  const filter = getGroupFilter(Retrieval.YEAR_GROUP);
  if(!filter.terms.includes(year)) filter.terms.push(year);
  draft.yearSingle = '';
  renderFilterChange('yearSingle');
}

function removeSingleYear(year){
  const filter = getGroupFilter(Retrieval.YEAR_GROUP);
  filter.terms = filter.terms.filter(t => t !== year);
  renderFilterChange(activeFacets().yearDraft.adding ? 'yearSingle' : 'yearSingleAdd');
}

function addMetadataSelection(input){
  const groupId = input.dataset.metadataSearch;
  const value = input.value.trim();
  if(!value) return;
  const key = Retrieval.termKey(Retrieval.META,value);
  const option = groupEval(groupId).options.find(o => o.key === key && !o.selected);
  if(!option) return;
  activeFacets().metadataDraft[groupId] = '';
  getGroupFilter(groupId).terms.push(option.term);
  renderFilterChange();
}

function clearAll(){
  if(state.workspace === 'organize'){
    state.queueFacets[state.queue] = initialFacets();
    state.organizeQ = '';
  }else{
    state.searchFacets = initialFacets();
    tagQuery.clear();
    state.q = '';
  }
  $('#search').value = '';
  state.eval = null;
  state.pendingScroll = 'top';
  renderAll();
}

function selectPaper(id){
  state.paperId = id;
  state.tab = 'info';
  state.detailOpen = true;
  state.detailReturnTo = '[data-act="select"][data-id="' + CSS.escape(id) + '"]';
  state.pendingScroll = 'top';
  updateDetailSelection();
  renderDetail();
  $('#detail .detail-close')?.focus({preventScroll:true});
}

function updateDetailSelection(){
  for(const button of $$('#papers [data-act="select"]')){
    const current = state.detailOpen && state.tab === 'info' && button.dataset.id === state.paperId;
    button.setAttribute('aria-expanded',String(current));
    button.closest('.paper').classList.toggle('on',current);
  }
}

function closeDetail(){
  const returnTo = state.detailReturnTo && $(state.detailReturnTo);
  state.detailOpen = false;
  state.paperId = null;
  state.tab = 'info';
  state.detailReturnTo = null;
  state.pendingScroll = null;
  updateDetailSelection();
  renderDetail();
  if(returnTo && !returnTo.disabled) returnTo.focus({preventScroll:true});
  else focusWorkspaceTitle();
}

const sidebarOverlay = window.matchMedia('(max-width:960px)');

function syncDetailListLayout(remeasure = false){
  const list = $('#papers');
  const column = list.closest('.listcol');
  const wasCompact = column.classList.contains('detail-list-compact');
  const compact = state.detailOpen && !sidebarOverlay.matches;
  if(compact === wasCompact && (!compact || !remeasure)) return;

  const scroll = list.scrollTop;
  const rows = $$('.paper',list);
  column.classList.remove('detail-list-compact');
  for(const row of rows){
    row.style.removeProperty('--paper-height');
    row.style.removeProperty('--paper-title-lines');
  }
  if(compact){
    // Keep the full-width row heights and title line counts when the detail panel takes space.
    const sizes = rows.map(row => {
      const title = $('.ptitle button span',row);
      const lineHeight = parseFloat(getComputedStyle(title).lineHeight);
      return [row.getBoundingClientRect().height, Math.max(1, Math.round(title.getBoundingClientRect().height / lineHeight))];
    });
    rows.forEach((row,index) => {
      const [height, lines] = sizes[index];
      row.style.setProperty('--paper-height',height + 'px');
      row.style.setProperty('--paper-title-lines',lines);
    });
    column.classList.add('detail-list-compact');
  }
  list.scrollTop = scroll;
}

let detailLayoutFrame = 0;
function scheduleDetailListLayout(){
  if(!state.detailOpen || detailLayoutFrame) return;
  detailLayoutFrame = requestAnimationFrame(() => {
    detailLayoutFrame = 0;
    syncDetailListLayout(true);
  });
}
$('#papers').addEventListener('toggle', event => {
  if(event.target.matches('.paper-meta-more')) scheduleDetailListLayout();
},true);
window.addEventListener('resize',scheduleDetailListLayout);

function filterToggle(){
  return $(state.workspace === 'organize' ? '#organizeFilterToggle' : '#filterToggle');
}

function setFiltersOpen(open, restoreFocus = true){
  state.filtersOpen = open;
  $('#app').classList.toggle('show-filters',open);
  $('.filter-backdrop').hidden = !open;
  filterToggle()?.setAttribute('aria-expanded',String(open));
  syncWorkspaceFocus();
  if(open) $('.rail-close').focus({preventScroll:true});
  else if(restoreFocus) filterToggle()?.focus({preventScroll:true});
}
function syncWorkspaceFocus(){
  $('.desk').inert = sidebarOverlay.matches && (state.detailOpen || state.filtersOpen);
  $('#detail').inert = sidebarOverlay.matches && state.filtersOpen;
}
sidebarOverlay.addEventListener('change', event => {
  if(state.filtersOpen && !event.matches) setFiltersOpen(false,false);
  syncWorkspaceFocus();
  scheduleDetailListLayout();
});

/* ---------- 写入：先本地生效，再落库 ---------- */

let libraryWrites = null;

function setWriteQueue(queue){
  libraryWrites = queue;
}

function savePendingPatch(itemId){
  return libraryWrites?.save(itemId);
}

function scheduleSave(itemId, patch){
  if(!apiOnline) return;
  libraryWrites?.schedule(itemId, patch);
}

async function flushPendingWrites(){
  return libraryWrites?.flush();
}

function isPaperDeleted(itemId){
  return deletedPaperIds.has(itemId);
}

function showSaveFailure(){
  toast('保存失败，改动只在本页');
}

/* ---------- 组 ---------- */
const deletedTagIds = new Set();

async function refreshGroups(){
  if(!apiOnline) return;
  try{
    const data = await fetchTags();
    state.groups = (data.groups || []).map(g => {
      const tags = g.tags.filter(t => !deletedTagIds.has(t.id));
      return {...g, tags, count:tags.length};
    });
    state.unfiled = (data.unfiled || []).filter(t => !deletedTagIds.has(t.id));
    const validTags = new Set(state.groups.flatMap(g => (g.tags || []).map(t => t.id)).concat(state.unfiled.map(t => t.id)));
    tagQuery.retain(validTags);
    const valid = new Set([Retrieval.STAR_GROUP,Retrieval.UNFILED].concat(METADATA_FACETS.map(f => '@' + f.key),state.groups.map(g => g.id)));
    const filters = state.searchFacets.groupFilters;
    Object.keys(filters).forEach(id => { if(!valid.has(id)) delete filters[id]; });
    state.eval = null;
    readerTagPicker.syncGroups();
    return true;
  }catch(err){ /* 组读不到不影响主流程 */ }
}

async function fetchTags(){
  const res = await fetch('/api/tags', {cache:'no-store'});
  if(!res.ok) throw new Error('tags');
  return res.json();
}

async function createGroupId(name, color){
  try{
    const group = await tagLibrary.createGroup(name, color);
    readerTagPicker.rememberGroup(group.id);
    return group.id;
  }catch(err){
    toast(esc(err instanceof TypeError ? '分组创建失败，请重试' : err.message));
    return null;
  }
}

async function moveTagGroup(dialog){
  if(dialog.busy || dialog.stale) return;
  if(!apiOnline){ toast('未连接本地服务'); return; }
  dialog.busy = true;
  dialog.message = '';
  renderModal();
  try{
    const res = await fetch('/api/groups/assign', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({
        tag_id:dialog.tagId,
        group_id:dialog.targetId === Retrieval.UNFILED ? null : dialog.targetId,
        expected_group_id:dialog.sourceId === Retrieval.UNFILED ? null : dialog.sourceId
      })
    });
    if(res.status === 409 || res.status === 404 || res.status === 400){
      dialog.stale = true;
      dialog.message = '标签或分组已变化，请取消后重新选择。';
      await refreshGroups();
      renderAll();
      return;
    }
    if(!res.ok) throw new Error('assign');

    // 服务已保存：即使随后读库失败，也显示这次已确认的归属。
    const hit = findTagById(dialog.tagId);
    const target = findGroupDef(dialog.targetId);
    if(hit && target && (hit.group?.id ?? Retrieval.UNFILED) !== target.id){
      const sourceTags = hit.group?.tags ?? state.unfiled;
      sourceTags.splice(sourceTags.indexOf(hit.tag), 1);
      if(hit.group) hit.group.count = sourceTags.length;
      target.tags.push(hit.tag);
      if(dialog.targetId !== Retrieval.UNFILED) target.count = target.tags.length;
    }
    await refreshGroups();
    renderAll();
    if(state.readerOpen) renderReaderSide();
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

function openDeletePaperDialog(paper){
  state.dialog = {kind:'delete-paper', itemId:paper.id, title:paper.title, hasFile:paper.hasFile};
  state.modalMode = 'delete-paper';
  state.modalOpen = true;
  renderModal();
  $('#app').inert = true;
}

function renderDeletePaperDialog(){
  const dialog = state.dialog;
  const modal = $('#modal');
  const focusedId = modal.contains(document.activeElement) ? document.activeElement.id : '';
  const disabled = dialog.busy ? ' disabled' : '';
  const impact = dialog.hasFile
    ? '将删除这条文献及书库中的 PDF 副本。此操作无法撤销，导入前的原文件不受影响。'
    : '将删除这条文献。此操作无法撤销。';
  modal.classList.add('open');
  modal.innerHTML = '<div class="modal-card delete-paper-card" role="alertdialog" tabindex="-1" aria-modal="true" aria-labelledby="deletePaperTitle" aria-describedby="deletePaperImpact">' +
    '<div class="mhead"><div><h3 id="deletePaperTitle">删除文献「' + esc(dialog.title || '未命名') + '」？</h3>' +
    '<p id="deletePaperImpact">' + impact + '</p></div></div>' +
    (dialog.message ? '<p class="delete-paper-error" role="alert">' + esc(dialog.message) + '</p>' : '') +
    '<div class="metafoot"><button class="btn" id="deletePaperCancel" data-act="dialog-cancel"' + disabled + '>取消</button>' +
      '<button class="btn primary delete-paper-confirm" id="deletePaperConfirm" data-act="dialog-confirm"' + disabled + '>' +
        (dialog.busy ? '删除中…' : '删除文献') + '</button></div></div>';
  const previous = focusedId && document.getElementById(focusedId);
  const focusTarget = dialog.busy ? $('.delete-paper-card', modal) :
    (previous && !previous.disabled ? previous : $('#deletePaperCancel'));
  focusTarget.focus({preventScroll:true});
}

const deletedPaperIds = new Set();

async function deletePaper(dialog){
  if(dialog.busy) return;
  dialog.busy = true;
  dialog.message = '';
  renderModal();
  const id = dialog.itemId;
  let data;
  try{
    const res = await fetch('/api/items/' + encodeURIComponent(id), {
      method:'DELETE', headers:{'X-Colophon-Delete':'permanent'}
    });
    data = await res.json();
    if(!(res.ok && data?.ok === true) && !(res.status === 404 && data?.detail === 'item not found')){
      if(res.status === 403) dialog.message = '请重启 Colophon 后重新确认删除。';
      else dialog.message = res.status === 409 && typeof data?.detail === 'string' ? data.detail : '删除失败，请重试。';
    }
  }catch(err){
    dialog.message = '删除失败，请重试。';
  }
  dialog.busy = false;
  if(dialog.message){
    renderModal();
    return;
  }

  deletedPaperIds.add(id);
  libraryWrites?.discardPending(id);
  if(state.readerItemId === id) closeReader();
  try{ localStorage.removeItem('colophon:pos:' + id); }catch(err){ /* 隐私模式 */ }
  PAPERS = PAPERS.filter(p => p.id !== id);
  closeDialog();
  renderAll();
  focusWorkspaceTitle();
  if(data.filesDeleted) toast('已删除文献及 PDF 副本');
  else toast(data.ok ? '已删除文献' : '这篇文献已不存在');
}

function closeDialog(){
  const dialog = state.dialog;
  if(dialog?.busy) return;
  if(dialog?.kind === 'delete-paper'){
    state.dialog = null;
    state.modalMode = null;
    state.modalOpen = false;
    renderModal();
    $('#app').inert = false;
    const selector = '.delete-paper-trigger[data-id="' + CSS.escape(dialog.itemId) + '"]';
    const trigger = [$('#detail ' + selector), $('#papers ' + selector)]
      .find(button => button && !button.disabled && button.getClientRects().length &&
        getComputedStyle(button).visibility !== 'hidden');
    if(trigger) trigger.focus({preventScroll:true});
    else focusWorkspaceTitle();
    return;
  }
  const focusActions = {'pick-tag-group':'pick-tag-group', 'move-tag':'pick-tag-group', 'delete-tag':'del-tag', 'rename-tag':'tag-rename'};
  const focusAction = focusActions[dialog?.kind];
  state.dialog = null;
  if(state.modalMode === 'group-dialog' || state.modalMode === 'tag-def' || state.modalMode === 'tag-rename'){
    state.modalMode = 'tags';
  }
  renderModal();
  if(dialog?.libraryScroll !== undefined){
    const content = $('.settings-content');
    if(content) content.scrollTop = dialog.libraryScroll;
  }
  if(focusAction){
    const button = $('[data-act="' + focusAction + '"][data-id="' + CSS.escape(dialog.focusTagId || dialog.tagId) + '"]');
    (button || $('.settings-nav [aria-current="true"]'))?.focus({preventScroll:dialog?.libraryScroll !== undefined});
  }
}

async function submitTagRename(dialog){
  if(dialog.busy || dialog.stale) return;
  const name = dialog.draft.trim();
  if(!name || !apiOnline){
    dialog.message = name ? '未连接本地服务。' : '标签名不能为空。';
    renderModal();
    return;
  }
  const plan = dialog.plan;
  const url = '/api/tags/' + encodeURIComponent(dialog.tagId) + '/rename';
  dialog.busy = true;
  dialog.message = '';
  renderModal();
  try{
    const res = await fetch(url + (plan ? '' : '/preview'), {
      method:plan ? 'PATCH' : 'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name, token:plan?.token})
    });
    const data = await res.json();
    if(res.status === 404 && data.detail === 'tag not found'){
      dialog.stale = true;
      dialog.message = '这个标签已不存在。';
      await refreshPapers();
      return;
    }
    if(!res.ok && res.status !== 409) throw new Error('rename tag');
    const result = res.status === 409 ? data.detail : data;
    dialog.name = result.source.name;
    if(result.action === 'unchanged'){
      dialog.plan = null;
      dialog.message = '新旧标签名相同。';
    }else if(res.status === 409){
      dialog.plan = result;
      dialog.message = '标签或关联信息已变化，请核对后重新确认。';
    }else if(!plan){
      dialog.plan = result;
    }else{
      if(result.target){
        const targetId = result.target.id;
        const replace = ids => [...new Set(ids.map(id => id === dialog.tagId ? targetId : id))];
        const query = tagQuery.get();
        query.exclude = replace(query.exclude);
        query.include = replace(query.include).filter(id => !query.exclude.includes(id));
        dialog.focusTagId = targetId;
      }
      await refreshPapers();
      if(state.readerOpen) renderReaderSide();
      dialog.busy = false;
      closeDialog();
      toast((result.target ? '已合并到标签「' : '已重命名为「') + esc(result.name) + '」');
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
  if(!apiOnline){ toast('未连接本地服务'); return; }
  dialog.busy = true;
  dialog.message = '';
  renderModal();
  try{
    const res = await fetch('/api/tags/' + encodeURIComponent(dialog.tagId) + '?expected_count=' + dialog.count, {method:'DELETE'});
    const data = await res.json().catch(() => null);
    if(res.status === 409 && Number.isInteger(data?.detail?.affectedItems)){
      dialog.count = data.detail.affectedItems;
      dialog.message = '关联文献数量已变化，请重新确认。';
      return;
    }
    if(res.status === 404 && data?.detail === 'Not Found'){
      dialog.message = '当前服务缺少删除标签接口，请重启 Colophon 后重试。';
      return;
    }
    const deleted = res.ok && data?.ok === true;
    if(!deleted && !(res.status === 404 && data?.detail === 'tag not found')) throw new Error('delete tag');

    const id = dialog.tagId;
    deletedTagIds.add(id);
    for(const group of state.groups){
      group.tags = group.tags.filter(t => t.id !== id);
      group.count = group.tags.length;
    }
    state.unfiled = state.unfiled.filter(t => t.id !== id);
    tagQuery.remove(id);
    removeDeletedTagsFromPapers(PAPERS);
    renderAll();
    await refreshPapers();
    dialog.busy = false;
    closeDialog();
    toast(deleted ? '已删除标签 <b>' + esc(dialog.name) + '</b>' : '这个标签已不存在');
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

async function deleteGroup(id, name){
  if(!apiOnline){ toast('未连接本地服务'); return; }
  try{
    const res = await fetch('/api/groups/' + encodeURIComponent(id), {method:'DELETE'});
    if(!res.ok) throw new Error('delete');
    const data = await res.json();
    await refreshGroups();
    await refreshPapers();
    renderModal();
    toast('已删除组 <b>' + esc(name) + '</b>' + (data.movedToUnfiled ? '，' + data.movedToUnfiled + ' 个标签退回未分组' : ''));
  }catch(err){
    toast('删除失败，请重试');
  }
}

async function setTagDefinition(tagId, definition){
  if(!apiOnline){ toast('未连接本地服务'); return; }
  try{
    const res = await fetch('/api/tags/' + encodeURIComponent(tagId) + '/definition', {
      method:'PATCH',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({definition: definition})
    });
    if(!res.ok) throw new Error('definition');
    await refreshGroups();
    renderModal();
    toast('已保存定义');
  }catch(err){
    toast('保存失败，请重试');
  }
}

function syncScope(ps){
  const ids = ps.map(p => p.id).sort().join(',');
  if(state.scopeIds !== undefined && state.scopeIds !== ids){
    state.scopeRevision++;
    if(state.chat.length || state.busy){
      state.chat = [];
      state.conversationId = null;
      forgetConversation();
      toast('范围变了，已开始新对话');
    }
  }
  state.scopeIds = ids;
}

function renderAll(){
  state.eval = null;
  state.queueEval = null;
  const organizing = state.workspace === 'organize';
  const ps = organizing ? queueEvaluation().matched : getFiltered();
  const restoreDetailFocus = state.detailOpen && state.tab === 'info' &&
    !ps.some(p => p.id === state.paperId) && $('#detail').contains(document.activeElement);
  if(state.paperId !== null && !ps.some(p => p.id === state.paperId)){
    state.paperId = null;
    if(state.tab === 'info'){
      state.detailOpen = false;
      state.detailReturnTo = null;
    }
  }
  syncScope(ps);
  if(organizing){
    renderQueueHeader();
  }else{
    renderSearchHeader(ps);
  }
  renderGroups();
  renderList(ps);
  renderMultiAI(ps);
  renderDetail();
  if(restoreDetailFocus) focusWorkspaceTitle();
  if(state.modalOpen) renderModal();
}

function aiLauncherButton(action, panelId, open, scope){
  return '<button class="multi-ai-trigger" data-act="' + action + '" aria-expanded="' + open + '" aria-controls="' + panelId + '">' +
    '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true">' +
      '<path d="M10 2.3 11.9 8l5.8 2-5.8 2L10 17.7 8 12l-5.8-2L8 8l2-5.7Z" fill="currentColor"/>' +
    '</svg><span>问AI</span><span class="multi-ai-count">· ' + scope + '</span></button>';
}

function aiPanelHeading(title, scope, closeAction, closeLabel){
  return '<div class="multi-ai-head"><div><strong>' + title + '</strong><small>' + esc(scope) + '</small></div>' +
    '<button class="btn icon" data-act="' + closeAction + '" aria-label="' + closeLabel + '" title="关闭问答">×</button></div>';
}

function syncAiPanel(launcher, panel, open){
  panel.classList.toggle('open', open);
  panel.setAttribute('aria-hidden', String(!open));
  panel.inert = !open;
  launcher.inert = open;
}

function renderMultiAI(ps){
  const launcher = $('#multiAiLauncher');
  const panel = $('#multiAiPanel');
  if(!launcher || !panel) return;
  const enabled = ps.length > 0;
  const open = state.multiAiOpen && enabled;
  launcher.innerHTML = enabled ? aiLauncherButton('multi-ai-open', panel.id, open, ps.length + ' 篇') : '';
  syncAiPanel(launcher, panel, open);
  $('#papers').inert = state.multiAiOpen && enabled;
  $('#searchHeader').inert = state.multiAiOpen && enabled;
  $('#organizeHeader').inert = state.multiAiOpen && enabled;
  if(!enabled){
    panel.innerHTML = '';
    state.multiAiOpen = false;
    return;
  }

  const previousMessages = $('#msgs', panel);
  const previousScroll = previousMessages ? previousMessages.scrollTop : 0;
  const previousFocused = document.activeElement && document.activeElement.id === 'chatInput';
  panel.innerHTML = aiPanelHeading('多文献问答', '当前列表 · ' + ps.length + ' 篇文献', 'multi-ai-close', '关闭多文献问答') + renderAI();
  const messages = $('#msgs', panel);
  if(messages){
    messages.scrollTop = state.multiAiPendingScroll ? messages.scrollHeight : previousScroll;
  }
  if(previousFocused) $('#chatInput', panel)?.focus({preventScroll:true});
  state.multiAiPendingScroll = false;
}

function openMultiAI(){
  if(state.detailOpen) closeDetail();
  const papers = currentListPapers();
  if(!papers.length) return;
  state.multiAiOpen = true;
  renderMultiAI(papers);
  const input = $('#chatInput');
  (input && !input.disabled ? input : $('#multiAiPanel [data-act="open-settings"]'))?.focus({preventScroll:true});
}

function closeMultiAI(){
  state.multiAiOpen = false;
  renderMultiAI(currentListPapers());
  $('#multiAiLauncher .multi-ai-trigger')?.focus({preventScroll:true});
}

function currentListPapers(){
  return state.workspace === 'organize' ? queueEvaluation().matched : getFiltered();
}

function focusWorkspaceTitle(){
  $(state.workspace === 'organize' ? '#organizeTitle' : '#resultsTitle')?.focus({preventScroll:true});
}

function resetWorkspaceDetail(){
  state.detailOpen = false;
  state.paperId = null;
  state.tab = 'info';
  state.detailReturnTo = null;
  state.pendingScroll = null;
}

function applyWorkspaceFromLocation(focus = true){
  const organizing = location.hash === ORGANIZE_HASH;
  const workspace = organizing ? 'organize' : 'search';
  if(state.workspace === workspace) return;

  const list = $('#papers');
  const sidebar = $('#sidebar');
  const search = $('#search');
  if(organizing){
    state.searchListScroll = list.scrollTop;
    state.searchSidebarScroll = sidebar.scrollTop;
    state.searchExpandedPapers = new Set($$('.paper-meta-more[open]',list).map(el => el.closest('.paper').dataset.id));
    const savedQueue = history.state?.organizeQueue;
    state.queue = savedQueue === 'review' || savedQueue === 'untagged' ? savedQueue : defaultQueue();
  }
  closeReader();
  resetWorkspaceDetail();
  state.multiAiOpen = false;
  setFiltersOpen(false,false);
  state.workspace = workspace;
  $('#app').classList.toggle('organizing',organizing);
  search.value = organizing ? state.organizeQ : state.q;
  search.placeholder = organizing ? '搜索当前队列' : '搜索文献';
  search.setAttribute('aria-label', search.placeholder);
  $('#searchHeader').hidden = organizing;
  $('#organizeHeader').hidden = !organizing;
  $('.organize-btn').textContent = organizing ? '返回检索' : '文献整理';
  if(organizing){
    list.setAttribute('role','tabpanel');
    list.setAttribute('tabindex','0');
  }else{
    list.removeAttribute('role');
    list.removeAttribute('tabindex');
    list.setAttribute('aria-labelledby','resultsTitle');
  }
  list.replaceChildren();
  renderAll();
  sidebar.scrollTop = organizing ? 0 : state.searchSidebarScroll;
  if(!organizing){
    $$('.paper-meta-more',list).forEach(el => { el.open = state.searchExpandedPapers.has(el.closest('.paper').dataset.id); });
    list.scrollTop = state.searchListScroll;
  }
  if(focus && !state.modalOpen) focusWorkspaceTitle();
}

function switchQueue(queue){
  if(state.workspace !== 'organize') return;
  if(state.queue !== queue){
    state.queue = queue;
    history.replaceState({...history.state, organizeQueue:queue},'');
    resetWorkspaceDetail();
    $('#papers').scrollTop = 0;
    renderAll();
  }
  $('#queue-' + queue)?.focus({preventScroll:true});
}

window.addEventListener('popstate', () => applyWorkspaceFromLocation());

/* 事件委托 */
document.addEventListener('click', function(e){
  const metadataMenu = $('#detail .dmeta-menu[open]');
  if(metadataMenu && !metadataMenu.contains(e.target)) metadataMenu.open = false;
  if(e.target.id === 'modal'){
    if(state.modalMode === 'import') closeImportBrowser();
    else if(state.modalMode === 'share') closeShare();
    else if(state.modalMode === 'clean') closeClean();
    else if(state.modalMode === 'meta-refresh') closeMetadataRefresh();
    else if(state.modalMode === 'meta') closeMetaEdit();
    else if(state.modalMode === 'delete-paper' || state.modalMode === 'tag-rename' || state.dialog?.kind === 'delete-tag' || isTagMoveDialog()) closeDialog();
    else if(isSettingsMode()) closeSettings();
    else { state.modalOpen = false; renderModal(); }
    return;
  }

  const el = e.target.closest('[data-act]');
  if(!el){
    const paper = e.target.closest('#papers .paper');
    if(paper && !e.target.closest('button, a, input, select, textarea, label, summary')){
      selectPaper(paper.dataset.id);
    }
    return;
  }
  const act = el.dataset.act;

  if(act === 'toggle-workspace'){
    if(state.workspace === 'search'){
      history.pushState({organizeFromSearch:true, organizeQueue:defaultQueue()},'',ORGANIZE_HASH);
      applyWorkspaceFromLocation();
    }else if(history.state?.organizeFromSearch) history.back();
    else{
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(null,'',url);
      applyWorkspaceFromLocation();
    }
  }
  else if(act === 'switch-queue'){ switchQueue(el.dataset.queue); }
  else if(act === 'open-filters'){ setFiltersOpen(true); }
  else if(act === 'close-filters'){ setFiltersOpen(false); }
  else if(act === 'year-toggle'){
    toggleYear(Number(el.dataset.year));
  }
  else if(act === 'metadata-toggle'){
    toggleTerm(el.dataset.group,el.dataset.value);
  }
  else if(act === 'apply-rescue'){
    const groupId = el.dataset.group;
    const kind = el.dataset.kind === 'remove-tag' ? Retrieval.TAG : groupKind(groupId);
    if(el.dataset.kind === 'include-unknown'){
      getGroupFilter(groupId,'any').includeUnknown = true;
    }else{
      const filter = getGroupFilter(groupId,'any');
      const removedRange = kind === Retrieval.YEAR && filter.terms.some(t => t.range && Retrieval.termKey(kind,t) === el.dataset.key);
      filter.terms = filter.terms.filter(t => Retrieval.termKey(kind,t) !== el.dataset.key);
      if(removedRange){
        const draft = activeFacets().yearDraft;
        draft.yearFrom = '';
        draft.yearTo = '';
      }
    }
    state.eval = null;
    state.pendingScroll = 'top';
    renderAll();
  }
  else if(act === 'group-expand'){
    const id = el.dataset.group;
    if(state.expandedGroups.has(id)) state.expandedGroups.delete(id); else state.expandedGroups.add(id);
    renderGroups();
    $(`.qg-more[data-group="${CSS.escape(id)}"]`)?.focus();
  }
  else if(act === 'groups-expand'){
    state.groupsExpanded = !state.groupsExpanded;
    renderGroups();
    $('#groupsExpand')?.focus();
  }
  else if(act === 'reset-all'){ clearAll(); }
  else if(act === 'year-single-add'){
    activeFacets().yearDraft.adding = true;
    renderGroups();
    $('#yearSingle').focus();
  }
  else if(act === 'year-single-confirm'){ confirmSingleYear(); }
  else if(act === 'year-remove'){ removeSingleYear(Number(el.dataset.year)); }
  else if(act === 'close-detail'){ closeDetail(); }
  else if(act === 'select'){ selectPaper(el.dataset.id); }
  else if(act === 'multi-ai-open'){ openMultiAI(); }
  else if(act === 'multi-ai-close'){ closeMultiAI(); }
  else if(act === 'open-pdf'){ openReader(el.dataset.id, el); }
  else if(act === 'tag-paper'){
    state.readerTags = true;
    openReader(el.dataset.id, el);
  }
  else if(act === 'reader-close'){ closeReader(); }
  else if(act === 'reader-prev'){ goToPage(pdfView.current - 1, true); }
  else if(act === 'reader-next'){ goToPage(pdfView.current + 1, true); }
  else if(act === 'reader-zoom-in'){ zoomBy(1.15); }
  else if(act === 'reader-zoom-out'){ zoomBy(1 / 1.15); }
  else if(act === 'reader-fit'){ fitWidth(); }
  else if(act === 'reader-rotate'){ rotatePage(); }
  else if(act === 'reader-attach'){ $('#attachInput').click(); }
  else if(act === 'delete-paper'){
    const p = PAPERS.find(x => x.id === el.dataset.id);
    if(!p) return;
    openDeletePaperDialog(p);
  }
  else if(act === 'copy-cite'){
    const p = PAPERS.find(x => x.id === el.dataset.id);
    if(!p) return;
    const year = (p.tags.year && p.tags.year[0]) || 'n.d.';
    const authors = (p.authors && p.authors.length) ? p.authors.join(', ') : '佚名';
    const venue = p.venue ? p.venue + ', ' : '';
    const text = authors + '. ' + p.title + '. ' + venue + year + '.';
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){ toast('引用已复制'); }, function(){ toast('复制失败，可手动选择'); });
    } else { toast('当前浏览器不支持自动复制'); }
  }
  else if(act === 'open-clean'){
    openClean();
    return;
  }
  else if(act === 'close-clean'){
    closeClean();
  }
  else if(act === 'clean-open-pdf'){
    openCleanPdf(el);
    return;
  }
  else if(act === 'clean-apply-one' || act === 'clean-ignore'){
    const s = state.clean;
    if(!s?.data || s.busy) return;
    const {kind, id} = el.closest('.crow').dataset;
    const list = s.data[kind];
    const item = list.find(it => it.id === id);
    if(!item) return;
    if(act === 'clean-ignore'){
      s.data[kind] = list.filter(it => it.id !== id);
      renderModal();
    }else{
      const op = cleanOperation(item);
      if(op) applyClean({authors:[], orgs:[], [kind]:[op]});
    }
    return;
  }
  else if(act === 'clean-apply-all'){
    confirmCleanBatch();
    return;
  }
  else if(act === 'new-group'){
    openLibraryDialog('create-group', null, '');
  }
  /* ---------- 阅读器里的打标签 ---------- */
  else if(act === 'reader-tags'){ toggleReaderSide(); }
  else if(act === 'reader-ai-open'){ openReaderAI(); }
  else if(act === 'reader-ai-close'){ closeReaderAI(); }
  else if(act === 'reader-ai-quick'){
    send(el.dataset.q, {mode:'reader'});
  }
  else if(act === 'reader-ai-clear'){
    const session = readerAISession();
    if(session && !session.busy){
      session.chat = [];
      session.conversationId = null;
      renderReaderAI();
      focusReaderAI();
    }
  }
  else if(act === 'quick'){ send(el.dataset.q); }
  else if(act === 'cite'){
    if(state.multiAiOpen) closeMultiAI();
    const page = parseInt(el.dataset.page || '0', 10) || 0;
    if(state.readerAiOpen && state.readerItemId === el.dataset.id){
      closeReaderAI(false);
      if(page > 0) goToPage(page, false);
      $('#readerBody').focus({preventScroll:true});
      return;
    }
    if(page > 0) citeJump(el.dataset.id, page);
    else selectPaper(el.dataset.id);
  }
  else if(act === 'open-settings'){ openSettings(el.dataset.section, el); }
  else if(act === 'settings-section'){ selectSettingsSection(el.dataset.section); }
  else if(['workspace-open','workspace-choose','workspace-cancel','workspace-start'].includes(act)){ workspaceAction(act.slice(10)); }
  else if(act === 'software-update'){ updateSettingsApi?.handleAction(el.dataset.updateAction); }
  else if(act === 'close-settings'){ closeSettings(); }
  else if(act === 'save-settings'){ saveAISettings(el); }
  else if(act === 'clear-key'){ clearAIKey(el); }
  else if(act === 'clear-chat'){
    state.chat = [];
    state.conversationId = null;
    forgetConversation();
    state.multiAiPendingScroll = false;
    renderMultiAI(currentListPapers());
  }
  else if(act === 'edit-meta'){
    const menu = el.closest('.dmeta-menu');
    if(menu) menu.open = false;
    state.metaItemId = el.dataset.id || state.paperId;
    state.metaEditFromDetail = Boolean(menu);
    state.modalMode = 'meta';
    state.modalOpen = true;
    renderModal();
  }
  else if(act === 'fetch-meta'){ fetchMeta(el.dataset.id); }
  else if(act === 'refresh-meta'){
    el.closest('.dmeta-menu').open = false;
    openMetadataRefresh(el.dataset.id);
  }
  else if(act === 'refresh-meta-close'){ closeMetadataRefresh(); }
  else if(act === 'refresh-meta-confirm'){ confirmMetadataRefresh(); }
  else if(act === 'close-meta'){ closeMetaEdit(); }
  else if(act === 'save-meta'){ saveMetaFields(); }
  else if(act === 'fetch-all'){ fetchAllMissing(); }
  else if(act === 'del-group'){
    openLibraryDialog('delete-group', el.dataset.id, el.dataset.name || '');
  }
  else if(act === 'del-tag'){
    openLibraryDialog('delete-tag', el.dataset.id, el.dataset.name, Number(el.dataset.count));
  }
  else if(act === 'pick-tag-group'){
    chooseTagDestination(el.dataset.id);
  }
  else if(act === 'tag-def'){
    openTagDefDialog(el.dataset.id, el.dataset.name || '');
  }
  else if(act === 'tag-rename'){
    openTagRenameDialog(el.dataset.id);
  }
  else if(act === 'tag-rename-back'){
    state.dialog.plan = null;
    state.dialog.message = '';
    renderModal();
  }
  else if(act === 'dialog-pick-group'){
    const dialog = state.dialog;
    if(dialog?.kind === 'pick-tag-group') confirmTagMove(dialog.tagId, dialog.sourceId, el.dataset.id);
  }
  else if(act === 'dialog-confirm'){
    if(state.modalMode === 'delete-paper'){
      deletePaper(state.dialog);
      return;
    }
    if(state.dialog?.kind === 'move-tag'){
      moveTagGroup(state.dialog);
      return;
    }
    if(state.dialog?.kind === 'delete-tag'){
      deleteTag(state.dialog);
      return;
    }
    if(state.dialog && state.dialog.kind === 'tag-def'){
      const input = $('#tagDefInput');
      const def = input ? input.value.trim() : '';
      const tagId = state.dialog.tagId;
      closeDialog();
      if(tagId) setTagDefinition(tagId, def);
      return;
    }
    if(state.dialog && state.dialog.kind === 'create-group'){
      const input = $('#libNewGroupName');
      const name = input ? input.value.trim() : '';
      if(!name){ toast('组名不能为空'); if(input) input.focus(); return; }
      closeDialog();
      createGroupId(name).then(function(id){
        if(id) toast('已新建组 <b>' + esc(name) + '</b>');
        renderModal();
      });
      return;
    }
    const id = state.dialog ? state.dialog.groupId : null;
    const name = state.dialog ? state.dialog.name : '';
    closeDialog();
    if(id) deleteGroup(id, name);
  }
  else if(act === 'dialog-cancel'){
    closeDialog();
  }
  else if(act === 'import'){ openShare('choose', el); }
  else if(act === 'export-share'){ openShare('select', el); }
  else if(act === 'share-close'){ closeShare(); }
  else if(act === 'share-browse'){ openImportBrowser(shareView.anchor, el.dataset.kind); }
  else if(act === 'share-all'){ toggleShareSelection(); }
  else if(act === 'share-reset'){ resetShareFilters(); }
  else if(act === 'share-confirm'){ shareView.mode = 'confirm'; renderShareModal(); }
  else if(act === 'share-back'){ shareView.mode = 'select'; renderShareModal(); }
  else if(act === 'share-download'){ downloadShare(); }
  else if(act === 'share-commit'){ runShareImport(shareView.path, shareView.preview.token); }
  else if(act === 'share-repreview'){ runShareImport(shareView.path); }
  else if(act === 'import-close'){ closeImportBrowser(); }
  else if(act === 'import-roots'){ loadImportLocation(); }
  else if(act === 'import-up'){ loadImportLocation(importView.location?.parent); }
  else if(act === 'import-enter'){ loadImportLocation(el.dataset.path); }
  else if(act === 'import-all'){ toggleImportSelection(); }
  else if(act === 'import-selected'){
    if(importView.kind === 'share') runShareImport([...importView.selected][0]);
    else runLocalImport({paths:[...importView.selected]});
  }
  else if(act === 'import-folder'){ runLocalImport({folder:importView.location?.path}); }
  else if(act === 'reconnect'){ boot(); }
});

document.addEventListener('submit', function(e){
  if(e.target.id === 'tagRenameForm'){
    e.preventDefault();
    submitTagRename(state.dialog);
    return;
  }
  if(e.target.id === 'chatForm' || e.target.id === 'readerAiChatForm'){
    e.preventDefault();
    const readerMode = e.target.id === 'readerAiChatForm';
    const input = $(readerMode ? '#readerAiInput' : '#chatInput');
    const v = input ? input.value : '';
    if(v.trim()) send(v.trim(), readerMode ? {mode:'reader'} : {});
  }
});

document.addEventListener('change', function(e){
  if(e.target.closest('#modal') && state.modalMode === 'share'){
    changeShareOption(e.target);
    return;
  }
  if(e.target.matches('#settings-appearance input[name="theme"]')){
    const theme = e.target.value;
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('colophon:theme', theme); } catch(err) { /* 隐私模式 */ }
    return;
  }
  if(e.target.id === 'yearIncludeUnknown'){
    getGroupFilter(Retrieval.YEAR_GROUP).includeUnknown = e.target.checked;
    renderFilterChange('yearIncludeUnknown');
    return;
  }
  if(e.target.id === 'starFilter'){
    getGroupFilter(Retrieval.STAR_GROUP).terms = e.target.checked ? [{star:true}] : [];
    renderFilterChange('starFilter');
    return;
  }
  if(e.target.dataset.metadataSearch){
    // Choosing a suggestion commits while the input is still focused.
    if(document.activeElement === e.target) addMetadataSelection(e.target);
    return;
  }
  if(e.target.dataset.change === 'group-op'){
    const filter = getGroupFilter(e.target.dataset.group,'any');
    filter.op = e.target.value;
    state.eval = null;
    renderAll();
    return;
  }
  if(e.target.id === 'sort'){
    state.sort = e.target.value;
    renderAll();
  }
  if(e.target.matches('[data-import-check]') && !importView.importing){
    const path = e.target.dataset.path;
    if(importView.kind === 'share') importView.selected.clear();
    if(e.target.checked) importView.selected.add(path);
    else importView.selected.delete(path);
    paintImportSelection();
  }
  if(e.target.id === 'attachInput'){
    const id = pdfView.itemId || state.paperId;
    const picked = e.target.files && e.target.files[0];
    e.target.value = '';
    if(id && picked) attachPdfTo(id, picked);
  }
});

document.addEventListener('input', function(e){
  if(e.target.id === 'tagRenameInput'){
    state.dialog.draft = e.target.value;
    return;
  }
  if(e.target.matches('[data-share-find]')){
    findShareTerms(e.target);
    return;
  }
  if(e.target.id === 'shareSearch'){
    shareView.filter.q = e.target.value;
    paintShareResults();
    return;
  }
  if(e.target.id === 'readerNote'){
    const p = readerPaper();
    if(p && e.target.dataset.itemId === p.id && canEditReaderNote(p.id)){
      p.note = e.target.value;
      scheduleSave(p.id, {note_md:p.note});
    }
    return;
  }
  if(e.target.dataset.metadataSearch){
    activeFacets().metadataDraft[e.target.dataset.metadataSearch] = e.target.value;
    return;
  }
  if(/^year(From|To|Single)$/.test(e.target.id)){
    activeFacets().yearDraft[e.target.id] = e.target.value;
    if(e.target.id !== 'yearSingle' && !e.isComposing) updateYearRange();
    return;
  }
  if(e.target.id === 'search'){
    if(state.workspace === 'organize') state.organizeQ = e.target.value;
    else state.q = e.target.value;
    $('#papers').scrollTop = 0;
    renderFilterChange();
    return;
  }
});

document.addEventListener('compositionend', function(e){
  if(e.target.id === 'yearFrom' || e.target.id === 'yearTo'){
    activeFacets().yearDraft[e.target.id] = e.target.value;
    updateYearRange();
  }
});

let readerScrollRaf = 0;
$('#readerBody').addEventListener('scroll', function(){
  if(!state.readerOpen) return;
  if(readerScrollRaf) return;
  readerScrollRaf = requestAnimationFrame(function(){
    readerScrollRaf = 0;
    syncCurrentPage();
  });
});

document.addEventListener('keydown', function(e){
  if($('#cleanPdfPreview[open]')) return;
  if(state.modalOpen && isSettingsMode()){
    if(e.key === 'Escape' && !e.isComposing && e.keyCode !== 229){
      e.preventDefault();
      closeSettings();
    }
    if(e.key === 'Tab'){
      const card = $('.settings-card');
      const controls = $$('button:not(:disabled), input:not(:disabled)', card)
        .filter(el => !el.closest('[hidden]') && (el.type !== 'radio' || el.checked));
      const first = controls[0], last = controls[controls.length - 1];
      if(!card.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)){
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    }
    return;
  }
  if(e.target.matches('.queue-tabs [role="tab"]') && !state.modalOpen && !state.readerOpen){
    if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
      e.preventDefault();
      const other = state.queue === 'review' ? 'untagged' : 'review';
      switchQueue(e.key === 'Home' ? 'review' : e.key === 'End' ? 'untagged' : other);
      return;
    }
  }
  if(e.target.dataset.metadataSearch && e.key === 'Enter'){
    if(e.isComposing || e.keyCode === 229) return;
    addMetadataSelection(e.target);
    return;
  }
  if(e.target.id === 'yearSingle'){
    if(e.isComposing || e.keyCode === 229) return;
    if(e.key === 'Enter'){
      e.preventDefault();
      confirmSingleYear();
      return;
    }
    if(e.key === 'Backspace' && e.target.value === ''){
      const singles = getGroupFilter(Retrieval.YEAR_GROUP).terms.filter(Number.isInteger);
      e.preventDefault();
      if(!e.repeat && singles.length) removeSingleYear(singles[singles.length - 1]);
      return;
    }
    if(e.key === 'Escape'){
      e.preventDefault();
      const draft = activeFacets().yearDraft;
      draft.adding = false;
      draft.yearSingle = '';
      renderGroups();
      $('#yearSingleAdd').focus();
      return;
    }
  }
  if(e.key === 'Escape' && state.modalOpen){
    if(e.isComposing || e.keyCode === 229) return;
    if(state.modalMode === 'import'){ closeImportBrowser(); return; }
    if(state.modalMode === 'share'){ closeShare(); return; }
    if(state.modalMode === 'meta-refresh'){ closeMetadataRefresh(); return; }
    if(state.modalMode === 'meta'){ closeMetaEdit(); return; }
    if(state.modalMode === 'clean'){
      if(!$('.clean-dialog[open]')) closeClean();
      return;
    }
    if(state.modalMode === 'delete-paper' || state.modalMode === 'tag-rename' || state.dialog?.kind === 'delete-tag' || isTagMoveDialog()){ closeDialog(); return; }
    if(state.readerAiOpen && isSettingsMode()){ closeSettings(); return; }
    state.modalOpen = false;
    renderModal();
    if(state.readerAiOpen) focusReaderAI();
    return;
  }
  if(state.readerAiOpen && !state.modalOpen){
    if(e.key === 'Escape'){
      if(!e.isComposing && e.keyCode !== 229){
        e.preventDefault();
        closeReaderAI();
      }
      return;
    }
    if(e.target.closest('#readerAiPanel')) return;
  }
  if(state.readerOpen && !state.modalOpen){
    if(e.isComposing || e.keyCode === 229) return;
    if(e.key === 'Escape'){
      e.preventDefault();
      if(readerTagPicker.handleEscape(e.target)) return;
      if(e.target.matches('input,textarea,select')) e.target.blur();
      else closeReader();
      return;
    }
    if(e.target.closest('.reader-tags-pane') || e.ctrlKey || e.metaKey || e.altKey) return;
    if(e.key === 'ArrowRight'){ e.preventDefault(); goToPage(pdfView.current + 1, true); return; }
    if(e.key === 'ArrowLeft'){ e.preventDefault(); goToPage(pdfView.current - 1, true); return; }
    if(e.key === '+' || e.key === '='){ e.preventDefault(); zoomBy(1.15); return; }
    if(e.key === '-'){ e.preventDefault(); zoomBy(1 / 1.15); return; }
    if((e.key === 't' || e.key === 'T') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){
      e.preventDefault();
      toggleReaderSide();
      return;
    }
    if((e.key === 'a' || e.key === 'A') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){
      e.preventDefault();
      openReaderAI();
      return;
    }
  }
  if(state.modalOpen && (['import','share','delete-paper','tag-rename','meta-refresh','meta'].includes(state.modalMode) || state.dialog?.kind === 'delete-tag' || isTagMoveDialog())){
    if(e.key === 'Tab'){
      const controls = $$('#modal button:not(:disabled), #modal input:not(:disabled), #modal select:not(:disabled), #modal textarea:not(:disabled), #modal summary')
        .filter(el => el.getClientRects().length && (el.type !== 'radio' || el.checked || !$('#modal input[type="radio"]:checked')));
      const first = controls[0], last = controls[controls.length - 1];
      if(!controls.length || !$('#modal').contains(document.activeElement) ||
          document.activeElement === (e.shiftKey ? first : last)){
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    }
    return;
  }
  if(!state.modalOpen && !state.readerOpen && e.key === 'Escape' && !e.isComposing){
    const menu = $('#detail .dmeta-menu[open]');
    if(menu){ menu.open = false; $('summary', menu).focus(); return; }
    if(state.filtersOpen){ setFiltersOpen(false); return; }
    if(state.multiAiOpen){ closeMultiAI(); return; }
    if(state.detailOpen){ closeDetail(); return; }
  }
  if(e.key === '/' && !state.modalOpen && !state.readerOpen && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){
    e.preventDefault();
    $('#search').focus();
  }
  if(e.key === 'Enter' && e.target.id === 'libNewGroupName'){
    e.preventDefault();
    const input = $('#libNewGroupName');
    const name = input ? input.value.trim() : '';
    if(!name){ toast('组名不能为空'); return; }
    closeDialog();
    createGroupId(name).then(function(id){
      if(id) toast('已新建组 <b>' + esc(name) + '</b>');
      renderModal();
    });
    return;
  }
});

/* ============================================================
   PDF 阅读器（只读，不做批注）
   ============================================================ */
const pdfView = {
  doc:null, loading:null, itemId:null, scale:1, fitScale:1, fit:true, rotation:0,
  pages:[], io:null, current:1, renderTimer:0, wheelFrame:0, wheelDelta:0
};

function setReaderLoading(on, text){
  const el = $('#readerLoading');
  if(!el) return;
  if(text) el.textContent = text;
  el.classList.toggle('show', !!on);
}

function updateReaderChrome(){
  const total = pdfView.doc ? pdfView.doc.numPages : 0;
  const page = $('#readerPage');
  if(page) page.textContent = total ? (pdfView.current + ' / ' + total) : '– / –';
  const z = $('#readerZoom');
  if(z){
    const pct = pdfView.fitScale ? Math.round(pdfView.scale / pdfView.fitScale * 100) : 100;
    z.textContent = pdfView.fit ? '适应宽度' : pct + '%';
  }
  const prev = $('[data-act="reader-prev"]');
  const next = $('[data-act="reader-next"]');
  if(prev) prev.disabled = !total || pdfView.current <= 1;
  if(next) next.disabled = !total || pdfView.current >= total;
}

function destroyPdf(){
  clearTimeout(pdfView.renderTimer);
  cancelAnimationFrame(pdfView.wheelFrame);
  pdfView.renderTimer = pdfView.wheelFrame = pdfView.wheelDelta = 0;
  pdfView.io?.disconnect();
  pdfView.io = null;
  for(const ps of pdfView.pages){
    ps.rasterJob?.task.cancel();
    ps.textTask?.cancel();
  }
  pdfView.loading?.destroy().catch(() => {});
  pdfView.loading = pdfView.doc = null;
  pdfView.pages = [];
  pdfView.current = 1;
  pdfView.itemId = null;
  pdfView.scale = 1;
  pdfView.fitScale = 1;
  pdfView.fit = true;
  pdfView.rotation = 0;
}

function rememberPosition(){
  if(!pdfView.itemId) return;
  try{ localStorage.setItem('colophon:pos:' + pdfView.itemId, String(pdfView.current)); }catch(err){ /* 隐私模式 */ }
}

function documentPageUrl(item){
  const resolver = /^https?:\/\/(?:dx\.)?doi\.org\//i;
  const doiValue = (item.doi || '').trim().replace(/^doi\s*:\s*/i, '');
  try{
    const doi = resolver.test(doiValue) ? decodeURIComponent(new URL(doiValue).pathname.slice(1)) : doiValue;
    if(/^10\.\d{4,9}\/[^\s\x00-\x1f\x7f]+$/i.test(doi) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(doi)){
      return 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
    }
  }catch(err){ /* 无法解析的 DOI 不阻断其他入口 */ }

  const savedUrl = (item.url || '').trim();
  if(/^https?:\/\//i.test(savedUrl)){
    try{
      const url = new URL(savedUrl);
      if(!url.username && !url.password) return url.href;
    }catch(err){ /* 没有可用的文献页地址 */ }
  }

  const arxiv = (item.arxivId || '').trim()
    .replace(/^(?:arxiv\s*:\s*|https?:\/\/arxiv\.org\/(?:abs|pdf)\/)/i, '')
    .replace(/\.pdf$/i, '');
  if(/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i.test(arxiv)){
    return 'https://arxiv.org/abs/' + arxiv;
  }
  return '';
}

function documentSearchUrl(item){
  const title = (item.title || '').trim().replace(/\s+/g, ' ');
  if(!title) return '';
  const firstAuthor = (item.authors?.[0] || '').trim();
  const qualifier = title.length < 24 ? firstAuthor || item.year : '';
  const query = qualifier ? title + ' ' + qualifier : title;
  return 'https://www.bing.com/search?' + new URLSearchParams({q:query});
}

function readerMissing(item){
  destroyPdf();
  pdfView.itemId = item.id;
  const page = documentPageUrl(item);
  const search = documentSearchUrl(item);
  const link = (url, label, cssClass) =>
    '<a class="' + cssClass + '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' +
      label + ' <span aria-hidden="true">↗</span></a>';
  const body = $('#readerBody');
  body.classList.add('blank');
  body.innerHTML =
    '<div class="rmissing">' +
      '<div class="em">▤</div>' +
      '<p>这条文献缺少 PDF。<br>下载后，选择本地 PDF 文件补到这条文献。</p>' +
      '<div class="rmissing-actions">' +
        (page ? link(page, '打开文献页', 'btn primary') : '') +
        (search && !page ? link(search, '搜索文献', 'btn primary') : '') +
        '<button class="btn' + (page || search ? '' : ' primary') + '" data-act="reader-attach">选择 PDF 文件</button>' +
        (page && search ? link(search, '按标题搜索', 'linkbtn') : '') +
      '</div>' +
    '</div>';
  updateReaderChrome();
  setReaderLoading(false);
}

let readerOpener = null;

function openReader(itemId = state.paperId, opener = document.activeElement){
  const p = PAPERS.find(x => x.id === itemId);
  if(!p) return;
  if(!state.readerOpen) readerOpener = opener instanceof HTMLElement ? opener : null;
  if(state.readerAiOpen) closeReaderAI(false);
  if(state.readerItemId !== p.id){
    $('#readerAiPanel').replaceChildren();
    readerTagPicker.resetEditor();
  }
  state.readerOpen = true;
  state.readerItemId = p.id;
  $('#reader').hidden = false;
  $('#readerTitle').innerHTML =
    '<span>' + esc(p.title || '未命名') + '</span>' +
    (p.fileName ? '<span class="rname">' + esc(p.fileName) + '</span>' : '');
  renderReaderSide();
  renderReaderAI();

  if(!p.hasFile) readerMissing(p);
  else if(pdfView.itemId !== p.id) loadPdf(p);

  $('#readerBody').focus({preventScroll:true});
}

function closeReader(){
  if(!state.readerOpen) return;
  const refreshDetail = state.detailOpen && state.paperId === state.readerItemId;
  rememberPosition();
  state.readerOpen = false;
  readerTagPicker.resetEditor();
  state.readerItemId = null;
  closeReaderAI(false);
  state.readerAiPendingScroll = false;
  $('#reader').hidden = true;
  const body = $('#readerBody');
  body.innerHTML = '';
  body.classList.remove('blank');
  setReaderLoading(false);
  destroyPdf();
  $('#readerSide .reader-tags-pane').replaceChildren();
  if(refreshDetail) renderDetail();
  const {act, id} = readerOpener?.dataset || {};
  const replacement = act && id && $$('[data-act][data-id]').find(button =>
    button.dataset.act === act && button.dataset.id === id && button.getClientRects().length);
  const target = readerOpener?.getClientRects().length ? readerOpener : replacement;
  readerOpener = null;
  if(target && target !== document.body && !target.closest('[inert]')) target.focus({preventScroll:true});
  else focusWorkspaceTitle();
}

async function loadPdf(p){
  destroyPdf();
  pdfView.itemId = p.id;
  $('#readerNoteSection')?.setAttribute('hidden', '');
  const body = $('#readerBody');
  body.innerHTML = '';
  body.classList.remove('blank');
  setReaderLoading(true, '正在载入 PDF…');
  updateReaderChrome();

  if(!window.pdfjsLib){
    setReaderLoading(false);
    body.classList.add('blank');
    body.innerHTML = '<div class="rmissing"><div class="em">⚠</div><p>PDF 组件没有加载成功。<br>请确认 web/vendor/pdfjs/ 下的文件存在。</p></div>';
    return;
  }

  let loading;
  try{
    loading = pdfView.loading = pdfjsLib.getDocument({
      url: '/api/items/' + encodeURIComponent(p.id) + '/file'
    });
    const doc = await loading.promise;
    if(loading !== pdfView.loading) return;
    pdfView.doc = doc;
    await buildPages(doc);
    if(loading !== pdfView.loading) return;
    setReaderLoading(false);
    updateReaderChrome();
    $('#readerNoteSection')?.toggleAttribute('hidden', !canEditReaderNote(p.id));
  }catch(err){
    if(!state.readerOpen || (loading && loading !== pdfView.loading)) return;
    if(err?.name === 'MissingPDFException'){
      readerMissing(p);
      return;
    }
    destroyPdf();
    pdfView.itemId = p.id;
    setReaderLoading(false);
    body.classList.add('blank');
    body.innerHTML =
      '<div class="rmissing">' +
        '<div class="em">⚠</div>' +
        '<p>这个 PDF 打不开。文件可能已损坏，或已不在原来的位置。</p>' +
        '<button class="btn" data-act="reader-close">关闭</button>' +
      '</div>';
    updateReaderChrome();
  }
}

async function buildPages(doc){
  const body = $('#readerBody');
  const pages = [];
  const frag = document.createDocumentFragment();
  for(let n = 1; n <= doc.numPages; n++){
    const page = await doc.getPage(n);
    if(doc !== pdfView.doc) return;
    const wrap = document.createElement('div');
    wrap.className = 'rpage-wrap';
    wrap.dataset.page = String(n);
    const textLayer = document.createElement('div');
    textLayer.className = 'rtext';
    const label = document.createElement('span');
    label.className = 'rpage-n';
    label.textContent = String(n);
    label.setAttribute('aria-hidden', 'true');
    wrap.append(textLayer, label);
    frag.appendChild(wrap);
    pages.push({n, page, wrap, textLayer});
  }
  pdfView.pages = pages;
  pdfView.scale = pdfView.fitScale = readerFitScale();
  pages.forEach(layoutPdfPage);
  body.replaceChildren(frag);
  body.scrollLeft = 0;

  pdfView.io = new IntersectionObserver(function(entries){
    if(doc !== pdfView.doc) return;
    for(const {target, isIntersecting} of entries){
      const ps = pages[Number(target.dataset.page) - 1];
      ps.nearby = isIntersecting;
      if(isIntersecting) renderPage(ps.n);
    }
  }, { root:body, rootMargin:'800px 0px' });
  for(const ps of pages) pdfView.io.observe(ps.wrap);

  let saved = 1;
  try{ saved = parseInt(localStorage.getItem('colophon:pos:' + pdfView.itemId), 10) || 1; }catch(err){ /* 隐私模式 */ }
  goToPage(saved, false);
}

function layoutPdfPage(ps){
  const viewport = ps.page.getViewport({scale:pdfView.scale, rotation:(ps.page.rotate + pdfView.rotation) % 360});
  ps.viewport = viewport;
  ps.wrap.style.width = Math.max(1, Math.floor(viewport.width)) + 'px';
  ps.wrap.style.height = Math.max(1, Math.floor(viewport.height)) + 'px';
  ps.wrap.style.setProperty('--scale-factor', viewport.scale);
  ps.textLayer.dataset.mainRotation = viewport.rotation;
  if(ps.canvas) ps.canvas.hidden = ps.canvasRotation !== viewport.rotation;
}

async function renderPageText(ps){
  if(ps.textStarted) return;
  ps.textStarted = true;
  try{
    ps.textTask = pdfjsLib.renderTextLayer({
      textContentSource:ps.page.streamTextContent(),
      container:ps.textLayer,
      viewport:ps.viewport
    });
    await ps.textTask.promise;
  }catch(err){
    if(err.name !== 'AbortException') console.warn('PDF 文本层渲染失败', ps.n, err);
  }finally{
    ps.textTask = null;
  }
}

function renderPage(n){
  const ps = pdfView.pages[n - 1];
  if(!ps) return;
  renderPageText(ps);
  if(!pdfView.renderTimer) renderPageCanvas(ps);
}

async function renderPageCanvas(ps){
  const viewport = ps.viewport;
  if(ps.canvasViewport === viewport || ps.rasterJob?.viewport === viewport) return;
  ps.rasterJob?.task.cancel();
  let job;
  try{
    // 限制高倍率下的画布像素数，页面大小和文字位置仍按阅读倍率显示。
    const pixelScale = Math.min(window.devicePixelRatio || 1, 2,
      4096 / viewport.width, 4096 / viewport.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(viewport.width * pixelScale));
    canvas.height = Math.max(1, Math.ceil(viewport.height * pixelScale));
    const task = ps.page.render({
      canvasContext:canvas.getContext('2d', {alpha:false}),
      viewport,
      transform:[pixelScale, 0, 0, pixelScale, 0, 0]
    });
    job = ps.rasterJob = {viewport, task};
    await task.promise;
    if(pdfView.pages[ps.n - 1] !== ps || ps.rasterJob !== job || ps.viewport !== viewport) return;
    ps.canvas?.remove();
    ps.wrap.prepend(canvas);
    ps.canvas = canvas;
    ps.canvasViewport = viewport;
    ps.canvasRotation = viewport.rotation;
  }catch(err){
    if(err.name !== 'RenderingCancelledException') console.error('PDF 页渲染失败', ps.n, err);
  }finally{
    if(ps.rasterJob === job) ps.rasterJob = null;
  }
}

function schedulePdfRender(delay){
  clearTimeout(pdfView.renderTimer);
  pdfView.renderTimer = setTimeout(function(){
    pdfView.renderTimer = 0;
    for(const ps of pdfView.pages){
      if(ps.nearby || ps.n === pdfView.current) renderPage(ps.n);
    }
  }, delay);
}

function goToPage(n, smooth){
  const doc = pdfView.doc;
  if(!doc) return;
  const target = Math.min(Math.max(1, n), doc.numPages);
  const ps = pdfView.pages[target - 1];
  const body = $('#readerBody');
  if(!ps || !body) return;
  pdfView.current = target;
  renderPage(target);
  body.scrollTo({ top: Math.max(0, ps.wrap.offsetTop - 8), behavior: smooth ? 'smooth' : 'auto' });
  updateReaderChrome();
  rememberPosition();
}

function syncCurrentPage(){
  if(!pdfView.doc || !pdfView.pages.length) return;
  const body = $('#readerBody');
  const mark = body.scrollTop + Math.min(body.clientHeight * 0.4, 320);
  let cur = 1;
  pdfView.pages.forEach(function(ps){
    if(ps.wrap.offsetTop <= mark) cur = ps.n;
  });
  if(cur !== pdfView.current){
    pdfView.current = cur;
    updateReaderChrome();
    rememberPosition();
  }
}

function readerFitScale(rotation = pdfView.rotation){
  const body = $('#readerBody');
  const style = getComputedStyle(body);
  const available = body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const {page} = pdfView.pages[0];
  const {width} = page.getViewport({scale:1, rotation:(page.rotate + rotation) % 360});
  return Math.max(0.3, Math.min(3, available / width));
}

function resizePdfPages(scale, rotation, pointer, renderDelay = 0){
  if(scale === pdfView.scale && rotation === pdfView.rotation){
    updateReaderChrome();
    return;
  }
  const body = $('#readerBody');
  const bounds = body.getBoundingClientRect();
  const x = pointer ? pointer.x : bounds.left + body.clientWidth / 2;
  const y = pointer ? pointer.y : bounds.top + body.clientHeight / 2;
  const mark = body.scrollTop + y - bounds.top;
  const ps = pdfView.pages.find(page => page.wrap.offsetTop + page.wrap.offsetHeight >= mark)
    || pdfView.pages[pdfView.pages.length - 1];
  const rect = ps.wrap.getBoundingClientRect();
  const oldViewport = ps.viewport;
  const offsetX = Math.max(0, Math.min(rect.width, x - rect.left));
  const offsetY = Math.max(0, Math.min(rect.height, y - rect.top));
  const pdfPoint = oldViewport.convertToPdfPoint(
    offsetX / rect.width * oldViewport.width, offsetY / rect.height * oldViewport.height);

  pdfView.scale = scale;
  pdfView.rotation = rotation;
  pdfView.pages.forEach(layoutPdfPage);

  // 将同一个 PDF 坐标留在原来的屏幕位置。
  const nextRect = ps.wrap.getBoundingClientRect();
  const [pageX, pageY] = ps.viewport.convertToViewportPoint(...pdfPoint);
  body.scrollLeft += nextRect.left + pageX / ps.viewport.width * nextRect.width - rect.left - offsetX;
  body.scrollTop += nextRect.top + pageY / ps.viewport.height * nextRect.height - rect.top - offsetY;
  updateReaderChrome();
  schedulePdfRender(renderDelay);
}

function zoomBy(factor, pointer){
  if(!pdfView.pages.length) return;
  const base = pdfView.fitScale;
  const relative = Math.min(4, Math.max(0.25, pdfView.scale / base * factor));
  pdfView.fit = false;
  resizePdfPages(base * relative, pdfView.rotation, pointer, pointer ? 120 : 0);
}

function fitWidth(){
  if(!pdfView.pages.length) return;
  pdfView.fit = true;
  pdfView.fitScale = readerFitScale();
  resizePdfPages(pdfView.fitScale, pdfView.rotation);
}

function rotatePage(){
  if(!pdfView.pages.length) return;
  const rotation = (pdfView.rotation + 90) % 360;
  const relative = pdfView.scale / pdfView.fitScale;
  pdfView.fitScale = readerFitScale(rotation);
  resizePdfPages(pdfView.fitScale * relative, rotation);
}

$('#readerBody').addEventListener('wheel', function(event){
  if(!event.ctrlKey || !event.deltaY) return;
  event.preventDefault();
  if(!pdfView.pages.length) return;
  const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.clientHeight : 1;
  pdfView.wheelDelta += event.deltaY * units;
  pdfView.wheelPointer = {x:event.clientX, y:event.clientY};
  if(pdfView.wheelFrame) return;
  pdfView.wheelFrame = requestAnimationFrame(function(){
    const delta = Math.max(-300, Math.min(300, pdfView.wheelDelta));
    pdfView.wheelFrame = pdfView.wheelDelta = 0;
    if(delta) zoomBy(Math.exp(-delta * 0.0014), pdfView.wheelPointer);
  });
}, {passive:false});

async function attachPdfTo(itemId, file){
  if(!file) return;
  if(!apiOnline){ toast('未连接本地服务，无法上传 PDF'); return; }
  if(!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf'){ toast('只接受 PDF 文件'); return; }
  const fd = new FormData();
  fd.append('file', file, file.name);
  setReaderLoading(true, '正在上传…');
  try{
    const res = await fetch('/api/items/' + encodeURIComponent(itemId) + '/file', { method:'POST', body: fd });
    if(!res.ok) throw new Error('http ' + res.status);
    const data = await res.json();
    setReaderLoading(false);
    if(data.status === 'duplicate' && data.item_id && data.item_id !== itemId){
      toast('这个文件已经在库里的另一条上，已跳过去');
      renderAll();
      openReader();
      return;
    }
    await refreshPapers();
    const p = PAPERS.find(function(x){ return x.id === itemId; });
    if(!p || !p.hasFile){ toast('上传后没有找到这个文件'); return; }
    loadPdf(p);
  }catch(err){
    setReaderLoading(false);
    toast('上传失败，请检查本地服务是否在运行');
  }
}

let readerResizeTimer = null;
window.addEventListener('resize', function(){
  if(!state.readerOpen || !pdfView.fit) return;
  clearTimeout(readerResizeTimer);
  readerResizeTimer = setTimeout(function(){
    if(pdfView.fit) fitWidth();
  }, 200);
});

/* ============================================================
   与后端同步
   ============================================================ */
function removeDeletedTagsFromPapers(papers){
  if(!deletedTagIds.size) return;
  for(const paper of papers){
    const ids = paper.topicIds;
    if(!ids?.some(id => deletedTagIds.has(id))) continue;
    paper.tags.topic = paper.tags.topic.filter((_, index) => !deletedTagIds.has(ids[index]));
    paper.topicIds = ids.filter(id => !deletedTagIds.has(id));
  }
}

async function fetchPapers(){
  const res = await fetch('/api/items', {cache:'no-store'});
  if(!res.ok) throw new Error('http ' + res.status);
  const data = await res.json();
  if(!Array.isArray(data.items)) throw new Error('bad payload');
  removeDeletedTagsFromPapers(data.items);
  return data.items;
}

async function refreshPapers(){
  if(!apiOnline) return;
  try{
    const read = libraryWrites.preserveDuringRead();
    try{
      const fresh = await fetchPapers();
      const byId = new Map(PAPERS.map(paper => [paper.id, paper]));
      for(const paper of fresh){
        const local = byId.get(paper.id);
        if(!local) continue;
        if(read.shouldPreserve(paper.id, 'note_md')) paper.note = local.note;
        if(read.shouldPreserve(paper.id, 'starred')) paper.starred = local.starred;
      }
      PAPERS = fresh.filter(p => !deletedPaperIds.has(p.id));
      state.eval = null;
      await refreshGroups();
      renderAll();
    } finally {
      read.finish();
    }
  }catch(err){
    toast('读取书库失败，界面可能不是最新');
  }
}

const importView = {
  anchor:null, kind:'pdf', location:null, roots:[], selected:new Set(), loading:false,
  importing:false, message:'', sequence:0
};

function openImportBrowser(anchor, kind = 'pdf'){
  importView.anchor = anchor;
  importView.kind = kind;
  importView.selected.clear();
  state.modalOpen = true;
  state.modalMode = 'import';
  loadImportLocation(importView.location?.path, !importView.location);
}

function closeImportBrowser(){
  if(importView.importing) return;
  importView.sequence++;
  importView.loading = false;
  state.modalOpen = false;
  renderModal();
  importView.anchor?.focus();
}

async function importResponse(url, options){
  const res = await fetch(url, {
    ...options, headers:{...options?.headers, 'X-Colophon-Import':'1'}
  });
  const data = await res.json().catch(() => null);
  if(!res.ok || !data){
    throw new Error(typeof data?.detail === 'string' ? data.detail : '请求失败（HTTP ' + res.status + '）');
  }
  return data;
}

async function loadImportLocation(path, startAtDesktop = false){
  if(importView.importing) return;
  const seq = ++importView.sequence;
  importView.loading = true;
  importView.message = '';
  renderImportModal();
  try{
    const listLocation = path => importResponse('/api/fs/list?kind=' + importView.kind + (path ? '&path=' + encodeURIComponent(path) : ''));
    const data = await listLocation(path);
    if(seq !== importView.sequence) return;
    importView.location = data;
    importView.selected.clear();
    if(!data.path) importView.roots = data.roots;
    const desktop = startAtDesktop && importView.roots.find(entry => entry.kind === 'desktop');
    if(desktop){
      const contents = await listLocation(desktop.path);
      if(seq === importView.sequence) importView.location = contents;
    }
  }catch(err){
    if(seq === importView.sequence) importView.message = err.message;
  }finally{
    if(seq === importView.sequence){
      importView.loading = false;
      renderImportModal();
    }
  }
}

function importIcon(kind){
  const paths = {
    search:'<circle cx="6.75" cy="6.75" r="3.75"/><path d="m9.5 9.5 3 3"/>',
    chevron:'<path d="m6 4 4 4-4 4"/>',
    package:'<path d="m8 1.75 5.5 3v6.5L8 14.25l-5.5-3v-6.5zm-5.5 3L8 8l5.5-3.25M8 8v6.25M5.25 3.25l5.5 3"/>',
    metadata:'<path d="M4 2h5l3 3v9H4zM9 2v3h3M6 8h4m-4 3h4"/>',
    desktop:'<rect x="2" y="2.5" width="12" height="8.5" rx="1"/><path d="M8 11v3m-3 0h6"/>',
    downloads:'<path d="M8 2v8m-3-3 3 3 3-3M3 11v2.5h10V11"/>',
    documents:'<path d="M4 2h5l3 3v9H4zM9 2v3h3M6 8h4m-4 3h4"/>',
    home:'<path d="m2 7 6-5 6 5m-10-1v8h8V6m-6 8v-4h4v4"/>',
    drive:'<rect x="2" y="4" width="12" height="8" rx="1"/><path d="M2 9h12m-3 1.5h1"/>',
    folder:'<path d="M2 12.5V4h4.5L8 5.5h6v7z"/>',
    up:'<path d="M8 13V3M4 7l4-4 4 4"/>'
  };
  return '<svg class="impicon" viewBox="0 0 16 16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[kind] || paths.folder) + '</svg>';
}

function renderImportModal(){
  const modal = $('#modal');
  const {location, selected, loading, importing, message} = importView;
  const busy = loading || importing;
  const disabled = busy ? ' disabled' : '';
  const sharing = importView.kind === 'share';
  const locationName = importView.roots.find(entry => entry.path === location?.path)?.name;
  const shortcut = entry => '<button data-act="import-enter" data-path="' + esc(entry.path) + '"' + disabled +
    (entry.path === location?.path ? ' aria-current="location"' : '') + ' title="' + esc(entry.path) + '">' +
    importIcon(entry.kind) + '<span class="impname">' + esc(entry.name) + '</span></button>';
  const sidebar = importView.roots.filter(entry => entry.kind !== 'drive').map(shortcut).join('') +
    (importView.roots.some(entry => entry.kind === 'drive') ? '<h4>此电脑</h4>' +
      importView.roots.filter(entry => entry.kind === 'drive').map(shortcut).join('') : '');
  const directoryRow = (entry, hint) =>
    '<button class="improw" data-act="import-enter" data-path="' + esc(entry.path) + '"' + disabled + '>' +
      importIcon(entry.kind) + '<span class="impname">' + esc(entry.name) + '</span>' +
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

  modal.classList.add('open');
  modal.innerHTML = '<div class="modal-card import-card" role="dialog" aria-modal="true" aria-labelledby="importTitle">' +
    '<div class="mhead"><h3 id="importTitle">' + (sharing ? '导入文献分享包' : '导入 PDF 或文件夹') + '</h3>' +
      '<button class="btn icon" data-act="import-close" aria-label="关闭" title="关闭"' +
        (importing ? ' disabled' : '') + '>×</button></div>' +
    '<div class="importbar"><button class="btn tiny icon" data-act="import-roots" title="常用位置" aria-label="常用位置"' +
      disabled + '>' + importIcon('home') + '</button>' +
      '<button class="btn tiny icon" data-act="import-up" title="上一级" aria-label="上一级"' +
      (location?.parent && !busy ? '' : ' disabled') + '>' + importIcon('up') + '</button>' +
      '<div class="importpath" title="' + esc(location?.path || '') + '">' +
      esc(locationName ? locationName + (locationName !== location.path ? '  ›  ' + location.path : '') : location?.path || '常用位置') + '</div></div>' +
    '<div class="importpane"><nav class="importnav" aria-label="常用位置与磁盘">' + sidebar + '</nav>' +
      '<div class="importbody" aria-busy="' + busy + '">' +
      '<div class="impcolumns"><span>名称</span><span>' + (location?.path ? '类型' : '位置') + '</span></div>' +
       ((busy ? '' : rows) || '<div class="impempty">' + (loading ? '正在读取…' : importing ? '正在处理…' : location?.path ? '没有子文件夹或' + (sharing ? '分享包' : ' PDF') : '没有可显示的位置') +
      '</div>') + '</div></div>' +
    (message ? '<p class="impmessage" role="status">' + esc(message) + '</p>' : '') +
    '<div class="importfoot"><div class="importsum"><span id="importCount" role="status"></span>' +
       (location?.files.length && !busy && !sharing ? ' · <button class="linkbtn" data-act="import-all"></button>' : '') + '</div>' +
      '<div class="importacts"><button class="btn primary" data-act="import-selected"></button>' +
       (sharing ? '' : '<button class="btn" data-act="import-folder"' + (location?.path && !busy ? '' : ' disabled') +
         '>导入当前文件夹（含子文件夹）</button>') + '</div></div></div>';
  paintImportSelection();
  if(!modal.contains(document.activeElement)){
    const card = $('.import-card', modal);
    card.tabIndex = -1;
    card.focus({preventScroll:true});
  }
}

function paintImportSelection(){
  const {location, selected, loading, importing} = importView;
  const count = selected.size;
  $('#importCount').textContent = importing ? '正在导入…' : loading ? '正在读取…' : location?.path
    ? (location.truncated ? '仅显示前 ' : '') + location.files.length + (importView.kind === 'share' ? ' 个分享包 · 已选 ' : ' 个 PDF · 已选 ') + count
    : '选择一个位置';
  const button = $('[data-act="import-selected"]');
  button.disabled = !count || loading || importing;
  button.textContent = importView.kind === 'share' ? '预览导入' : '导入选中的 PDF' + (count ? '（' + count + '）' : '');
  const all = $('[data-act="import-all"]');
  if(all) all.textContent = count === location.files.length ? '取消全选' : '全选';
}

function toggleImportSelection(){
  const {location, selected, loading, importing} = importView;
  if(loading || importing || !location?.files.length) return;
  const checked = selected.size !== location.files.length;
  selected.clear();
  if(checked) location.files.forEach(file => selected.add(file.path));
  $$('[data-import-check]').forEach(input => { input.checked = checked; });
  paintImportSelection();
}

async function runLocalImport(payload){
  if(importView.loading || importView.importing || (!payload.folder && !payload.paths?.length)) return;
  importView.importing = true;
  importView.message = '';
  renderImportModal();
  let data;
  try{
    data = await importResponse('/api/import/paths', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)
    });
  }catch(err){
    importView.message = '导入失败：' + err.message;
  }finally{
    importView.importing = false;
  }
  if(!data){
    renderImportModal();
    return;
  }

  const parts = [];
  if(data.imported) parts.push(data.imported + ' 篇已入库，可在「文献整理」中处理');
  if(data.attached) parts.push(data.attached + ' 篇已补上 PDF');
  if(data.duplicates) parts.push(data.duplicates + ' 篇重复跳过');
  if(data.errors.length) parts.push(data.errors.length + ' 项失败');
  const summary = parts.join(' · ') || '没有找到可导入的 PDF';
  if(!data.imported && !data.attached && !data.duplicates){
    importView.message = summary + (data.errors[0]?.reason ? '：' + data.errors[0].reason : '');
    renderImportModal();
    return;
  }

  closeImportBrowser();
  toast(summary);
  if(data.imported || data.attached) await refreshPapers();
}

const shareView = {mode:null, anchor:null, busy:false};

function openShare(mode, anchor){
  if(!apiOnline){ toast('连不上本地服务'); return; }
  if(mode === 'select' && !PAPERS.length){ toast('书库没有可导出的文献'); return; }
  Object.assign(shareView, {mode, anchor, message:'', preview:null, path:null});
  if(mode === 'select'){
    const organizing = state.workspace === 'organize';
    const all = PAPERS.slice();
    Object.assign(shareView, {
      papers:all, scope:organizing ? state.queue : 'tagged', sort:state.sort, selected:new Set(),
      groups:false, notes:false, facets:structuredClone(activeFacets()), range:{},
      filter:{q:organizing ? state.organizeQ : state.q,
        tagQuery:organizing ? {op:'and',include:[],exclude:[]} : structuredClone(tagQuery.get())},
      choices:metadataGroups(all,initialFacets()),
    });
  }
  state.modalOpen = true;
  state.modalMode = 'share';
  renderShareModal();
}

function closeShare(){
  if(shareView.busy) return;
  state.modalOpen = false;
  renderModal();
  shareView.anchor?.focus();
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
  const {facets, choices, filter, papers, range} = shareView;
  const year = getGroupFilter(Retrieval.YEAR_GROUP,'any',facets);
  const years = [...new Set(papers.map(p => p.year).filter(Number.isInteger))].sort((a,b) => b-a);
  const section = (id, label, body, controls = '', searchable = false) =>
    '<details class="share-filter"><summary>' + label + '<span class="share-filter-count" data-share-count="' + id + '"></span>' + importIcon('chevron') + '</summary>' +
    '<div class="share-filter-panel">' + controls + (searchable ? '<input type="search" data-share-find aria-label="查找' + label + '" placeholder="查找' + label + '">' : '') +
    '<div class="share-terms">' + (body || '<p class="share-filter-empty">暂无选项</p>') + '</div>' +
    (searchable ? '<p class="share-filter-empty" data-share-find-empty hidden>没有匹配的选项</p>' : '') + '</div></details>';
  const yearRange = '<div class="share-year-range"><label>起始年份<input type="number" id="shareYearFrom" value="' + esc(range.from ?? '') + '"></label>' +
    '<label>结束年份<input type="number" id="shareYearTo" value="' + esc(range.to ?? '') + '"></label></div>';
  const ranges = year.terms.filter(term => typeof term === 'object').map(term =>
    shareCheck(term.range.join(' 至 '),'year-range',term.range.join(','),true)).join('');
  const yearOptions = ranges + shareCheck('包含未知年份','unknown','',year.includeUnknown) +
    years.map(value => shareCheck(value,'@year',value,year.terms.includes(value))).join('');
  const metadata = choices.filter(choice => choice.kind === Retrieval.META).map(choice => {
    const terms = getGroupFilter(choice.group_id,'any',facets).terms.map(x => Retrieval.termKey(Retrieval.META,x));
    return section(choice.group_id, labelOf(choice.group_id.slice(1)), choice.options.map(value =>
      '<div data-share-term="' + esc(value) + '">' + shareCheck(value,choice.group_id,value,terms.includes(Retrieval.termKey(Retrieval.META,value))) + '</div>').join(''), '', Boolean(choice.options.length));
  }).join('');
  const groups = [...state.groups, {name:'未分组',tags:state.unfiled}];
  const tagOptions = groups.filter(group => group.tags?.length).map(group =>
    '<div data-share-tag-group><div class="share-tag-group">' + esc(group.name) + '</div>' + group.tags.map(tag =>
    '<div class="share-tag-entry" data-share-term="' + esc(group.name + ' ' + tag.name) + '"><span>' + esc(tag.name) + '</span><div class="share-tag-actions">' +
    shareCheck('包含','include',tag.id,filter.tagQuery.include.includes(tag.id),'包含标签 ' + tag.name) + ' ' +
    shareCheck('排除','exclude',tag.id,filter.tagQuery.exclude.includes(tag.id),'排除标签 ' + tag.name) + '</div></div>').join('') + '</div>').join('');
  const tagJoin = shareSelect('shareTagJoin',filter.tagQuery.op,'标签组合',[['and','包含全部标签'],['or','包含任一标签']]);
  const star = getGroupFilter(Retrieval.STAR_GROUP,'any',facets).terms.length > 0;
  return section(Retrieval.YEAR_GROUP,'年份',yearOptions,yearRange) + metadata +
    section('tags','内容标签',tagOptions,tagJoin,Boolean(tagOptions)) + shareCheck('仅星标','star','',star);
}

function renderShareModal(){
  const {mode, selected, scope, sort, filter, preview, path, busy, message} = shareView;
  const modal = $('#modal');
  const title = {choose:'导入文献',select:'选择要导出的文献',confirm:'确认导出分享包',preview:'预览导入'}[mode];
  const close = '<button class="btn icon" data-act="share-close" aria-label="关闭"' + (busy ? ' disabled' : '') + '>×</button>';
  let body;
  if(mode === 'choose'){
    body = '<div class="share-choice">' +
      '<button data-act="share-browse" data-kind="pdf"><span class="share-choice-icon">' + importIcon('folder') + '</span><strong>PDF 或文件夹</strong><small>本地 PDF</small></button>' +
      '<button data-act="share-browse" data-kind="share"><span class="share-choice-icon">' + importIcon('package') + '</span><strong>文献分享包</strong><small>.colophon.json</small></button></div>';
  }else if(mode === 'select'){
    body = '<div class="share-toolbar"><label class="share-search">' + importIcon('search') + '<input type="search" id="shareSearch" aria-label="搜索文献" placeholder="搜索文献" value="' + esc(filter.q) + '"></label>' +
      shareSelect('shareScope',scope,'检索范围',[['all','全库'],...Object.entries(LABEL_STATE_LABELS)]) +
      shareSelect('shareSort',sort,'排序',[['year-desc','年份 新→旧'],['year-asc','年份 旧→新']]) + '</div>' +
      '<div class="share-workspace"><aside class="share-filters" aria-label="筛选文献"><div class="share-filter-heading"><strong>筛选</strong>' +
      '<button class="linkbtn" data-act="share-reset">清除筛选</button></div><div class="share-filter-list">' + renderShareFilters() + '</div></aside>' +
      '<section class="share-list" aria-label="检索结果"><div class="share-list-head"><span id="shareResultCount"></span>' +
      '<button class="linkbtn" data-act="share-all">全选当前结果</button></div><div class="share-results" id="shareResults"></div></section></div>' +
      '<div class="importfoot"><span class="importsum" id="shareCount" role="status"></span>' +
      '<button class="btn primary" data-act="share-confirm">下一步</button></div>';
  }else if(mode === 'confirm'){
    body = '<div class="share-body share-options"><p>导出 ' + selected.size + ' 篇文献，包含文献信息和标签。</p>' +
      '<div>分享包不包含 PDF、正文或星标。</div>' +
      '<label><input type="checkbox" id="shareGroups"' + (shareView.groups ? ' checked' : '') + (busy ? ' disabled' : '') + '> 包含标签分组</label>' +
      '<label><input type="checkbox" id="shareNotes"' + (shareView.notes ? ' checked' : '') + (busy ? ' disabled' : '') + '> 包含我的笔记</label></div>' +
      '<div class="importfoot"><button class="btn" data-act="share-back"' + (busy ? ' disabled' : '') + '>返回选择</button>' +
      '<button class="btn primary" data-act="share-download"' + (busy ? ' disabled' : '') + '>' + (busy ? '正在导出…' : '导出分享包') + '</button></div>';
  }else{
    const {added, merged, conflicts, hasNotes} = preview;
    body = '<div class="share-body"><p>' + esc(path.split(/[\\/]/).at(-1)) + '</p><p>新增 ' + added + ' 篇 · 合并 ' + merged +
      ' 篇 · 跳过冲突 ' + conflicts.length + ' 篇</p>' + (hasNotes ? '<p>此分享包含有个人笔记，仅填充本地空笔记。</p>' : '') +
      (conflicts.length ? '<ul class="share-conflicts">' + conflicts.map(rec => '<li>' + esc(rec.title + '：' + rec.reason) + '</li>').join('') + '</ul>' : '') + '</div>' +
      '<div class="importfoot"><button class="btn" data-act="share-browse" data-kind="share"' + (busy ? ' disabled' : '') + '>重新选文件</button>' +
      (message ? '<button class="btn" data-act="share-repreview"' + (busy ? ' disabled' : '') + '>重新预览</button>' : '') +
      '<button class="btn primary" data-act="share-commit"' + (busy || message || !added && !merged ? ' disabled' : '') + '>' + (busy ? '正在处理…' : '确认导入') + '</button></div>';
  }
  modal.classList.add('open');
  const variant = {choose:' share-choice-card',select:' share-export-card'}[mode] || '';
  modal.innerHTML = '<div class="modal-card import-card' + variant + '" role="dialog" aria-modal="true" aria-labelledby="shareTitle" tabindex="-1">' +
    '<div class="mhead"><h3 id="shareTitle">' + title + '</h3>' + close + '</div>' + body +
    (message ? '<p class="impmessage" role="status">' + esc(message) + '</p>' : '') + '</div>';
  if(mode === 'select') paintShareResults();
  ($('#shareSearch') || $('.import-card',modal)).focus({preventScroll:true});
}

function shareResults(){
  const {papers, scope, facets, filter, sort, range} = shareView;
  const pool = scope === 'all' ? papers : papers.filter(p => labelState(p) === scope);
  const year = getGroupFilter(Retrieval.YEAR_GROUP,'any',facets);
  const groups = [
    {kind:Retrieval.YEAR, group_id:Retrieval.YEAR_GROUP, terms:year.terms.slice(), includeUnknown:year.includeUnknown},
    ...shareView.choices.filter(g => g.kind === Retrieval.META).map(g =>
      ({kind:g.kind, group_id:g.group_id, op:'any', terms:getGroupFilter(g.group_id,'any',facets).terms})),
    {kind:Retrieval.ATTR, group_id:Retrieval.STAR_GROUP, terms:getGroupFilter(Retrieval.STAR_GROUP,'any',facets).terms},
  ];
  if(range.from != null && range.to != null) groups[0].terms.push({range:[range.from,range.to]});
  return Retrieval.evaluate(pool,{...filter,groups}).matched.slice().sort((a,b) => sorter(a,b,sort));
}

function paintShareResults(){
  const results = $('#shareResults');
  const papers = shareResults();
  results.innerHTML = papers.map(p => '<label class="share-row"><input type="checkbox" data-share-option="item" value="' + esc(p.id) + '"' +
    (shareView.selected.has(p.id) ? ' checked' : '') + '><span>' + esc(p.title) + '<small>' +
    esc([p.year,p.authors.join('、'),p.venue,LABEL_STATE_LABELS[labelState(p)]].filter(Boolean).join(' · ')) + '</small>' +
    (p.hasFile ? '' : '<span class="no-pdf-label" title="无 PDF 附件">' + importIcon('metadata') + '仅元数据</span>') + '</span></label>').join('') ||
    '<div class="impempty">没有符合条件的文献</div>';
  results.scrollTop = 0;
  for(const badge of $$('[data-share-count]')){
    const key = badge.dataset.shareCount;
    const {facets,filter,range} = shareView;
    const count = key === 'tags' ? filter.tagQuery.include.length + filter.tagQuery.exclude.length :
      getGroupFilter(key,'any',facets).terms.length + (key === Retrieval.YEAR_GROUP && range.from != null && range.to != null ? 1 : 0);
    badge.textContent = count || '';
    if(key === Retrieval.YEAR_GROUP && !getGroupFilter(key,'any',facets).includeUnknown) badge.textContent = count + 1;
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
  shareView.facets = initialFacets();
  shareView.range = {};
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
  const {facets, filter, selected, range} = shareView;
  const {value, checked, id} = input;
  const opt = input.dataset.shareOption;
  if(opt === 'item'){
    if(checked) selected.add(value);
    else selected.delete(value);
    paintShareCount();
    return;
  }
  if(id === 'shareGroups' || id === 'shareNotes'){
    shareView[id === 'shareGroups' ? 'groups' : 'notes'] = checked;
    return;
  }
  if(id === 'shareScope') shareView.scope = value;
  else if(id === 'shareSort') shareView.sort = value;
  else if(id === 'shareTagJoin') filter.tagQuery.op = value;
  else if(id === 'shareYearFrom' || id === 'shareYearTo') range[id === 'shareYearFrom' ? 'from' : 'to'] = value ? Number(value) : null;
  else if(opt === 'include' || opt === 'exclude'){
    filter.tagQuery[opt] = filter.tagQuery[opt].filter(tag => tag !== value);
    if(checked){
      filter.tagQuery[opt].push(value);
      const other = opt === 'include' ? 'exclude' : 'include';
      filter.tagQuery[other] = filter.tagQuery[other].filter(tag => tag !== value);
      $$('.share-filters input').find(el => el.dataset.shareOption === other && el.value === value).checked = false;
    }
  }else if(opt === 'unknown') getGroupFilter(Retrieval.YEAR_GROUP,'any',facets).includeUnknown = checked;
  else if(opt === 'star') getGroupFilter(Retrieval.STAR_GROUP,'any',facets).terms = checked ? [{star:true}] : [];
  else if(opt === 'year-range'){
    const year = getGroupFilter(Retrieval.YEAR_GROUP,'any',facets);
    const term = {range:value.split(',').map(Number)};
    year.terms = year.terms.filter(t => t.range?.join(',') !== value);
    if(checked) year.terms.push(term);
  }else if(opt){
    const group = getGroupFilter(opt,'any',facets);
    const kind = groupKind(opt);
    const term = kind === Retrieval.YEAR ? Number(value) : value;
    const key = Retrieval.termKey(kind,term);
    group.terms = group.terms.filter(t => Retrieval.termKey(kind,t) !== key);
    if(checked) group.terms.push(term);
  }
  paintShareResults();
}

async function downloadShare(){
  if(shareView.busy || !shareView.selected.size) return;
  shareView.busy = true;
  shareView.message = '';
  renderShareModal();
  try{
    if(shareView.notes) await Promise.all([...shareView.selected].map(savePendingPatch));
    const response = await fetch('/api/share/export', {
      method:'POST', headers:{'Content-Type':'application/json','X-Colophon-Import':'1'},
      body:JSON.stringify({item_ids:[...shareView.selected],groups:shareView.groups,notes:shareView.notes})
    });
    if(!response.ok){
      const data = await response.json().catch(() => null);
      throw new Error(typeof data?.detail === 'string' ? data.detail : '请求失败（HTTP ' + response.status + '）');
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    const timestamp = new Date().toISOString().replaceAll(':','-');
    link.download = 'Colophon-文献分享包-' + timestamp + '.colophon.json';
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

async function runShareImport(path, token){
  if(!path || importView.importing || shareView.busy) return;
  const browsing = state.modalMode === 'import';
  if(browsing){
    importView.importing = true;
    importView.message = '';
    renderImportModal();
  }else{
    shareView.busy = true;
    shareView.message = '';
    renderShareModal();
  }
  let data;
  try{
    data = await importResponse('/api/share/import', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({path,token})
    });
  }catch(err){
    (browsing ? importView : shareView).message = err.message;
  }finally{
    importView.importing = false;
    shareView.busy = false;
  }
  if(!data){
    renderModal();
  }else if(!token){
    Object.assign(shareView,{mode:'preview',path,preview:data,message:''});
    state.modalMode = 'share';
    renderShareModal();
  }else{
    closeShare();
    toast('分享包已导入：新增 ' + data.added + ' 篇，合并 ' + data.merged + ' 篇，跳过冲突 ' + data.conflicts.length + ' 篇');
    await refreshPapers();
  }
}

let bootPromise = null;

async function boot(){
  if(bootPromise) return bootPromise;
  const attempt = (async function(){
  try{
    PAPERS = await fetchPapers();
    apiOnline = true;
  }catch(err){
    PAPERS = [];
    apiOnline = false;
  }
  if(!PAPERS.length){
    state.paperId = null;
  }
  if(apiOnline){
    await refreshGroups();
    await loadAISettings();
    await restoreConversation();
  }
  if(location.hash === ORGANIZE_HASH && state.workspace === 'search') applyWorkspaceFromLocation(false);
  else renderAll();
  if(!apiOnline){
    toast('连不上本地服务，请确认 run.py 还在运行，然后刷新页面');
  }else confirmWorkspaceStarted();
  })();
  bootPromise = attempt;
  try{
    return await attempt;
  }finally{
    if(bootPromise === attempt) bootPromise = null;
  }
}

export {
  boot,
  esc as escapeHTML,
  flushPendingWrites,
  findGroupDef,
  isPaperDeleted,
  readerTagPickerOptions,
  tagLibraryOptions,
  setTagQuery,
  renderFilterChange as renderTagQueryChange,
  setTagLibrary,
  setReaderTagPicker,
  setUpdateSettings,
  setWriteQueue,
  showSaveFailure,
};

function tagLibraryOptions(){
  return {
    isOnline:() => apiOnline,
    getTagTree:() => ({groups:state.groups, unfiled:state.unfiled}),
    getPaper:itemId => PAPERS.find(paper => paper.id === itemId),
    refreshGroups,
    removeDeletedTags:removeDeletedTagsFromPapers,
    findTagById,
    scheduleSave,
    onStarChanged:() => { state.eval = null; },
  };
}

function readerTagPickerOptions(tagLibraryApi){
  return {
    root:$('#readerSide'),
    getTagTree:() => ({groups:state.groups, unfiled:state.unfiled}),
    findGroupDef,
    escapeHTML:esc,
    getPaper:readerPaper,
    isOnline:() => apiOnline,
    createGroup:(name, color) => tagLibraryApi.createGroup(name, color),
    persistTag:(itemId, name, options) => tagLibraryApi.writePaperTag(itemId, name, options),
    renderSide:renderReaderSide,
    renderLibrary:() => {
      renderAll();
      if(state.readerOpen) renderReaderSide();
    },
    showError:message => toast(esc(message)),
    toggleStar:itemId => tagLibraryApi.toggleStar(itemId),
    openLibrary:() => {
      closeReader();
      openSettings('tags');
    },
  };
}
