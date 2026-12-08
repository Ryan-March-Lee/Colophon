import {UNFILED} from '../../retrieval.mjs';
import {tagColor} from '../../library/tag-color.mjs';
import {createEntryState, resolveInitialDestination, validTagIds} from './entry-state.mjs';

const MODE_COPY = {
  incompatible:{eyebrow:'版本不匹配', title:'本地服务版本与页面不匹配', description:'请重启 Colophon 或刷新页面后重试。'},
  offline:{eyebrow:'连接中断', title:'暂时连不上本地服务', description:'请确认 Colophon 的本地服务仍在运行，再重新连接。'},
  import:{eyebrow:'开始使用', title:'把文献带进 Colophon', description:'书库还是空的。先导入 PDF 或分享包，再开始检索与整理。'},
  organize:{eyebrow:'先整理书库', title:'文献已导入，还没有可检索内容', description:'先补全元数据并打上标签。整理完成后，这里会出现标签与关键词检索。'},
  search:{eyebrow:'检索起点', title:'从关心的标签开始', description:'选择一个或多个标签，或输入关键词。多个标签之间按 AND 组合，点标签旁的「−」可排除。'},
};
const PAGE_SIZE = 80;

// Absolute counts over all tagged papers, matching the homepage rather than /api/tags' whole-library count.
export function entryTagData(tagTree, papers) {
  const tagged = papers.filter(paper => !paper.needsReview && (paper.topicIds?.length || paper.tags?.topic?.length));
  const counts = new Map();
  for (const paper of tagged) {
    for (const id of new Set(paper.topicIds || [])) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const groups = tagTree.groups.map(group => ({
    ...group,
    tags:group.tags.map(tag => ({...tag, count:counts.get(tag.id) || 0})),
  })).filter(group => group.tags.length);
  if (tagTree.unfiled.length) groups.push({id:UNFILED, name:'未分组', tags:tagTree.unfiled.map(tag => ({...tag, count:counts.get(tag.id) || 0}))});
  return {groups, taggedCount:tagged.length};
}

export function filterEntryTags(groups, query) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return groups;
  return groups.map(group => ({...group, tags:group.tags.filter(tag => tag.name.toLocaleLowerCase().includes(needle))}))
    .filter(group => group.tags.length);
}

// The handoff is choreographed on the live DOM rather than on View Transition
// snapshots: snapshots put the whole entry and the whole workspace on screen at
// the same time, which double-exposes text and blurs the motion. Moving the
// real pieces keeps one copy of everything and lets the entry dock into the
// topbar by its measured distance.
function transitionPieces(entryRoot, viewDocument) {
  const find = (root, selector) => {
    try { return root?.querySelector?.(selector) || null; } catch (error) { return null; }
  };
  return {
    entrySurface:find(entryRoot, '.search-entry'),
    entrySearch:find(entryRoot, '.entry-keyword-row'),
    entryHint:find(entryRoot, '#entryKeywordHint'),
    entryTags:find(entryRoot, '.entry-tags'),
    entryHeading:find(entryRoot, '.entry-heading'),
    entryActions:find(entryRoot, '.entry-guidance-actions'),
    workspaceSearch:find(viewDocument, '.topbar .search'),
    workspaceTags:find(viewDocument, '#sidebar'),
    workspacePapers:find(viewDocument, '#papers'),
  };
}

// Distance from the entry keyword row to the topbar field, so the row lands
// where the workspace field already sits instead of sliding to a guessed value.
function searchLift(pieces) {
  const from = pieces.entrySearch?.getBoundingClientRect?.();
  const to = pieces.workspaceSearch?.getBoundingClientRect?.();
  if (!from || !to || !from.width || !to.width) return {x:0, y:-220, scale:1};
  return {
    x:to.left - from.left,
    y:to.top - from.top,
    scale:to.width / from.width,
  };
}

function runPiece(animations, element, frames, options) {
  if (typeof element?.animate !== 'function') return null;
  const animation = element.animate(frames, options);
  animations.push(animation);
  return animation;
}

// Two beats joined by an invisible cut, never a cross-fade.
//
//   exit   Everything visible on the entry leaves, in a deliberate order: the
//          heading and hint fade first (so the flying field never crosses
//          readable text), the tag area slides left while fading, and the
//          keyword row flies up and shrinks to land on the topbar field, fading
//          out as it arrives. The entry surface itself stays fully opaque the
//          whole time, so the rendered workspace behind it can never show
//          through and double-expose.
//   cut    The entry is switched off at the moment its own pieces finish
//          leaving, so there is no window where the page is blank paper. Both
//          sides paint the same paper colour, so the switch is invisible.
//   enter  The sidebar slides in from the left, the result list rises from the
//          bottom, and the topbar field fades in where the row just landed.
//          The arrivals start well before the cut while the opaque entry still
//          covers them, so the cut lands on a workspace that is already mostly
//          assembled rather than a bare page.
const EXIT_MS = 300;
const ENTER_MS = 280;
const ENTER_LEAD = 200;
const REDUCED_EXIT_MS = 90;
const REDUCED_ENTER_MS = 110;

function exitChoreography(pieces) {
  const animations = [];
  const ease = 'cubic-bezier(.22,.8,.28,1)';
  const lift = searchLift(pieces);
  // The heading and hint clear first, so the flying field never crosses
  // readable text; every piece ends exactly on the cut.
  runPiece(animations, pieces.entryHeading, [
    {opacity:1, transform:'translateY(0)'},
    {opacity:0, transform:'translateY(-14px)'},
  ], {duration:EXIT_MS - 70, easing:'ease-out', fill:'both'});
  runPiece(animations, pieces.entryHint, [{opacity:1}, {opacity:0}],
    {duration:EXIT_MS - 70, easing:'ease-out', fill:'both'});
  runPiece(animations, pieces.entryTags, [
    {opacity:1, transform:'translateX(0)'},
    {opacity:0, transform:'translateX(-96px)'},
  ], {duration:EXIT_MS - 10, delay:10, easing:ease, fill:'both'});
  // Guidance modes (import / organize) have buttons instead of a form; they
  // leave to the left with the same timing so no mode hard-cuts.
  runPiece(animations, pieces.entryActions, [
    {opacity:1, transform:'translateX(0)'},
    {opacity:0, transform:'translateX(-96px)'},
  ], {duration:EXIT_MS - 10, delay:10, easing:ease, fill:'both'});
  // The field lifts once the heading has started leaving, and dissolves
  // exactly as it arrives at the topbar, so it reads as docking into the field
  // that is already there rather than sliding over the title.
  runPiece(animations, pieces.entrySearch, [
    {opacity:1, transform:'translate(0, 0) scale(1)', transformOrigin:'top left', offset:0},
    {opacity:1, offset:.5},
    {opacity:0, transform:'translate(' + lift.x + 'px, ' + lift.y + 'px) scale(' + lift.scale + ')', transformOrigin:'top left', offset:1},
  ], {duration:EXIT_MS - 40, delay:40, easing:ease, fill:'both'});
  return animations;
}

// Arrivals start before the cut while the opaque entry still covers them. At
// the cut they are already well in, so the switch reveals motion rather than a
// bare page, and they settle over the following ~80ms.
function enterChoreography(pieces) {
  const animations = [];
  const ease = 'cubic-bezier(.22,.8,.28,1)';
  runPiece(animations, pieces.workspaceTags, [
    {opacity:0, transform:'translateX(-36px)'},
    {opacity:1, transform:'translateX(0)'},
  ], {duration:ENTER_MS, delay:EXIT_MS - ENTER_LEAD, easing:ease, fill:'both'});
  runPiece(animations, pieces.workspacePapers, [
    {opacity:0, transform:'translateY(72px)'},
    {opacity:1, transform:'translateY(0)'},
  ], {duration:ENTER_MS + 20, delay:EXIT_MS - ENTER_LEAD, easing:ease, fill:'both'});
  runPiece(animations, pieces.workspaceSearch, [{opacity:0}, {opacity:1}],
    {duration:140, delay:EXIT_MS - 60, easing:'ease-out', fill:'both'});
  return animations;
}

// The destination is already rendered underneath. Until the motion settles both
// regions stay inert so a repeated submit or a stray focus cannot land in a
// half-moved page.
export async function transitionEntryToWorkspace({entryRoot, workspaceRoot, hide, viewDocument = {},
  prepareWorkspace, reducedMotion = false} = {}) {
  entryRoot.inert = workspaceRoot.inert = true;
  entryRoot.classList?.add('entry-transitioning');
  workspaceRoot?.classList?.add('entry-transition-target');
  const pieces = transitionPieces(entryRoot, viewDocument);
  let animations = [];
  let switched = false;
  let prepared = false;
  const showWorkspace = () => {
    if (prepared) return;
    prepared = true;
    prepareWorkspace?.();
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
      return;
    }
    // WebView can report reduced motion when Windows animation effects are off.
    // Keep that preference free of spatial movement, but do not hard-cut: a
    // short sequential fade still makes the destination change perceptible.
    if (reducedMotion) {
      showWorkspace();
      const exit = runPiece(animations, pieces.entrySurface, [
        {opacity:1},
        {opacity:0},
      ], {duration:REDUCED_EXIT_MS, easing:'ease-out', fill:'both'});
      const enter = runPiece(animations, workspaceRoot, [
        {opacity:0},
        {opacity:1},
      ], {duration:REDUCED_ENTER_MS, delay:REDUCED_EXIT_MS, easing:'ease-out', fill:'both'});
      await Promise.race([
        exit?.finished.catch(() => {}),
        new Promise(resolve => setTimeout(resolve, REDUCED_EXIT_MS)),
      ]);
      finish();
      exit?.cancel();
      animations = enter ? [enter] : [];
      if (enter) await enter.finished.catch(() => {});
      return;
    }
    // Beat 1: every visible entry piece leaves; the surface stays fully opaque,
    // so the workspace behind can never show through. The cut is driven by the
    // clock, not by the last animation promise, so it lands exactly when the
    // entry content reaches zero and no blank-paper frame is left between.
    showWorkspace();
    const exit = exitChoreography(pieces);
    const enter = enterChoreography(pieces);
    animations = exit.concat(enter);
    await Promise.race([
      new Promise(resolve => setTimeout(resolve, EXIT_MS)),
      Promise.all(exit.map(animation => animation.finished.catch(() => {}))),
    ]);
    finish();
    for (const animation of exit) animation.cancel();
    animations = enter;
    await Promise.all(enter.map(animation => animation.finished.catch(() => {})));
  } finally {
    for (const animation of animations) animation.cancel();
    entryRoot.classList?.remove('entry-transitioning');
    workspaceRoot?.classList?.remove('entry-transition-target');
    entryRoot.inert = workspaceRoot.inert = false;
  }
}

export function createSearchEntry({root, library, escapeHTML:esc, hooks = {}}) {
  const draft = createEntryState();
  let active = false;
  let mode = null;
  let data = {groups:[], taggedCount:0};
  let itemCount = 0;
  let filter = '';
  let limit = PAGE_SIZE;
  let submitting = false;
  let transitioning = false;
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

  function preserveView() {
    const focused = document.activeElement;
    const focusKey = focused?.closest('#searchEntry') ? focused.dataset.entryFocus || focused.id : null;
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
    const target = saved.focusKey ? root.querySelector('[data-entry-focus="' + CSS.escape(saved.focusKey) + '"]') : null;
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
    root.innerHTML = '<section class="search-entry' + (searchable ? ' is-search' : ' is-guidance') + '" aria-labelledby="entryTitle">' +
      '<header class="entry-heading"><p class="entry-eyebrow">' + copy.eyebrow + '</p>' +
        '<h1 id="entryTitle" tabindex="-1" data-entry-focus="title">' + copy.title + '</h1>' +
        '<p class="entry-description">' + copy.description + '</p>' +
        (searchable ? '<p class="entry-total">' + esc(data.taggedCount) + ' 篇已打标文献可供检索</p>' : '') + '</header>' +
      (searchable ? '<form class="entry-search-form" data-entry-form>' +
        '<div class="entry-keyword-row"><label class="entry-visually-hidden" for="entryKeyword">关键词</label>' +
          '<input id="entryKeyword" data-entry-focus="keyword" type="search" autocomplete="off" placeholder="标题、摘要、作者…（可选）" aria-describedby="entryKeywordHint" value="' + esc(draft.get().q) + '">' +
          '<button class="btn primary entry-submit" type="submit" data-entry-focus="submit">检索</button></div>' +
        '<p id="entryKeywordHint" class="entry-hint">只输入关键词也可以检索；关键词、包含标签与排除标签需同时满足。</p></form>' +
        '<section class="entry-tags" aria-label="标签选择">' +
          '<div class="entry-section-head"><h2>标签</h2><span class="entry-hint">可多选，固定 AND</span></div>' +
          '<div class="entry-tray" id="entryTray" aria-label="已选标签"></div>' +
          '<label class="entry-visually-hidden" for="entryTagFilter">按名称筛选标签</label>' +
          '<input id="entryTagFilter" class="entry-tag-filter" data-entry-focus="tag-filter" type="search" autocomplete="off" placeholder="按名称筛选标签" value="' + esc(filter) + '">' +
          '<div class="entry-tag-scroll" data-entry-scroll><div class="entry-tag-results" id="entryTagResults"></div></div>' +
          '<div class="entry-tag-foot"><span id="entryTagStatus" role="status"></span>' +
            '<button class="btn tiny entry-more" type="button" data-act="entry-more" data-entry-focus="more">显示更多</button></div>' +
        '</section>' : '<div class="entry-guidance-actions">' +
          (mode === 'offline' || mode === 'incompatible' ? '<button class="btn primary" type="button" data-act="entry-retry" data-entry-focus="retry">重新连接</button>' :
            mode === 'import' ? '<button class="btn primary" type="button" data-act="entry-import" data-entry-focus="import">导入文献</button>' :
              '<button class="btn primary" type="button" data-act="entry-organize" data-entry-focus="organize">开始整理</button>') +
        '</div>') + '</section>';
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
      return '<button class="tag entry-selected-tag' + (excluded ? ' is-excluded' : '') + '" type="button" data-act="entry-remove-tag" data-field="' + field + '" data-id="' + esc(id) + '"' +
        ' style="--c:' + tagColor(hit?.group, tag) + '" data-entry-focus="remove-' + field + '-' + esc(id) + '"' +
        ' aria-label="' + (excluded ? '取消排除标签「' : '移除标签「') + esc(tag?.name || id) + '」" title="' + (excluded ? '取消排除' : '移除标签') + '"><span>' + (excluded ? '− ' : '') + esc(tag?.name || id) + '</span><span aria-hidden="true">×</span></button>';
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
      const color = tagColor(group);
      return '<section class="entry-tag-group" style="--gc:' + color + '"><h3 title="' + esc(group.name) + '">' + esc(group.name) + '</h3>' +
        '<div class="entry-tag-options">' + tags.map(tag => {
          const id = esc(tag.id);
          const selection = excluded.has(tag.id) ? 'exclude' : selected.has(tag.id) ? 'include' : '';
          return '<span class="entry-tag-controls"><button class="entry-tag-option" type="button" data-act="entry-tag" data-id="' + id + '"' +
            ' data-entry-focus="tag-' + id + '" data-selection="' + selection + '" aria-pressed="' + (selection === 'include') + '" title="' + esc(tag.name + ' · ' + tag.count + ' 篇') + '">' +
            '<span class="entry-tag-name">' + esc(tag.name) + '</span><span class="entry-tag-count">' + tag.count + '</span></button>' +
            '<button class="tag-exclude-toggle entry-tag-exclude" type="button" data-act="entry-exclude-tag" data-id="' + id + '"' +
            ' data-entry-focus="exclude-' + id + '" aria-pressed="' + (selection === 'exclude') + '" aria-label="' + (selection === 'exclude' ? '取消排除标签「' : '排除标签「') + esc(tag.name) + '」" title="' + (selection === 'exclude' ? '取消排除' : '排除包含此标签的文献') + '">−</button></span>';
        }).join('') + '</div></section>';
    }).join('') : '<p class="entry-no-tags">没有匹配的标签。</p>';
    const status = root.querySelector('#entryTagStatus');
    const more = root.querySelector('.entry-more');
    const shown = rendered.reduce((sum, entry) => sum + entry.tags.length, 0);
    status.textContent = filter.trim() ? '匹配 ' + total + ' 个标签，已显示 ' + shown + ' 个' : '共 ' + countAll() + ' 个标签，已显示 ' + shown + ' 个';
    more.hidden = shown >= total;
  }

  function updateSubmit() {
    const button = root.querySelector('.entry-submit');
    if (button) button.disabled = submitting || !draft.canSubmit();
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
        },
        // matchMedia lives on Window, not Document; reading it off the document
        // silently made reduced-motion never apply.
        reducedMotion:Boolean(viewWindow.matchMedia?.('(prefers-reduced-motion: reduce)').matches)});
      hooks.afterTransition?.();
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

  root.addEventListener('input', event => {
    if (!active) return;
    if (event.target.id === 'entryKeyword') {
      draft.setKeyword(event.target.value);
      updateSubmit();
    } else if (event.target.id === 'entryTagFilter') {
      filter = event.target.value;
      limit = PAGE_SIZE;
      // Replace only the result list: never rebuild the input while the user types.
      renderTagOptions();
    }
  });

  root.addEventListener('keydown', event => {
    if (event.target.id !== 'entryKeyword' || event.key !== 'Enter') return;
    // Let the browser confirm IME candidates; only a committed Enter submits.
    if (event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  });

  root.addEventListener('submit', event => {
    if (!event.target.matches('[data-entry-form]')) return;
    event.preventDefault();
    submit();
  });

  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-act]');
    if (!button || !active || button.disabled) return;
    const act = button.dataset.act;
    if (act === 'entry-import') await hooks.onImport?.(button);
    else if (act === 'entry-organize') await enterOrganize();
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
