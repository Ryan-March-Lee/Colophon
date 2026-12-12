import * as Retrieval from '../../retrieval.mjs';
import {tagColor} from '../../library/tag-color.mjs';
import {transferIcon as importIcon} from '../transfer/icons.mjs';
import {METADATA_FACETS, SCOPE_LABELS as LABEL_STATE_LABELS, labelOf, metadataValues} from './model.mjs';
import {fieldLabel} from '../metadata/fields.mjs';
import {renderSearchField} from '../../ui/search-field.mjs';
import {renderGroupCard, GROUP_PREVIEW_LIMIT} from '../../ui/group-card.mjs';

const ORGANIZE_HASH = '#organize';

export function createSearchWorkspace({library, searchModel, escapeHTML:esc, notify:toast, hooks}) {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const findTagById = library.findTag;
  const state = {
    workspace:'search', queue:'review', filtersOpen:false,
    metadataOpen:{all:false, tagged:false, review:true, untagged:true},
    groupsExpanded:false, expandedGroups:new Set(),
  };
  const listViews = new Map();
  const activeScope = () => state.workspace === 'organize' ? state.queue : searchModel.collectionScope();
  const isStarredView = () => activeScope() === 'all' && searchModel.terms(Retrieval.STAR_GROUP).length > 0;

  function tagSelection(id){
    return searchModel.tagQuery.selection(id);
  }

  function groupEval(id){
    return searchModel.groupResult(id);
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

  /* ============================================================
     渲染：列表
     ============================================================ */
  function renderYearOptions(){
    const draft = searchModel.yearDraft();
    const chips = searchModel.terms(Retrieval.YEAR_GROUP).filter(Number.isInteger).map(y =>
      '<button class="filter-option" data-act="year-remove" data-year="' + y + '" aria-label="移除单年 ' + y + '" title="移除单年 ' + y + '">' + y + '<span aria-hidden="true">×</span></button>').join('');
    const rangeForm = '<span class="year-form" role="group" aria-label="年份区间">' +
      yearInput('yearFrom','起年','起始年份') + '<span class="year-dash">–</span>' + yearInput('yearTo','止年','结束年份') + '</span>';
    const singleForm = draft.adding ? '<span class="year-form">' + yearInput('yearSingle','单年','输入单年') +
      '<button class="btn tiny" data-act="year-single-confirm">确定</button></span>' :
      '<button id="yearSingleAdd" class="btn tiny" data-act="year-single-add">＋ 添加单年</button>';
    return '<span class="attr-label">年份</span>' + rangeForm +
      '<div class="year-singles" role="group" aria-label="单年筛选">' +
      (chips ? '<div class="year-chips">' + chips + '</div>' : '') + singleForm + '</div>' +
      '<label class="filter-check"><input id="yearIncludeUnknown" type="checkbox"' + (searchModel.includesUnknown() ? ' checked' : '') + '>包含未知年份</label>';
  }

  function yearInput(id,placeholder,label){
    return '<input id="' + id + '" type="text" inputmode="numeric" autocomplete="off" placeholder="' + placeholder +
      '" aria-label="' + label + '" value="' + esc(searchModel.yearDraft()[id]) + '">';
  }

  function renderMetadataFilters(){
    return '<div class="metadata-filters" role="group" aria-label="元数据检索">' + METADATA_FACETS.slice(1).map(function(f){
      const id = '@' + f.key;
      const inputId = 'metadataSearch-' + f.key;
      const listId = 'metadataList-' + f.key;
      const group = groupEval(id);
      const options = group.options.filter(o => !o.selected).map(o =>
        '<option value="' + esc(o.term) + '">' + esc(o.term) + ' · ' + o.count + '</option>').join('');
      const selected = searchModel.terms(id).map(value =>
        '<button class="filter-option" data-act="metadata-toggle" data-group="' + id + '" data-value="' + esc(value) + '" aria-pressed="true" title="移除' + f.label + '条件">' + esc(value) + ' ×</button>').join('');
      return '<div class="metadata-filter" data-group="' + id + '"><input id="' + inputId + '" type="search" list="' + listId +
        '" data-metadata-search="' + id + '" autocomplete="off" placeholder="检索' + f.label + '" aria-label="检索' + f.label +
        '" value="' + esc(searchModel.metadataDraft(id)) + '">' +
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

  function orderedTagGroups(){
    const {groups, unfiled} = library.getTagTree();
    const regular = groups.filter(group => group.tags.length);
    return unfiled.length ? [...regular, {id:Retrieval.UNFILED, name:'未分组', tags:unfiled}] : regular;
  }

  function renderTagGroup(def){
    const result = groupEval(def.id);
    const counts = new Map((result?.options || []).map(option => [option.key, option.count]));
    return renderGroupCard({
      group:{...def, color:tagColor(def), foot:result ? result.foot : ''},
      layout:'compact', countMode:'contextual',
      expanded:state.expandedGroups.has(def.id),
      selectionFor:tagSelection,
      countFor:id => counts.get(id) || 0,
      showExclude:true,
      includeIdPrefix:'tag-toggle-', excludeIdPrefix:'tag-exclude-',
    });
  }

  // Entry selections become visible destination anchors before the handoff is
  // measured. Expansion is persistent workspace state, not a temporary animation
  // flag, so the selected options remain discoverable after the chips land.
  function revealTags(ids){
    const selected = new Set(Array.isArray(ids) ? ids : []);
    if(!selected.size) return [];
    const groups = orderedTagGroups();
    const regular = groups.filter(group => group.id !== Retrieval.UNFILED);
    if(regular.slice(GROUP_PREVIEW_LIMIT).some(group => group.tags.some(tag => selected.has(tag.id)))) state.groupsExpanded = true;
    const revealed = [];
    for(const group of groups){
      if(!group.tags.some(tag => selected.has(tag.id))) continue;
      state.expandedGroups.add(group.id);
      revealed.push(group.id);
    }
    return revealed;
  }

  function scrollTagIntoView(id){
    const option = $('#filterzone')?.querySelector('[data-shared="tag"][data-shared-id="' + CSS.escape(id) + '"]');
    option?.scrollIntoView({block:'nearest', inline:'nearest'});
    return Boolean(option);
  }

  function renderGroups(tagGroups = orderedTagGroups()){
    const el = $('#filterzone');
    const active = document.activeElement;
    const inputId = active && (active.dataset.metadataSearch || /^year(From|To|Single|IncludeUnknown)$/.test(active.id)) ? active.id : null;
    const caret = inputId && active.selectionStart !== null ? [active.selectionStart,active.selectionEnd] : null;
    const previous = $('#advancedFilters');
    if(previous) state.metadataOpen[previous.dataset.workspace] = previous.open;
    const scope = activeScope();
    const metadata = '<details class="advanced-filters" id="advancedFilters" data-workspace="' + scope + '"' + (state.metadataOpen[scope] ? ' open' : '') + '><summary>元数据筛选</summary>' +
      '<div class="year-controls" data-group="@year" role="group" aria-label="年份筛选">' + renderYearOptions() + '</div>' + renderMetadataFilters() + '</details>';
    el.innerHTML = state.workspace === 'organize' ? metadata : renderSearchGroups(metadata, tagGroups);
    if(inputId){
      const input = document.getElementById(inputId);
      if(input){
        input.focus({preventScroll:true});
        if(caret) input.setSelectionRange(caret[0],caret[1]);
      }
    }
  }

  function renderSearchGroups(metadata, tagGroups){
    const tags = searchModel.tagQuery.get();
    const regular = tagGroups.filter(group => group.id !== Retrieval.UNFILED);
    const unfiled = tagGroups.find(group => group.id === Retrieval.UNFILED);
    const limit = GROUP_PREVIEW_LIMIT;
    const visibleRegular = state.groupsExpanded ? regular : regular.slice(0,limit);
    const hiddenN = Math.max(0,regular.length-visibleRegular.length);
    const visible = unfiled ? [...visibleRegular, unfiled] : visibleRegular;
    return metadata + '<div class="tag-search-bar"><h3>标签筛选</h3>' +
      '<div class="tag-join" role="group" aria-label="标签组合逻辑">' +
        '<button id="tagJoinAnd" data-act="tag-join" data-op="and" aria-pressed="' + (tags.op === 'and') + '">AND</button><button id="tagJoinOr" data-act="tag-join" data-op="or" aria-pressed="' + (tags.op === 'or') + '">OR</button></div>' +
        renderStarFilter() +
        (tags.exclude.length ? '<span class="tag-excluded">排除 ' + tags.exclude.length + '</span>' : '') + '</div>' +
       (visible.length ? '<div class="group-grid">' + visible.map(renderTagGroup).join('') + '</div>' : '<div class="group-empty"><span>暂无标签分组</span><button class="btn tiny" data-act="new-group">＋ 新建分组</button></div>') +
      (regular.length > limit ? '<div class="group-overflow"><button id="groupsExpand" data-act="groups-expand" aria-expanded="' + state.groupsExpanded + '">' + (hiddenN ? '更多组 ' + hiddenN : '收起分组') + '</button></div>' : '');
  }

  function queuePapers(queue){
    return searchModel.papersIn(queue);
  }

  function defaultQueue(){
    if(!queuePapers('review').length && queuePapers('untagged').length) return 'untagged';
    return 'review';
  }

  function renderOrganizeButton(){
    const button = $('.organize-btn');
    const badge = $('#organizeCount');
    const counts = searchModel.pendingCounts();
    const organizing = state.workspace === 'organize';
    $('.organize-label',button).textContent = organizing ? '返回检索' : '文献整理';
    const show = !organizing && counts.total > 0;
    badge.hidden = !show;
    badge.textContent = show ? (counts.total > 99 ? '99+' : String(counts.total)) : '';
    badge.setAttribute('aria-hidden',String(!show));
    const detail = counts.total ? '，' + counts.total + ' 篇待处理，其中 ' + counts.review + ' 篇待补全、' + counts.untagged + ' 篇未打标' : '';
    const label = (organizing ? '返回检索' : '文献整理') + detail;
    button.setAttribute('aria-label',label);
    button.title = label;
    const papers = library.getPapers();
    const starred = papers.filter(paper => paper.starred).length;
    const tagTree = library.getTagTree();
    const topics = tagTree.groups.reduce((sum, group) => sum + group.tags.length, 0) + tagTree.unfiled.length;
    const setText = (selector, value) => { const element = $(selector); if(element) element.textContent = String(value); };
    setText('#railPaperCount', papers.length);
    setText('#navLibraryCount', papers.length);
    setText('#railTaggedCount', papers.length - counts.total);
    setText('#railStarCount', starred);
    setText('#railPendingCount', counts.total);
    setText('#railTagCount', topics);
    setText('#sidebarTitle', organizing ? '筛选队列' : '筛选文献');
    const current = organizing ? 'organize' : isStarredView() ? 'starred' : activeScope() === 'tagged' ? 'tagged' : 'library';
    for(const item of $$('.library-nav-item')){
      const selected = item.id === 'rail-' + current;
      item.classList.toggle('is-current',selected);
      if(selected) item.setAttribute('aria-current','page');
      else item.removeAttribute('aria-current');
    }
  }

  function renderQueueHeader(){
    const evaluation = searchModel.counts();
    $('#queueCount').textContent = evaluation.count + ' / ' + evaluation.total + ' 篇';
    filterToggle()?.setAttribute('aria-expanded', String(state.filtersOpen));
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
    const batch = hooks.getBatchProgress();
    $('#queueActions').innerHTML = batch
      ? '<span class="batch-progress" id="batchProgress" role="status">补全中 ' + batch.done + '/' + batch.total + '</span>'
      : '<button class="btn primary" data-act="fetch-all" title="补全整个待补全队列，不受搜索和筛选限制"' + (count ? '' : ' disabled') + '>补全全部 · ' + count + ' 篇</button>';
  }

  function updateBatchProgress(batch){
    if(state.workspace !== 'organize' || state.queue !== 'review') return;
    if(!batch){ renderQueueHeader(); return; }
    const indicator = $('#batchProgress');
    if(indicator) indicator.textContent = '补全中 ' + batch.done + '/' + batch.total;
  }

  function renderRescueButton(fix){
    const label = fix.action === 'include-unknown' ? '勾选「包含未知年份」' : '去掉「' + termLabel(fix.kind,fix.term) + '」';
    const text = fix.action === 'remove-tag' ? '去掉标签「' + termLabel(fix.kind,fix.term || fix.key) + '」' : label;
    return '<button class="relax-row" data-act="apply-rescue" data-kind="' + fix.action + '" data-field="' + (fix.field || '') + '" data-group="' + esc(fix.group_id) + '" data-key="' + esc(fix.key) + '"><span>' + esc(text) + '</span><b>能救回 ' + fix.rescued + ' 篇</b></button>';
  }

  function renderSearchHeader(ps){
    const evaluation = searchModel.counts();
    const title = isStarredView() ? '星标文献' : activeScope() === 'tagged' ? '已归类文献' : '全部文献';
    const total = isStarredView() ? library.getPapers().filter(p => p.starred).length : evaluation.total;
    const count = ps.length === total ? '共 ' + total + ' 篇' : ps.length + ' / ' + total + ' 篇';
    $('#searchHeader').innerHTML = '<div class="countrow collection-toolbar"><div class="results-title">' +
      '<h1 id="resultsTitle" tabindex="-1">' + title + '</h1><span class="count" aria-live="polite">' + count + '</span></div>' +
      '<div class="countacts"><button class="btn filter-toggle" id="filterToggle" data-act="open-filters" aria-controls="sidebar" aria-expanded="' + state.filtersOpen + '">筛选</button><select class="sel" id="sort" aria-label="排序"><option value="year-desc"' + (searchModel.getSort() === 'year-desc' ? ' selected' : '') + '>年份 新→旧</option>' +
      '<option value="year-asc"' + (searchModel.getSort() === 'year-asc' ? ' selected' : '') + '>年份 旧→新</option></select></div></div>';
  }

  function browseCollection(scope, starred = false){
    if(state.filtersOpen) setFiltersOpen(false, false);
    if(state.workspace === 'organize'){
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(null, '', url);
      applyWorkspaceFromLocation(false);
    }
    searchModel.setScope(scope);
    searchModel.clear();
    if(starred) searchModel.setStar(true);
    $('#search').value = '';
    $('#papers').scrollTop = 0;
    hooks.onFilterChange();
    focusWorkspaceTitle();
  }

  function metadataLink(key,value){
    const id = '@' + key;
    const terms = searchModel.terms(id);
    const term = Retrieval.termKey(Retrieval.META,value);
    const isYear = key === 'year';
    const on = isYear ? terms.includes(Number(value)) : terms.some(t => Retrieval.termKey(Retrieval.META,t) === term);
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

  function renderList(ps, tagGroups){
    const el = $('#papers');
    const organizing = state.workspace === 'organize';
    const scroll = el.scrollTop;
    const expanded = new Set($$('.paper-meta-more[open]',el).map(x => x.closest('.paper').dataset.id));
    const reconnectFocused = document.activeElement.matches('#papers [data-act="reconnect"]');
    if(!ps.length){
      if(!library.isOnline()) el.innerHTML = '<div class="empty"><div class="em">○</div><p>连不上本地服务</p><div style="font-size:11px;color:var(--muted-2);line-height:1.7;margin-bottom:12px">确认 run.py 还在运行，然后点下面重试。</div><button class="btn" data-act="reconnect">重试连接</button></div>';
      else if(organizing){
        if(searchModel.counts().total){
          el.innerHTML = '<div class="empty"><p>没有符合这些条件的文献</p><button class="btn tiny" data-act="reset-all">清除搜索与筛选</button></div>';
        }else{
          const otherQueue = state.queue === 'review' ? 'untagged' : 'review';
          const nextCount = queuePapers(otherQueue).length;
          const next = nextCount
            ? '<button class="btn" data-act="switch-queue" data-queue="' + otherQueue + '">查看' + LABEL_STATE_LABELS[otherQueue] + ' · ' + nextCount + ' 篇</button>'
            : library.getPapers().length
              ? '<p>全部文献已补全并打标</p><button class="btn primary" data-act="toggle-workspace">返回检索</button>'
              : '<p>书库还是空的</p><button class="btn primary" data-act="import">导入文献</button>';
          el.innerHTML = '<div class="empty queue-complete">' + next + '</div>';
        }
      }
      else if(isStarredView() && !library.getPapers().some(p => p.starred)){
        el.innerHTML = '<div class="empty"><p>还没有星标文献</p><div>点击文献旁的星形图标，方便下次查找。</div><button class="btn" data-act="rail-library">浏览全部文献</button></div>';
      }
      else if(!searchModel.counts().total){
        const pending = searchModel.pendingCounts();
        if(library.getPapers().length && !pending.total){
          el.innerHTML = '<div class="empty"><p>还没有已打标的文献</p></div>';
        }else if(library.getPapers().length){
          el.innerHTML = hooks.isImportNoticeVisible()
            ? '<div class="empty"><p>整理完成后，文献会出现在这里</p></div>'
            : '<div class="empty"><p>书库还有 ' + pending.total + ' 篇待整理</p><div class="empty-actions"><button class="btn primary" data-act="toggle-workspace">开始整理</button><button class="btn" data-act="import">继续导入</button></div></div>';
        }else{
          el.innerHTML = '<div class="empty"><p>书库还是空的</p><button class="btn primary" data-act="import">导入文献</button></div>';
        }
      }
      else {
        const fixes = searchModel.rescue();
        const suggestions = fixes.map(renderRescueButton).join('');
        el.innerHTML = '<div class="empty"><div class="em">○</div><p>没有符合这些条件的文献</p>' + suggestions + '<button class="btn tiny" data-act="reset-all">清除搜索与筛选</button></div>';
      }
      el.scrollTop = 0;
      if(reconnectFocused){
        const retry = $('[data-act="reconnect"]',el);
        if(retry) retry.focus({preventScroll:true});
        else focusWorkspaceTitle();
      }
      return;
    }
    if(reconnectFocused) focusWorkspaceTitle();
    const topics = new Map();
    for(const group of tagGroups){
      const color = tagColor(group);
      for(const tag of group.tags) topics.set(tag.id,{group:group.id,color,rank:topics.size});
    }
    const selected = hooks.selectedId();
    const metaBusy = hooks.getMetadataBusy();
    el.innerHTML = ps.map(function(p){
      const paperTags = (p.tags.topic || []).map(function(name,i){
        const id = p.topicIds?.[i];
        return {name,id,hit:topics.get(id)};
      });
      paperTags.sort(function(a,b){
        const rank = (a.hit?.rank ?? topics.size) - (b.hit?.rank ?? topics.size);
        if(rank || a.name === b.name) return rank;
        return a.name < b.name ? -1 : 1;
      });
      const tags = paperTags.map(function({name,id,hit}){
        if(organizing || !hit) return '<span class="tag" style="--c:' + esc(hit?.color || 'var(--c-topic)') + '">' + esc(name) + '</span>';
        return '<button class="tag" style="--c:' + esc(hit.color) + '" data-act="tag-toggle" data-group="' + esc(hit.group) + '" data-id="' + esc(id) +
          '" aria-pressed="' + Boolean(tagSelection(id)) + '" data-selection="' + tagSelection(id) + '">' + esc(name) + '</button>';
      }).join('');
      const current = p.id === selected;
      const id = esc(p.id);
      const review = organizing && state.queue === 'review';
      const missing = (p.missing || []).map(fieldLabel);
      const missingHint = review ? '<p class="queue-missing">' +
        (missing.length ? '缺：' + missing.map(esc).join(' · ') : '元数据已齐全，等待你核对') + '</p>' : '';
      const readerAction = organizing && !review ? 'tag-paper' : 'open-pdf';
      const readerLabel = p.hasFile ? '打开 PDF' : '补 PDF';
      const reviewActions = review ? '<div class="paper-tools queue-paper-tools">' +
        '<button class="btn" data-act="fetch-meta" data-id="' + id + '"' + (metaBusy ? ' disabled' : '') + '>' +
        (metaBusy === p.id ? '抓取中…' : '抓取元数据') + '</button>' +
        '<button class="btn" data-act="edit-meta" data-id="' + id + '" aria-haspopup="dialog">手动补全</button></div>' : '';
      return '<article class="paper' + (current ? ' on' : '') + '" data-id="' + id + '">' +
         '<div class="paper-content">' +
           '<h2 class="ptitle"><button data-act="select" data-id="' + id + '" aria-controls="detail" aria-expanded="' + current + '" title="' + esc(p.title) + '"><span>' + esc(p.title) + '</span></button></h2>' +
           renderPaperMetadata(p) + missingHint +
          (tags ? '<div class="ptags" aria-label="内容标签">' + tags + '</div>' : '') +
         '</div>' +
         '<div class="paper-actions">' +
            '<button class="paper-star" data-act="paper-star" data-id="' + id + '" aria-pressed="' + Boolean(p.starred) + '" title="' + (p.starred ? '取消星标' : '添加星标') + '" aria-label="星标 ' + esc(p.title) + '">' +
              '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/></svg></button>' +
            '<div class="paper-tools paper-primary-tools">' +
               '<button class="btn primary pdf-btn" data-act="' + readerAction + '" data-id="' + id + '">' + readerLabel + '</button>' +
              '<button class="btn" data-act="copy-cite" data-id="' + id + '">复制引用</button>' +
              '<button class="btn delete-paper-action delete-paper-trigger" data-act="delete-paper" data-id="' + id + '" aria-haspopup="dialog">删除文献</button>' +
            '</div>' +
             reviewActions +
         '</div></article>';
    }).join('');
    $$('.paper-meta-more',el).forEach(x => { x.open = expanded.has(x.closest('.paper').dataset.id); });
    hooks.onListRendered();
    el.scrollTop = scroll;
  }

  function toggleTerm(groupId, term){
    searchModel.toggleTerm(groupId, term);
    renderFilterChange();
  }

  function toggleYear(year){
    if(Number.isInteger(year)) toggleTerm(Retrieval.YEAR_GROUP,year);
  }

  function renderFilterChange(focusId){
    hooks.onFilterChange();
    if(focusId) document.getElementById(focusId)?.focus({preventScroll:true});
  }

  function updateYearRange(){
    if(searchModel.updateRange()) renderFilterChange();
  }

  function confirmSingleYear(){
    if(!searchModel.addSingleYear()){ toast('请输入 0 到 9999 之间的整数年份'); $('#yearSingle').focus(); return; }
    renderFilterChange('yearSingle');
  }

  function removeSingleYear(year){
    searchModel.removeSingleYear(year);
    renderFilterChange(searchModel.yearDraft().adding ? 'yearSingle' : 'yearSingleAdd');
  }

  function addMetadataSelection(input){
    if(searchModel.addMetadata(input.dataset.metadataSearch, input.value)) renderFilterChange();
  }

  function clearAll(){
    searchModel.clear();
    $('#search').value = '';
    renderFilterChange();
  }

  function filterToggle(){
    return $(state.workspace === 'organize' ? '#organizeFilterToggle' : '#filterToggle');
  }

  function setFiltersOpen(open, restoreFocus = true){
    state.filtersOpen = open;
    $('#app').classList.toggle('show-filters',open);
    $('.filter-backdrop').hidden = !open;
    filterToggle()?.setAttribute('aria-expanded',String(open));
    hooks.onFiltersToggle();
    if(open) $('.rail-close').focus({preventScroll:true});
    else if(restoreFocus) filterToggle()?.focus({preventScroll:true});
  }

  function focusWorkspaceTitle(){
    $(state.workspace === 'organize' ? '#organizeTitle' : '#resultsTitle')?.focus({preventScroll:true});
  }

  function rememberView(){
    listViews.set(activeScope(), {
      listScroll:$('#papers').scrollTop, sidebarScroll:$('#filterzone').scrollTop,
      expanded:new Set($$('#papers .paper-meta-more[open]').map(el => el.closest('.paper').dataset.id)),
    });
  }

  function renderNewScope(){
    const list = $('#papers');
    const scope = activeScope();
    searchModel.setScope(scope);
    $('#search').value = searchModel.getQuery();
    list.replaceChildren();
    hooks.onScopeChange();
    const saved = listViews.get(scope);
    $$('.paper-meta-more',list).forEach(el => { el.open = Boolean(saved?.expanded.has(el.closest('.paper').dataset.id)); });
    list.scrollTop = saved?.listScroll ?? 0;
    $('#filterzone').scrollTop = saved?.sidebarScroll ?? 0;
  }

  function applyWorkspaceFromLocation(focus = true){
    const organizing = location.hash === ORGANIZE_HASH;
    const workspace = organizing ? 'organize' : 'search';
    if(state.workspace === workspace) return false;

    const list = $('#papers');
    const search = $('#search');
    rememberView();
    hooks.beforeWorkspaceChange();
    if(organizing){
      const savedQueue = history.state?.organizeQueue;
      state.queue = savedQueue === 'review' || savedQueue === 'untagged' ? savedQueue : defaultQueue();
    }
    setFiltersOpen(false,false);
    state.workspace = workspace;
    $('#app').classList.toggle('organizing',organizing);
    search.placeholder = organizing ? '搜索当前队列' : '搜索文献';
    search.setAttribute('aria-label', search.placeholder);
    $('#searchHeader').hidden = organizing;
    $('#organizeHeader').hidden = !organizing;
    $('.organize-label').textContent = organizing ? '返回检索' : '文献整理';
    if(organizing){
      list.setAttribute('role','tabpanel');
      list.setAttribute('tabindex','0');
    }else{
      list.removeAttribute('role');
      list.removeAttribute('tabindex');
      list.setAttribute('aria-labelledby','resultsTitle');
    }
    renderNewScope();
    hooks.afterWorkspaceChange?.(organizing);
    if(focus && !hooks.isModalOpen()) focusWorkspaceTitle();
    return true;
  }

  function openOrganize(){
    if(state.workspace === 'organize') return;
    history.pushState({organizeFromSearch:true, organizeQueue:defaultQueue()},'',ORGANIZE_HASH);
    applyWorkspaceFromLocation();
  }

  function switchQueue(queue){
    if(state.workspace !== 'organize') return;
    if(state.queue !== queue){
      rememberView();
      hooks.beforeQueueChange();
      state.queue = queue;
      history.replaceState({...history.state, organizeQueue:queue},'');
      renderNewScope();
    }
    $('#queue-' + queue)?.focus({preventScroll:true});
  }

  window.addEventListener('popstate', () => applyWorkspaceFromLocation());
  window.addEventListener('hashchange', () => applyWorkspaceFromLocation());

  function handleClick(e){
    const el = e.target.closest('[data-act]');
    if(!el) return;
    const act = el.dataset.act;
    if(act === 'toggle-workspace' && hooks.isEntryActive?.()){
      hooks.onEntryOrganize?.();
      e.stopPropagation();
      return;
    }
    if(act === 'toggle-workspace'){
      if(state.workspace === 'search') openOrganize();
      else if(history.state?.organizeFromSearch) history.back();
      else{
        const url = new URL(location.href);
        url.hash = '';
        history.replaceState(null,'',url);
        applyWorkspaceFromLocation();
      }
    }
    else if(act === 'switch-queue'){ switchQueue(el.dataset.queue); }
    else if(act === 'rail-library'){ browseCollection('all'); }
    else if(act === 'rail-tagged'){ browseCollection('tagged'); }
    else if(act === 'rail-starred'){ browseCollection('all',true); }
    else if(act === 'rail-organize'){
      if(state.filtersOpen) setFiltersOpen(false,false);
      if(state.workspace === 'organize') focusWorkspaceTitle();
      else openOrganize();
    }
    else if(act === 'paper-star'){
      const index = $$('.paper-star').indexOf(el);
      hooks.toggleStar(el.dataset.id);
      hooks.onScopeChange();
      const stars = $$('.paper-star');
      if(stars.length) stars[Math.min(index,stars.length - 1)].focus({preventScroll:true});
      else focusWorkspaceTitle();
    }
    else if(act === 'reconnect' && el.closest('#papers')){ hooks.reconnect(); }
    else if(act === 'new-group' && el.closest('#filterzone')){ hooks.createGroup(el); }
    else if(act === 'fetch-all'){ hooks.fetchAllMissing(); }
    else if(act === 'fetch-meta' && el.closest('#papers')){ hooks.fetchMetadata(el.dataset.id); }
    else if(act === 'edit-meta' && el.closest('#papers')){ hooks.editMetadata(el.dataset.id, el); }
    else if(act === 'open-filters'){ setFiltersOpen(true); }
    else if(act === 'close-filters'){ setFiltersOpen(false); }
    else if(act === 'year-toggle'){
      toggleYear(Number(el.dataset.year));
    }
    else if(act === 'metadata-toggle'){
      toggleTerm(el.dataset.group,el.dataset.value);
    }
    else if(act === 'apply-rescue'){
      searchModel.applyRescue(el.dataset);
      renderFilterChange();
    }
    else if(act === 'group-expand'){
      const id = el.dataset.group;
      if(state.expandedGroups.has(id)) state.expandedGroups.delete(id); else state.expandedGroups.add(id);
      renderGroups();
      $(`.group-card-more[data-group="${CSS.escape(id)}"]`)?.focus();
    }
    else if(act === 'groups-expand'){
      state.groupsExpanded = !state.groupsExpanded;
      renderGroups();
      $('#groupsExpand')?.focus();
    }
    else if(act === 'reset-all'){ clearAll(); }
    else if(act === 'year-single-add'){
      searchModel.setYearDraft('adding', true);
      renderGroups();
      $('#yearSingle').focus();
    }
    else if(act === 'year-single-confirm'){ confirmSingleYear(); }
    else if(act === 'year-remove'){ removeSingleYear(Number(el.dataset.year)); }
    else return;
    e.stopPropagation();
  }

  const root = document.body;
  root.addEventListener('click', handleClick);
  root.addEventListener('change', function(e){
    if(e.target.id === 'yearIncludeUnknown'){
      searchModel.setUnknown(e.target.checked);
      renderFilterChange('yearIncludeUnknown');
      return;
    }
    if(e.target.id === 'starFilter'){
      searchModel.setStar(e.target.checked);
      renderFilterChange('starFilter');
      return;
    }
    if(e.target.dataset.metadataSearch){
      // Choosing a suggestion commits while the input is still focused.
      if(document.activeElement === e.target) addMetadataSelection(e.target);
      return;
    }
    if(e.target.id === 'sort'){
      searchModel.setSort(e.target.value);
      hooks.onScopeChange();
    }
  });
  root.addEventListener('input', function(e){
    if(e.target.dataset.metadataSearch){
      searchModel.setMetadataDraft(e.target.dataset.metadataSearch, e.target.value);
      return;
    }
    if(/^year(From|To|Single)$/.test(e.target.id)){
      searchModel.setYearDraft(e.target.id, e.target.value);
      if(e.target.id !== 'yearSingle' && !e.isComposing) updateYearRange();
      return;
    }
    if(e.target.id === 'search'){
      searchModel.setQuery(e.target.value);
      $('#papers').scrollTop = 0;
      renderFilterChange();
      return;
    }
  });

  root.addEventListener('compositionend', function(e){
    if(e.target.id === 'yearFrom' || e.target.id === 'yearTo'){
      searchModel.setYearDraft(e.target.id, e.target.value);
      updateYearRange();
    }
  });
  function handleKey(e){
    if(e.target.matches('.queue-tabs [role="tab"]')){
      if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
        e.preventDefault();
        const other = state.queue === 'review' ? 'untagged' : 'review';
        switchQueue(e.key === 'Home' ? 'review' : e.key === 'End' ? 'untagged' : other);
        return true;
      }
    }
    if(e.target.dataset.metadataSearch && e.key === 'Enter'){
      if(e.isComposing || e.keyCode === 229) return true;
      addMetadataSelection(e.target);
      return true;
    }
    if(e.target.id === 'yearSingle'){
      if(e.isComposing || e.keyCode === 229) return true;
      if(e.key === 'Enter'){
        e.preventDefault();
        confirmSingleYear();
        return true;
      }
      if(e.key === 'Backspace' && e.target.value === ''){
        const singles = searchModel.terms(Retrieval.YEAR_GROUP).filter(Number.isInteger);
        e.preventDefault();
        if(!e.repeat && singles.length) removeSingleYear(singles[singles.length - 1]);
        return true;
      }
      if(e.key === 'Escape'){
        e.preventDefault();
        searchModel.setYearDraft('adding', false);
        searchModel.setYearDraft('yearSingle', '');
        renderGroups();
        $('#yearSingleAdd').focus();
        return true;
      }
    }
    return false;
  }

  // The topbar field is rendered once. Scope changes and live typing only
  // update its value/placeholder, never replace the focused input instance.
  $('#workspaceSearchSlot').innerHTML = renderSearchField({id:'search', placeholder:'搜索文献', shortcut:true});

  searchModel.tagQuery.bindEvents($('#app'), {onChange:renderFilterChange});

  return Object.freeze({
    render(papers) {
      renderOrganizeButton();
      const tagGroups = orderedTagGroups();
      if (state.workspace === 'organize') renderQueueHeader();
      else renderSearchHeader(papers);
      renderGroups(tagGroups);
      renderList(papers, tagGroups);
    },
    updateBatchProgress, applyWorkspaceFromLocation, openOrganize, focusWorkspaceTitle, handleKey, setFiltersOpen,
    revealTags, scrollTagIntoView,
    syncTopbar() { renderOrganizeButton(); $('#search').value = searchModel.getQuery(); },
    focusSearch:() => $('#search').focus(),
    isOrganizing:() => state.workspace === 'organize',
    readerAction:() => activeScope() === 'untagged' ? 'tag-paper' : 'open-pdf',
    filtersOpen:() => state.filtersOpen,
  });
}
