import {evaluate, UNFILED} from '../../retrieval.mjs';
import {tagColor} from '../../library/tag-color.mjs';
import {createEntryState, resolveInitialDestination, validTagIds} from './entry-state.mjs';
import {renderSearchField} from '../../ui/search-field.mjs';
import {renderGroupCard} from '../../ui/group-card.mjs';
import {renderTagChip} from '../../ui/tag-chip.mjs';
import {
  startSharedTransition, finishSharedTransition, captureSharedRects, pairGroupTransitions, pairTagTransitions,
  GROUP_CARD_SELECTOR, TAG_SELECTOR, TAG_CHIP_SELECTOR,
} from '../../ui/shared-transition.mjs';

const MODE_COPY = {
  incompatible:{eyebrow:'版本不匹配', title:'本地服务版本与页面不匹配', description:'请重启 Colophon 或刷新页面后重试。'},
  offline:{eyebrow:'连接中断', title:'暂时连不上本地服务', description:'请确认 Colophon 的本地服务仍在运行，再重新连接。'},
  import:{eyebrow:'开始使用', title:'把文献带进 Colophon', description:'书库还是空的。先导入 PDF 或分享包，再开始检索与整理。'},
  organize:{eyebrow:'整理书库', title:'为文献添上第一个标签', description:'补全信息、添加标签，就能按主题查找文献。也可以先打开书库，浏览已导入的内容。'},
  search:{eyebrow:'LIBRARY SEARCH', title:'文献检索', description:'关键词与主题标签可以组合使用，所有条件同时满足。'},
};
const PAGE_SIZE = 80;

// Absolute counts over all tagged papers, matching the homepage rather than /api/tags' whole-library count.
export function entryTagData(tagTree, papers) {
  const taggedPapers = papers.filter(paper => !paper.needsReview && (paper.topicIds?.length || paper.tags?.topic?.length));
  const counts = new Map();
  for (const paper of taggedPapers) {
    for (const id of new Set(paper.topicIds || [])) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const groups = tagTree.groups.map(group => ({
    ...group,
    tags:group.tags.map(tag => ({...tag, count:counts.get(tag.id) || 0})),
  })).filter(group => group.tags.length);
  if (tagTree.unfiled.length) groups.push({id:UNFILED, name:'未分组', tags:tagTree.unfiled.map(tag => ({...tag, count:counts.get(tag.id) || 0}))});
  return {groups, taggedPapers, taggedCount:taggedPapers.length};
}

export function filterEntryTags(groups, query) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return groups;
  return groups.map(group => ({...group, tags:group.tags.filter(tag => tag.name.toLocaleLowerCase().includes(needle))}))
    .filter(group => group.tags.length);
}

// The handoff is choreographed on the live DOM rather than on View Transition
// snapshots: snapshots put the whole entry and the whole workspace on screen at
// the same time, which double-exposes text and blurs the motion. Only a
// display-only field and GroupCard shells cross views; the real forms and cards
// keep their identities.
function transitionPieces(entryRoot, viewDocument) {
  const find = (root, selector) => {
    try { return root?.querySelector?.(selector) || null; } catch (error) { return null; }
  };
  return {
    entrySurface:find(entryRoot, '.search-entry'),
    entrySearch:find(entryRoot, '[data-shared="search-field"]'),
    entrySubmit:find(entryRoot, '.entry-submit'),
    entryHint:find(entryRoot, '#entryKeywordHint'),
    entryTags:find(entryRoot, '.entry-tags'),
    entryTray:find(entryRoot, '#entryTray'),
    entryHeading:find(entryRoot, '.entry-heading'),
    entryActions:find(entryRoot, '.entry-guidance-actions'),
    workspaceSearch:find(viewDocument, '.topbar .search'),
    workspaceSlot:find(viewDocument, '#workspaceSearchSlot'),
  };
}

function runPiece(animations, element, frames, options) {
  if (typeof element?.animate !== 'function') return null;
  const animation = element.animate(frames, options);
  animations.push(animation);
  return animation;
}

// Two beats, no page swap.
//
//   clear   The heading and hint leave first. Shared elements stay in place
//           until readable text is gone, so their flight never crosses it.
//   morph   The keyword field hands over in the topbar slot without moving;
//           group cards and selected tags lift into the overlay and travel
//           toward their workspace positions. The tag grid leaves on a short
//           exit, then the empty paper sheet fades out; the workspace was
//           rendered underneath before the motion started, so it is revealed
//           around the moving components instead of being swapped in after
//           they land.
//
// The entry is removed while the overlay still carries the components, never
// after its cleanup. This keeps one continuous scene: the workspace surrounds
// the motion, and no source field or entry layout can flash back at the cut.
const CLEAR_MS = 420;
const CONTENT_EXIT_MS = 200;
const REVEAL_MS = 260;
const SHARED_MS = 900;
const SHARED_EASING = 'cubic-bezier(.45,0,.55,1)';
const EXIT_EASING = 'cubic-bezier(.4,0,.2,1)';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function exitChoreography(pieces, secondaryMs = SHARED_MS) {
  const animations = [];
  // Clear readable copy before any shared component starts moving.
  runPiece(animations, pieces.entryHeading, [
    {opacity:1, transform:'translateY(0)'},
    {opacity:0, transform:'translateY(-14px)'},
  ], {duration:CLEAR_MS, easing:'ease-out', fill:'both'});
  runPiece(animations, pieces.entryHint, [{opacity:1}, {opacity:0}],
    {duration:CLEAR_MS, easing:'ease-out', fill:'both'});
  // Unpaired tags and the submit action leave while the shared elements travel.
  runPiece(animations, pieces.entryTags, [
    {opacity:1, transform:'translateX(0)'},
    {opacity:0, transform:'translateX(-96px)'},
  ], {duration:secondaryMs, delay:CLEAR_MS, easing:EXIT_EASING, fill:'both'});
  // Guidance modes (import / organize) have buttons instead of a form; they
  // leave to the left on the same timeline so no mode hard-cuts.
  runPiece(animations, pieces.entryActions, [
    {opacity:1, transform:'translateX(0)'},
    {opacity:0, transform:'translateX(-96px)'},
  ], {duration:secondaryMs, delay:CLEAR_MS, easing:EXIT_EASING, fill:'both'});
  // The keyword field and its submit action stay in the topbar while the page
  // copy clears; the field is handed over in place, so the submit is not slid
  // out with the page content.
  return animations;
}

// The destination is rendered underneath before the motion. The entry leaves
// while the overlay still carries the shared components, so one continuous
// scene remains and no entry layout can flash back. Until the motion settles
// both regions stay inert so a repeated submit or a stray focus cannot land in
// a half-moved page.
export async function transitionEntryToWorkspace({entryRoot, workspaceRoot, hide, viewDocument = {},
  prepareWorkspace, reducedMotion = false} = {}) {
  entryRoot.inert = workspaceRoot.inert = true;
  entryRoot.classList?.add('entry-transitioning');
  workspaceRoot?.classList?.add('entry-transition-target');
  const pieces = transitionPieces(entryRoot, viewDocument);
  const topbarRoot = viewDocument.querySelector?.('.topbar');
  const hasSharedField = Boolean(pieces.entrySearch && pieces.workspaceSearch);
  let fieldHandoff = null;
  let groupTransition = [];
  let tagTransition = [];
  let animations = [];
  let switched = false;
  let prepared = false;
  // Group identities and geometry must come from the painted entry before the
  // workspace's synchronous render replaces the destination. Reduced motion does
  // not need measurements and must not touch the hidden workspace.
  const sourceGroups = reducedMotion ? [] : captureSharedRects(entryRoot, GROUP_CARD_SELECTOR);
  // Capture only the tray's visible chips. TagOptions elsewhere on the entry
  // share the same stable IDs but are not selected-tag transition sources.
  const sourceTags = reducedMotion || !pieces.entryTray ? [] : captureSharedRects(pieces.entryTray, TAG_CHIP_SELECTOR);
  const showWorkspace = () => {
    if (prepared) return;
    prepared = true;
    prepareWorkspace?.();
    if (sourceGroups.length) {
      groupTransition = pairGroupTransitions(sourceGroups,
        captureSharedRects(workspaceRoot, GROUP_CARD_SELECTOR), {extraIds:[UNFILED]});
    }
    if (sourceTags.length) {
      tagTransition = pairTagTransitions(sourceTags, captureSharedRects(workspaceRoot, TAG_SELECTOR));
    }
  };
  const finish = () => {
    if (switched) return;
    switched = true;
    showWorkspace();
    hide();
  };
  try {
    // The guard uses the surface, which exists in every entry mode. A guard on
    // the search row alone would hard-cut the import / organize guidance pages.
    if (typeof pieces.entrySurface?.animate !== 'function') {
      finish();
      return {groupTransition, tagTransition};
    }
    // Reduced motion is a direct handoff. The destination is already rendered;
    // remove the entry and restore interactivity before the caller moves focus.
    if (reducedMotion) {
      finish();
      return {groupTransition, tagTransition};
    }
    // Beat 1: readable entry copy clears while the sheet stays fully opaque.
    // The workspace is already rendered underneath, but it must not show
    // through while the title and hint are still readable.
    showWorkspace();
    const exit = exitChoreography(pieces, hasSharedField ? CONTENT_EXIT_MS : SHARED_MS);
    animations = exit;
    await wait(CLEAR_MS);

    // Beat 2: the shared components lift into the overlay and start moving.
    // The tag grid exits on a short timeline while the flight is under way;
    // once it is gone, the paper sheet fades and reveals the workspace
    // already rendered underneath, instead of swapping pages after landing.
    if (hasSharedField) {
      // The workspace field stays hidden through the clear beat. Make it
      // measurable only now, immediately before the layer hides both real
      // fields and animates the entry field into the workspace topbar.
      topbarRoot?.classList?.add('entry-transition-target');
      // The submit action is not part of the field shell; it must not float
      // over the in-place clone while the field hands over.
      pieces.entrySubmit?.style?.setProperty?.('visibility', 'hidden', 'important');
      // Both real fields are hidden by the layer until its clone lands. The
      // result title, not the transient input, receives focus afterwards.
      // The entry field starts in the combined search panel; the destination
      // field remains in its stable topbar slot.
      fieldHandoff = startSharedTransition({sourceRoot:entryRoot,
        targetRoot:pieces.workspaceSlot || topbarRoot || workspaceRoot,
        duration:SHARED_MS, easing:SHARED_EASING, reducedMotion:false, focusTarget:null,
        groupPairs:groupTransition, tagPairs:tagTransition});
      // Leave only the paper sheet before revealing the workspace: the tag grid
      // finishes its quick exit first, so the list never cross-fades with entry
      // content.
      await wait(CONTENT_EXIT_MS);
      runPiece(animations, entryRoot, [{opacity:1}, {opacity:0}],
        {duration:REVEAL_MS, easing:'ease-out', fill:'both'});
      await wait(REVEAL_MS);
      // Cut now, not at landing: the overlay's completion will restore the real
      // target field afterwards, and a still-mounted entry would flash its own
      // field for a frame before disappearing.
      finish();
      for (const animation of animations) animation.cancel();
      animations = [];
      await Promise.all([
        wait(Math.max(0, SHARED_MS - CONTENT_EXIT_MS - REVEAL_MS)),
        fieldHandoff,
      ]);
    } else {
      // Guidance modes have no shared field to carry the reveal; their action
      // keeps leaving on the exit timeline and the entry cuts once it is done.
      await wait(SHARED_MS);
      finish();
      for (const animation of animations) animation.cancel();
      animations = [];
    }
  } finally {
    await finishSharedTransition();
    for (const animation of animations) animation.cancel();
    pieces.entrySubmit?.style?.removeProperty?.('visibility');
    entryRoot.classList?.remove('entry-transitioning');
    workspaceRoot?.classList?.remove('entry-transition-target');
    topbarRoot?.classList?.remove('entry-transition-target');
    entryRoot.inert = workspaceRoot.inert = false;
  }
  return {groupTransition, tagTransition};
}

export function createSearchEntry({root, library, escapeHTML:esc, hooks = {}}) {
  const draft = createEntryState();
  let active = false;
  let mode = null;
  let data = {groups:[], taggedPapers:[], taggedCount:0};
  let itemCount = 0;
  let filter = '';
  let limit = PAGE_SIZE;
  let submitting = false;
  let transitioning = false;
  let refreshPending = false;
  let destination = {};

  const tagGroups = () => filterEntryTags(data.groups, filter);
  const findTag = id => {
    for (const group of data.groups) {
      const tag = group.tags.find(entry => entry.id === id);
      if (tag) return {group, tag};
    }
    return null;
  };
  const countAll = () => data.groups.reduce((sum, group) => sum + group.tags.length, 0);

  function buildSearchForm() {
    return '<form class="entry-search-form" data-entry-form>' +
      '<div class="entry-query-panel" aria-label="检索条件">' +
        '<div class="entry-query-row entry-keyword-row">' +
          '<label class="entry-query-label" for="entryKeyword">关键词</label>' +
          renderSearchField({variant:'hero', id:'entryKeyword', value:draft.get().q,
            placeholder:'标题、摘要、作者、单位、期刊或笔记', label:'关键词', describedBy:'entryKeywordHint',
            attributes:'data-entry-focus="keyword"'}) +
        '</div>' +
        '<p id="entryKeywordHint" class="entry-keyword-hint">可留空，仅按标签检索；关键词与所选标签需要同时满足。</p>' +
        '<div class="entry-query-row entry-tag-query-row">' +
          '<label class="entry-query-label" for="entryTagFilter">主题标签</label>' +
          '<div class="entry-tag-query-control">' +
            '<div class="entry-tray" id="entryTray" role="group" aria-label="已选包含与排除标签"></div>' +
            '<input id="entryTagFilter" class="entry-tag-filter" data-entry-focus="tag-filter" type="search" autocomplete="off" aria-label="搜索并筛选主题标签" aria-describedby="entryTagHint" placeholder="搜索标签，选中后加入条件" value="' + esc(filter) + '">' +
          '</div>' +
        '</div>' +
        '<p id="entryTagHint" class="entry-tag-hint">包含标签需全部命中；排除标签中命中任一项即排除。</p>' +
      '</div>' +
      '<section class="entry-tags" aria-label="主题索引">' +
        '<div class="entry-section-head"><h2>浏览主题</h2><span class="entry-hint">选择包含；点 − 排除</span></div>' +
        '<div class="entry-tag-scroll" data-entry-scroll><div class="entry-tag-results" id="entryTagResults"></div></div>' +
        '<div class="entry-tag-foot"><span id="entryTagStatus" role="status"></span>' +
          '<button class="btn tiny entry-more" type="button" data-act="entry-more" data-entry-focus="more">显示更多</button></div>' +
      '</section>' +
      '<footer class="entry-submit-bar">' +
        '<div class="entry-match-summary" id="entryMatchSummary" role="status" aria-live="polite" aria-atomic="true"></div>' +
        '<button class="btn entry-clear" type="button" data-act="entry-clear" data-entry-focus="clear">清空条件</button>' +
        '<button class="btn primary entry-submit" type="submit" data-entry-focus="submit">' +
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>检索文献</button>' +
      '</footer>' +
    '</form>';
  }

  function preserveView() {
    const focused = document.activeElement;
    const focusKey = focused?.closest?.('#searchEntry') ? focused.dataset.entryFocus || focused.id : null;
    const keyword = root.querySelector('#entryKeyword');
    const tagFilter = root.querySelector('#entryTagFilter');
    const scroller = root.querySelector('.entry-tag-scroll');
    return {
      focusKey,
      values:{keyword:keyword?.value, filter:tagFilter?.value},
      selection:focused && (focused === keyword || focused === tagFilter) ? [focused.selectionStart, focused.selectionEnd] : null,
      scroll:scroller?.scrollTop || 0,
    };
  }

  function restoreView(saved) {
    const findFocusable = selector => root.querySelector(selector);
    const target = saved.focusKey
      ? findFocusable('[data-entry-focus="' + CSS.escape(saved.focusKey) + '"]') || findFocusable('#' + CSS.escape(saved.focusKey))
      : null;
    if (target) {
      if (saved.values.keyword != null && target.id === 'entryKeyword') target.value = saved.values.keyword;
      if (saved.values.filter != null && target.id === 'entryTagFilter') target.value = saved.values.filter;
      target.focus({preventScroll:true});
      if (saved.selection && typeof target.setSelectionRange === 'function') target.setSelectionRange(...saved.selection);
    }
    const scroller = root.querySelector('.entry-tag-scroll');
    if (scroller) scroller.scrollTop = saved.scroll;
  }

  function renderShell() {
    const copy = MODE_COPY[mode];
    const searchable = mode === 'search';
    const form = searchable ? buildSearchForm() : '';
    root.innerHTML = '<section class="search-entry' + (searchable ? ' is-search' : ' is-guidance') + '" aria-labelledby="entryTitle">' +
      '<header class="entry-heading entry-welcome">' +
        (searchable ?
          '<div class="entry-intro"><p class="entry-eyebrow">' + copy.eyebrow + '</p>' +
            '<h1 id="entryTitle" tabindex="-1" data-entry-focus="title">' + copy.title + '</h1>' +
            '<p class="entry-description">' + copy.description + '</p></div>' +
          '<div class="entry-header-meta"><div class="entry-library-stats"><strong>' + data.taggedCount + '</strong><span>篇已归类文献</span></div></div>' :
          '<div class="entry-guidance"><p class="entry-eyebrow">' + copy.eyebrow + '</p>' +
            '<h1 id="entryTitle" tabindex="-1" data-entry-focus="title">' + copy.title + '</h1>' +
            '<p class="entry-description">' + copy.description + '</p>' +
            '<div class="entry-guidance-actions">' +
              (mode === 'offline' || mode === 'incompatible' ? '<button class="btn primary" type="button" data-act="entry-retry" data-entry-focus="retry">重新连接</button>' :
                mode === 'import' ? '<button class="btn primary" type="button" data-act="entry-import" data-entry-focus="import">导入文献</button>' :
                '<button class="btn primary" type="button" data-act="entry-organize" data-entry-focus="organize">开始整理</button>') +
            '</div></div>') + '</header>' +
      (searchable ? form : '') + '</section>';
  }

  function renderTray() {
    const tray = root.querySelector('#entryTray');
    if (!tray) return;
    const {tagIds, excludeTagIds} = draft.get();
    tray.hidden = !tagIds.length && !excludeTagIds.length;
    const chip = (id, field) => {
      const hit = findTag(id);
      const tag = hit?.tag;
      const excluded = field === 'exclude';
      return renderTagChip({tag:{id, name:tag?.name || id, definition:tag?.definition}, selection:field,
        color:tagColor(hit?.group, tag), action:'entry-remove-tag', className:'entry-selected-tag',
        attributes:'data-entry-focus="remove-' + field + '-' + esc(id) + '"'});
    };
    tray.innerHTML = (tagIds.length ? '<span class="entry-tray-label">包含</span>' + tagIds.map(id => chip(id, 'include')).join('') : '') +
      (excludeTagIds.length ? '<span class="entry-tray-label entry-tray-exclude-label">排除</span>' + excludeTagIds.map(id => chip(id, 'exclude')).join('') : '');
  }

  function renderTagOptions() {
    const container = root.querySelector('#entryTagResults');
    if (!container) return;
    const groups = tagGroups();
    const {tagIds, excludeTagIds} = draft.get();
    const selected = new Set(tagIds);
    const excluded = new Set(excludeTagIds);
    let remaining = limit;
    let total = 0;
    const rendered = groups.map(group => {
      const tags = group.tags.slice(0, remaining);
      remaining -= tags.length;
      total += group.tags.length;
      return {group, tags};
    }).filter(entry => entry.tags.length);
    container.innerHTML = rendered.length ? rendered.map(({group, tags}) => {
      const counts = new Map(group.tags.map(tag => [tag.id, tag.count]));
      return renderGroupCard({
        group:{...group, color:tagColor(group), tags:tags.map(tag => ({...tag, className:'entry-tag-option'}))},
        layout:'wide', countMode:'absolute', expanded:true,
        // The adapter owns the global display quota; filtering only narrows a
        // group's options and never changes its stable identity.
        visibleLimit:tags.length,
        selectionFor:id => excluded.has(id) ? 'exclude' : selected.has(id) ? 'include' : null,
        countFor:id => counts.get(id) || 0,
        showExclude:true, action:'entry-tag', excludeAction:'entry-exclude-tag',
        includeIdPrefix:'entry-tag-', excludeIdPrefix:'entry-exclude-',
      });
    }).join('') : '<p class="entry-no-tags">没有匹配的标签。</p>';
    const status = root.querySelector('#entryTagStatus');
    const more = root.querySelector('.entry-more');
    const shown = rendered.reduce((sum, entry) => sum + entry.tags.length, 0);
    status.textContent = filter.trim() ? '匹配 ' + total + ' 个标签，已显示 ' + shown + ' 个' : '共 ' + countAll() + ' 个标签，已显示 ' + shown + ' 个';
    more.hidden = shown >= total;
  }

  function matchingCount() {
    const {q, tagIds, excludeTagIds} = draft.get();
    return evaluate(data.taggedPapers, {q, tagQuery:{op:'and', include:tagIds, exclude:excludeTagIds}, groups:[]}).count;
  }

  function updateSubmit() {
    const {q, tagIds, excludeTagIds} = draft.get();
    const hasConditions = Boolean(q || tagIds.length || excludeTagIds.length);
    const button = root.querySelector('.entry-submit');
    if (button) button.disabled = submitting || !hasConditions;
    const clear = root.querySelector('.entry-clear');
    if (clear) clear.disabled = submitting || (!hasConditions && !filter.trim());
    const summary = root.querySelector('#entryMatchSummary');
    if (summary) summary.innerHTML = hasConditions
      ? '符合条件 <strong>' + matchingCount() + '</strong> 篇文献'
      : '输入关键词或选择标签，查看匹配数量';
  }

  function syncTagControls(id) {
    const selection = draft.get().excludeTagIds.includes(id) ? 'exclude' : draft.get().tagIds.includes(id) ? 'include' : '';
    const include = root.querySelector('[data-act="entry-tag"][data-id="' + CSS.escape(id) + '"]');
    const exclude = root.querySelector('[data-act="entry-exclude-tag"][data-id="' + CSS.escape(id) + '"]');
    if (include) {
      include.dataset.selection = selection;
      include.setAttribute('aria-pressed', String(selection === 'include'));
    }
    if (exclude) {
      const name = findTag(id)?.tag?.name || id;
      const pressed = selection === 'exclude';
      exclude.setAttribute('aria-pressed', String(pressed));
      exclude.setAttribute('aria-label', (pressed ? '取消排除标签「' : '排除标签「') + name + '」');
      exclude.title = pressed ? '取消排除' : '排除包含此标签的文献';
    }
  }

  function render() {
    if (!active || !mode) return;
    const saved = preserveView();
    renderShell();
    renderTray();
    renderTagOptions();
    updateSubmit();
    restoreView(saved);
    if (!root.contains(document.activeElement)) focusTitle();
  }

  function refresh() {
    if (!active) return;
    // Library reads can settle while the entry cards are being handed off. Do
    // not replace the captured source nodes until the transition has settled.
    if (transitioning) {
      refreshPending = true;
      return;
    }
    const papers = library.getPapers();
    const tagged = entryTagData(library.getTagTree(), papers);
    data = tagged;
    itemCount = papers.length;
    mode = resolveInitialDestination({online:library.isOnline(), ...destination, itemCount, taggedCount:tagged.taggedCount});
    // A background read can finish after boot has already selected the workspace
    // (for example when reconnecting an already-consumed startup). Never render
    // the synthetic workspace destination as an entry mode.
    if (mode === 'workspace') {
      hide();
      return;
    }
    draft.prune(validTagIds(library.getTagTree()));
    render();
  }

  function focusTitle() {
    root.querySelector('#entryTitle')?.focus({preventScroll:true});
  }

  // Only entry modes render here. A workspace destination belongs to app routing.
  function show(next = {}) {
    const papers = library.getPapers();
    const tagged = entryTagData(library.getTagTree(), papers);
    data = tagged;
    itemCount = next.itemCount ?? papers.length;
    destination = {incompatible:next.incompatible, organize:next.organize, startupConsumed:next.startupConsumed};
    mode = resolveInitialDestination({online:next.online ?? library.isOnline(), ...destination, itemCount, taggedCount:next.taggedCount ?? tagged.taggedCount});
    if (mode === 'workspace') {
      mode = null;
      hide();
      return false;
    }
    draft.prune(validTagIds(library.getTagTree()));
    limit = PAGE_SIZE;
    const wasActive = active;
    active = true;
    render();
    if (!wasActive) hooks.onActiveChange?.(true);
    if (!wasActive && !root.contains(document.activeElement)) focusTitle();
    return true;
  }

  function hide() {
    if (!active) return;
    active = false;
    mode = null;
    root.hidden = true;
    root.replaceChildren();
    hooks.onActiveChange?.(false);
  }

  async function enterWorkspace(commit, titleSelector) {
    if (!active || submitting || transitioning) return false;
    submitting = true;
    transitioning = true;
    root.inert = true;
    updateSubmit();
    try {
      hooks.beforeTransition?.();
      await commit?.();
      const viewDocument = root.ownerDocument || document;
      const viewWindow = viewDocument.defaultView || window;
      const workspaceRoot = viewDocument.querySelector('#app');
      await transitionEntryToWorkspace({entryRoot:root, workspaceRoot, hide, viewDocument,
        prepareWorkspace() {
          if (workspaceRoot) workspaceRoot.hidden = false;
          const selected = draft.get();
          hooks.onWorkspacePrepared?.([...selected.tagIds, ...selected.excludeTagIds]);
        },
        // matchMedia lives on Window, not Document; reading it off the document
        // silently made reduced-motion never apply.
        reducedMotion:Boolean(viewWindow.matchMedia?.('(prefers-reduced-motion: reduce)').matches)});
      // Focus is part of the visual handoff; AI history catches up independently.
      viewDocument.querySelector(titleSelector)?.focus({preventScroll:true});
      void hooks.onTransitionComplete?.();
      return true;
    } catch (error) {
      if (active) {
        root.inert = false;
        refresh();
      }
      hooks.onError?.(error);
      return false;
    } finally {
      hooks.afterTransition?.();
      root.inert = false;
      submitting = false;
      transitioning = false;
      if (refreshPending) {
        refreshPending = false;
        if (active) refresh();
      }
      updateSubmit();
    }
  }

  async function submit() {
    if (submitting) return false;
    const payload = draft.submit();
    if (!payload) return false;
    return enterWorkspace(() => hooks.onSubmit?.(payload), '#resultsTitle');
  }

  function enterOrganize() {
    return enterWorkspace(() => hooks.onOrganize?.(), '#organizeTitle');
  }

  function focusKeyword() {
    root.querySelector('#entryKeyword')?.focus({preventScroll:true});
  }

  function handleKey(event) {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !event.target.closest('input, textarea, select, [contenteditable]')) {
      event.preventDefault();
      focusKeyword();
    }
  }

  function handleInput(event) {
    if (!active) return;
    if (event.target.id === 'entryKeyword') {
      draft.setKeyword(event.target.value);
      updateSubmit();
    } else if (event.target.id === 'entryTagFilter') {
      filter = event.target.value;
      limit = PAGE_SIZE;
      // Replace only the result list: never rebuild the input while the user types.
      renderTagOptions();
      updateSubmit();
    }
  }

  function handleEntryKeydown(event) {
    if (!['entryKeyword', 'entryTagFilter'].includes(event.target.id) || event.key !== 'Enter') return;
    // Let the browser confirm IME candidates; only a committed Enter submits.
    if (event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (event.target.id === 'entryKeyword') {
      submit();
      return;
    }
    const query = filter.trim().toLocaleLowerCase();
    if (!query) return;
    const matches = data.groups.flatMap(group => group.tags)
      .filter(tag => tag.name.toLocaleLowerCase().includes(query));
    const exact = matches.find(tag => tag.name.toLocaleLowerCase() === query);
    if (exact || matches.length === 1) {
      draft.addTag((exact || matches[0]).id);
      filter = '';
      limit = PAGE_SIZE;
      event.target.value = '';
      renderTray();
      renderTagOptions();
      updateSubmit();
      event.target.focus({preventScroll:true});
    } else if (matches.length) {
      root.querySelector('#entryTagResults [data-act="entry-tag"]')?.focus({preventScroll:true});
    }
  }

  function handleEntrySubmit(event) {
    if (!event.target.matches('[data-entry-form]')) return;
    event.preventDefault();
    submit();
  }

  root.addEventListener('input', handleInput);
  root.addEventListener('keydown', handleEntryKeydown);
  root.addEventListener('submit', handleEntrySubmit);
  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-act]');
    if (!button || !active || button.disabled) return;
    const act = button.dataset.act;
    if (act === 'entry-import') await hooks.onImport?.(button);
    else if (act === 'entry-organize') await enterOrganize();
    else if (act === 'entry-browse') await enterWorkspace(() => hooks.onBrowse?.(), '#resultsTitle');
    else if (act === 'entry-clear') {
      draft.clear();
      filter = '';
      limit = PAGE_SIZE;
      render();
      focusKeyword();
    }
    else if (act === 'entry-retry') {
      button.disabled = true;
      button.textContent = '正在连接…';
      try { await hooks.onReconnect?.(); } finally { refresh(); }
    } else if (act === 'entry-tag' || act === 'entry-exclude-tag') {
      draft.toggleTag(button.dataset.id, act === 'entry-exclude-tag');
      syncTagControls(button.dataset.id);
      renderTray();
      updateSubmit();
    } else if (act === 'entry-remove-tag') {
      const id = button.dataset.id;
      draft.removeTag(id, button.dataset.field);
      renderTray();
      syncTagControls(id);
      updateSubmit();
      const option = root.querySelector('[data-act="entry-tag"][data-id="' + CSS.escape(id) + '"]');
      if (option) option.focus({preventScroll:true});
      else root.querySelector('#entryTagFilter')?.focus({preventScroll:true});
    } else if (act === 'entry-more') {
      const previousCount = root.querySelectorAll('.entry-tag-option').length;
      limit += PAGE_SIZE;
      renderTagOptions();
      const more = root.querySelector('[data-act="entry-more"]');
      if (!more.hidden) more.focus({preventScroll:true});
      else root.querySelectorAll('.entry-tag-option')[previousCount]?.focus({preventScroll:true});
    } else return;
    event.stopPropagation();
  });

  const topbar = root.ownerDocument?.querySelector?.('.topbar');
  topbar?.addEventListener?.('click', async event => {
    const button = event.target.closest?.('[data-act="entry-browse"]');
    if (!button || !active || button.disabled) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    await enterWorkspace(() => hooks.onBrowse?.(), '#resultsTitle');
  });

  const unsubscribe = library.subscribe(() => refresh());

  return Object.freeze({
    show, hide, refresh, focusTitle, focusKeyword, submit, enterOrganize, handleKey,
    isActive:() => active,
    isTransitioning:() => transitioning,
    mode:() => mode,
    getDraft:draft.get,
    destroy() { unsubscribe(); root.replaceChildren(); },
  });
}
