import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSearchEntry, entryTagData, filterEntryTags, transitionEntryToWorkspace} from '../web/features/search/entry.mjs';
import {bindKeyboard} from '../web/ui/keyboard.mjs';

const tree = {groups:[
  {id:'g1', name:'方法', tags:[{id:'a', name:'Alpha'}, {id:'b', name:' Beta '}]},
  {id:'empty', name:'空组', tags:[]},
], unfiled:[{id:'c', name:'中文标签'}]};
const papers = [
  {topicIds:['a', 'a', 'c'], tags:{topic:['Alpha', '中文标签']}},
  {topicIds:['b'], tags:{topic:['Beta']}},
  {topicIds:['a'], tags:{topic:['Alpha']}, needsReview:true},
  {topicIds:[], tags:{topic:[]}},
];

test('entry counts use tagged papers once, excluding review and untagged items', () => {
  const data = entryTagData(tree, papers);
  assert.equal(data.taggedCount, 2);
  assert.deepEqual(data.groups.map(group => group.id), ['g1', '@unfiled']);
  assert.deepEqual(data.groups[0].tags.map(tag => [tag.id, tag.count]), [['a', 1], ['b', 1]]);
  assert.equal(data.groups[1].tags[0].count, 1);
  assert.equal(tree.groups[0].tags[0].count, undefined, 'the tag tree is not mutated');
});

test('tag-name filtering is case-insensitive, keeps groups, and does not mutate input', () => {
  const data = entryTagData(tree, papers);
  assert.deepEqual(filterEntryTags(data.groups, ' alpha ').map(group => group.tags.map(tag => tag.id)), [['a']]);
  assert.deepEqual(filterEntryTags(data.groups, '标签').map(group => group.tags.map(tag => tag.id)), [['c']]);
  assert.equal(filterEntryTags(data.groups, 'missing').length, 0);
  assert.equal(data.groups[0].tags.length, 2);
});

function controllerHarness(t, {hooks = {}, reducedMotion = true, online = true, topbar = null, library: libraryOverrides = {}} = {}) {
  const listeners = new Map();
  const workspace = {inert:false, hidden:true};
  const classes = new Set();
  const titles = Object.fromEntries(['#resultsTitle', '#organizeTitle'].map(selector => [selector, {
    focused:false, focus() { this.focused = true; },
  }]));
  const viewDocument = {
    activeElement:null,
    querySelector(selector) { return selector === '.topbar' && topbar ? topbar : selector === '#app' ? workspace : titles[selector] || null; },
    // matchMedia lives on Window, and the controller must read it there. Keeping
    // it off the document makes the regression visible if that changes.
    defaultView:{matchMedia:() => ({matches:reducedMotion})},
  };
  const root = {
    hidden:true,
    inert:false,
    style:{},
    classList:{add:name => classes.add(name), remove:name => classes.delete(name)},
    ownerDocument:viewDocument,
    innerHTML:'',
    addEventListener(type, listener) { listeners.set(type, listener); },
    querySelector() { return null; },
    contains() { return false; },
    replaceChildren() { this.innerHTML = ''; },
  };
  const library = {
    getPapers:() => papers,
    getTagTree:() => tree,
    isOnline:() => online,
    subscribe(listener) { listeners.set('library', listener); return () => listeners.delete('library'); },
    ...libraryOverrides,
  };
  const previousDocument = globalThis.document;
  globalThis.document = viewDocument;
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const entry = createSearchEntry({root, library, escapeHTML:String, hooks:{
    onActiveChange(active) { root.hidden = !active; workspace.hidden = active; hooks.onActiveChange?.(active); },
    ...hooks,
  }});
  return {entry, root, listeners, workspace, titles, viewDocument, classes};
}

test('entry controller declines workspace destinations without rendering an entry mode', t => {
  const activeChanges = [];
  const {entry, root} = controllerHarness(t, {hooks:{onActiveChange:value => activeChanges.push(value)}});
  assert.equal(entry.show({online:true, organize:true, itemCount:1, taggedCount:1}), false);
  assert.equal(entry.show({online:true, startupConsumed:true, itemCount:1, taggedCount:1}), false);
  assert.equal(entry.isActive(), false);
  assert.equal(entry.mode(), null);
  assert.equal(root.hidden, true);
  assert.equal(root.innerHTML, '');
  assert.deepEqual(activeChanges, []);
});

test('background reconnect to an already-consumed startup hides the entry without rendering workspace mode', t => {
  let online = false;
  const activeChanges = [];
  const {entry, root, listeners} = controllerHarness(t, {
    library:{isOnline:() => online},
    hooks:{onActiveChange:value => activeChanges.push(value)},
  });
  assert.equal(entry.show({online:false, startupConsumed:true}), true);
  assert.equal(entry.mode(), 'offline');
  online = true;
  assert.doesNotThrow(() => listeners.get('library')());
  assert.equal(entry.isActive(), false);
  assert.equal(entry.mode(), null);
  assert.equal(root.hidden, true);
  assert.equal(root.innerHTML, '');
  assert.deepEqual(activeChanges, [true, false]);
});

test('incompatible startup stays visible through library updates and offers a retry', async t => {
  let reconnects = 0;
  const {entry, root, listeners} = controllerHarness(t, {hooks:{onReconnect:() => { reconnects++; }}});
  assert.equal(entry.show({online:true, incompatible:true, startupConsumed:true}), true);
  assert.equal(entry.mode(), 'incompatible');
  assert.match(root.innerHTML, /本地服务版本与页面不匹配/);
  assert.match(root.innerHTML, /请重启 Colophon 或刷新页面后重试/);
  assert.match(root.innerHTML, /data-act="entry-retry"/);

  listeners.get('library')();
  assert.equal(entry.mode(), 'incompatible');

  const button = {disabled:false, textContent:'', dataset:{act:'entry-retry'}};
  let stopped = false;
  await listeners.get('click')({
    target:{closest:() => button}, dataset:{act:'entry-retry'}, stopPropagation() { stopped = true; },
  });
  assert.equal(reconnects, 1);
  assert.equal(stopped, true);
});

test('keyword Enter leaves IME composition alone and submits a committed draft once', async t => {
  const submissions = [];
  const {entry, listeners} = controllerHarness(t, {hooks:{onSubmit:payload => submissions.push(payload)}});
  assert.equal(entry.show({online:true}), true);
  listeners.get('input')({target:{id:'entryKeyword', value:' needle '}});
  const keydown = listeners.get('keydown');
  const event = {
    target:{id:'entryKeyword'}, key:'Enter', isComposing:true, keyCode:229,
    defaultPrevented:false,
    preventDefault() { this.defaultPrevented = true; },
  };
  keydown(event);
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(submissions, []);
  event.isComposing = false;
  keydown(event);
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(submissions, []);
  event.keyCode = 13;
  keydown(event);
  await new Promise(setImmediate);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(submissions, [{q:'needle', tagIds:[], excludeTagIds:[]}]);
});

test('submission renders before handoff, then focuses the results title after reduced-motion switch', async t => {
  const calls = [];
  const {entry, root, listeners, workspace, titles} = controllerHarness(t, {hooks:{
    onSubmit(payload) {
      calls.push(['submit', payload]);
      assert.equal(entry.isActive(), true);
    },
    onTransitionComplete() { calls.push('complete'); },
  }});
  entry.show({online:true});
  listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  await entry.submit();
  assert.deepEqual(calls, [['submit', {q:'needle', tagIds:[], excludeTagIds:[]}], 'complete']);
  assert.equal(entry.isActive(), false);
  assert.equal(root.hidden, true);
  assert.equal(workspace.inert, false);
  assert.equal(titles['#resultsTitle'].focused, true);
});

test('library refreshes never redraw the source during a successful handoff', async t => {
  let reads = 0;
  const {entry, listeners} = controllerHarness(t, {
    library:{getPapers() { reads++; return papers; }},
    hooks:{onSubmit() { listeners.get('library')(); assert.equal(reads, 0); }},
  });
  entry.show({online:true});
  reads = 0;
  listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  assert.equal(await entry.submit(), true);
  assert.equal(reads, 0, 'a successful handoff never redraws the source');
  assert.equal(entry.isTransitioning(), false);
});

test('background refreshes during animated exit are deferred until the source is removed', async t => {
  let reads = 0;
  let releaseCommit;
  const commit = new Promise(resolve => { releaseCommit = resolve; });
  let releaseAnimation;
  const animation = new Promise(resolve => { releaseAnimation = resolve; });
  const {entry, root, listeners} = controllerHarness(t, {
    reducedMotion:false,
    library:{getPapers() { reads++; return papers; }},
    hooks:{onSubmit() { return commit; }},
  });
  entry.show({online:true});
  root.querySelector = selector => ['.search-entry', '.entry-heading'].includes(selector)
    ? {animate() { return {finished:animation, cancel() {}}; }} : null;
  reads = 0;
  listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  const pending = entry.submit();
  releaseCommit();
  await new Promise(setImmediate);
  assert.equal(entry.isTransitioning(), true);
  assert.equal(entry.isActive(), true);
  listeners.get('library')();
  assert.equal(reads, 0, 'the painted source remains untouched during the exit');
  releaseAnimation();
  assert.equal(await pending, true);
  assert.equal(reads, 0, 'a successful handoff discards the deferred source redraw');
  assert.equal(entry.isActive(), false);
});

test('a deferred library refresh flushes when a failed handoff keeps the entry active', async t => {
  let reads = 0;
  let failing;
  failing = controllerHarness(t, {
    library:{getPapers() { reads++; return papers; }},
    hooks:{onSubmit() { failing.listeners.get('library')(); throw new Error('render failed'); }},
  });
  failing.entry.show({online:true});
  reads = 0;
  failing.listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  assert.equal(await failing.entry.submit(), false);
  assert.ok(reads > 0, 'the deferred refresh runs when a failed commit keeps the entry visible');
  assert.equal(failing.entry.isTransitioning(), false);
});

test('reduced motion is read from the window, not the document', async t => {
  const {entry, listeners, titles} = controllerHarness(t, {reducedMotion:true});
  entry.show({online:true});
  listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  await entry.submit();
  // With reduced motion the handoff switches straight over, so the destination
  // is focused without waiting for any animation.
  assert.equal(titles['#resultsTitle'].focused, true);
  assert.equal(entry.isActive(), false);
});

test('entry captures visible groups before workspace rendering and pairs them by identity afterwards', async () => {
  const calls = [];
  const makeGroup = (id, x) => ({
    isConnected:true,
    ownerDocument:{defaultView:{innerWidth:1200, innerHeight:800, getComputedStyle:() => ({display:'block', visibility:'visible'})}},
    getAttribute:name => name === 'data-shared' ? 'tag-group' : name === 'data-shared-id' ? id : null,
    getClientRects:() => [{}],
    getBoundingClientRect:() => ({x, y:200, width:240, height:80, left:x, top:200, right:x + 240, bottom:280}),
    closest:() => null,
  });
  const source = [makeGroup('a', 300), makeGroup('b', 560)];
  const target = [makeGroup('b', 16), makeGroup('a', 16)];
  let targets = [];
  const entryRoot = {
    inert:false,
    classList:{add() {}, remove() {}},
    querySelector:() => null,
    querySelectorAll(selector) { calls.push(['source', selector]); return source; },
    animate() { return {finished:Promise.resolve(), cancel() {}}; },
  };
  const workspaceRoot = {
    inert:false,
    classList:{add() {}, remove() {}},
    querySelectorAll(selector) {
      calls.push(['target', selector]);
      assert.deepEqual(source.map(group => group.getBoundingClientRect().x), [300, 560], 'source capture survives rendering');
      return targets;
    },
  };
  const result = await transitionEntryToWorkspace({entryRoot, workspaceRoot,
    viewDocument:{querySelector:() => null},
    prepareWorkspace() { calls.push('prepare'); targets = target; },
    hide() { calls.push('hide'); },
  });
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[0] : call),
    ['source', 'prepare', 'target', 'hide']);
  assert.deepEqual(result.groupTransition.map(pair => pair.id), ['a', 'b']);
  assert.equal(result.groupTransition[0].sourceRect.x, 300);
  assert.equal(result.groupTransition[0].targetRect.x, 16);
  assert.equal(result.groupTransition[1].target.getBoundingClientRect().y, 200);
  assert.equal(result.groupTransition.every(pair => pair.visible), true);
});

test('entry captures only visible tray chips and pairs selected tags after workspace rendering', async () => {
  const calls = [];
  const view = {innerWidth:1200, innerHeight:800, getComputedStyle:() => ({display:'block', visibility:'visible'})};
  const makeTag = (id, variant, x) => ({
    isConnected:true, ownerDocument:{defaultView:view},
    getAttribute:name => ({'data-shared':'tag', 'data-shared-id':id, 'data-variant':variant})[name] || null,
    getClientRects:() => [{}],
    getBoundingClientRect:() => ({x, y:200, width:80, height:24, left:x, top:200, right:x + 80, bottom:224}),
    closest:() => null,
  });
  const included = makeTag('included', 'chip', 300);
  const excluded = makeTag('excluded', 'chip', 400);
  const notInTray = makeTag('option-only', 'wide', 500);
  const tray = {ownerDocument:{defaultView:view}, querySelectorAll(selector) {
    calls.push(['source-tags', selector]);
    return [included, excluded, notInTray].filter(tag => selector === '[data-shared="tag"][data-variant="chip"]');
  }};
  let targets = [];
  const entryRoot = {inert:false, classList:{add() {}, remove() {}},
    querySelector:selector => selector === '#entryTray' ? tray : null,
    querySelectorAll() { return []; },
    animate() { return {finished:Promise.resolve(), cancel() {}}; }};
  const workspaceRoot = {inert:false, classList:{add() {}, remove() {}}, querySelectorAll(selector) {
    calls.push(['target-tags', selector]);
    return targets;
  }};
  const result = await transitionEntryToWorkspace({entryRoot, workspaceRoot,
    viewDocument:{querySelector:() => null},
    prepareWorkspace() {
      calls.push('prepare');
      targets = [makeTag('excluded', 'compact', 20), makeTag('included', 'compact', 20)];
    },
    hide() { calls.push('hide'); },
  });
  assert.deepEqual(calls, [['source-tags', '[data-shared="tag"][data-variant="chip"]'],
    'prepare', ['target-tags', '[data-shared="tag"]'], 'hide']);
  assert.deepEqual(result.tagTransition.map(pair => pair.id), ['included', 'excluded']);
  assert.equal(result.tagTransition[0].source, included);
  assert.equal(result.tagTransition[1].target.getAttribute('data-variant'), 'compact');
});

test('reduced motion switches directly without scheduling animations', async () => {
  const calls = [];
  const entryRoot = {inert:false, classList:{add() {}, remove() {}}, querySelector:() => null};
  const workspaceRoot = {inert:false, hidden:true, classList:{add() {}, remove() {}},
    animate() { calls.push('animate'); }};
  let hidden = false;
  let prepared = false;
  await transitionEntryToWorkspace({entryRoot, workspaceRoot,
    viewDocument:{querySelector:() => null}, reducedMotion:true,
    prepareWorkspace() { prepared = true; workspaceRoot.hidden = false; },
    hide() { hidden = true; },
  });
  assert.equal(prepared, true);
  assert.equal(hidden, true);
  assert.equal(workspaceRoot.hidden, false);
  assert.equal(entryRoot.inert, false);
  assert.equal(workspaceRoot.inert, false);
  assert.deepEqual(calls, []);
});

test('explicit organize uses the same handoff and focuses the organize title', async t => {
  let organized = 0;
  let completed = 0;
  const {entry, root, workspace, titles} = controllerHarness(t, {hooks:{
    onOrganize() { organized++; assert.equal(entry.isActive(), true); },
    onTransitionComplete() { completed++; },
  }});
  entry.show({online:true, itemCount:1, taggedCount:0});
  await entry.enterOrganize();
  assert.equal(organized, 1);
  assert.equal(completed, 1);
  assert.equal(entry.isActive(), false);
  assert.equal(root.inert, false);
  assert.equal(workspace.inert, false);
  assert.equal(titles['#organizeTitle'].focused, true);
});

test('failed commit keeps the entry available, reports the error, and never completes the handoff', async t => {
  let completed = false;
  const failures = [];
  const {entry, root, listeners} = controllerHarness(t, {hooks:{
    onSubmit() { throw new Error('render failed'); },
    onTransitionComplete() { completed = true; },
    onError:error => failures.push(error),
  }});
  entry.show({online:true});
  listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  assert.equal(await entry.submit(), false);
  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /render failed/);
  assert.equal(entry.isActive(), true);
  assert.equal(entry.isTransitioning(), false);
  assert.equal(root.inert, false);
  assert.equal(root.hidden, false);
  assert.equal(completed, false);
});

test('handoff keeps both regions inert through the clear and move beats', async () => {
  const nodes = new Map();
  const resolvers = [];
  const workspaceAnimations = [];
  const makePiece = (rect, onAnimate) => ({style:{}, getBoundingClientRect:() => rect,
    animate() { onAnimate?.(); return {finished:new Promise(resolve => resolvers.push(resolve)), cancel() {}}; }});
  const entryRoot = {inert:false, classList:{add() {}, remove() {}},
    querySelector(selector) { return nodes.get(selector) || null; }};
  const workspaceRoot = {inert:false};
  const viewDocument = {querySelector(selector) { return nodes.get(selector) || null; }};
  for (const selector of ['.search-entry', '[data-shared="search-field"]', '.entry-submit', '#entryKeywordHint', '.entry-tags', '.entry-heading']) nodes.set(selector, makePiece());
  for (const selector of ['.topbar .search', '#sidebar', '#papers']) nodes.set(selector, makePiece(undefined, () => workspaceAnimations.push(selector)));
  let hidden = false;
  let prepared = false;
  const pending = transitionEntryToWorkspace({entryRoot, workspaceRoot, viewDocument,
    prepareWorkspace() { prepared = true; },
    hide() { hidden = true; assert.equal(prepared, true); }});
  assert.equal(entryRoot.inert, true);
  assert.equal(workspaceRoot.inert, true);
  assert.equal(prepared, true, 'the rendered destination is prepared first');
  assert.equal(hidden, false, 'the entry stays painted while its pieces leave');
  assert.equal(resolvers.length, 3, 'only entry page pieces are scheduled before the shared trip');
  for (const resolve of resolvers) resolve();
  await new Promise(resolve => setTimeout(resolve, 520));
  assert.equal(hidden, false, 'the opaque entry remains through the clear beat');
  assert.equal(entryRoot.inert, true);
  assert.equal(workspaceRoot.inert, true);
  await pending;
  assert.equal(hidden, true);
  assert.equal(entryRoot.inert, false);
  assert.equal(workspaceRoot.inert, false);
  assert.deepEqual(workspaceAnimations, [], 'the workspace is revealed complete, without a second entrance');
});

test('handoff cuts straight to the finished workspace without a second entrance', async () => {
  const nodes = new Map();
  const calls = [];
  const finishAnimations = [];
  const makePiece = (name, selector) => {
    const piece = {style:{}, getBoundingClientRect() { return {left:0, top:0, width:100, height:20}; },
      animate(frames, options) {
        calls.push([name, frames, options]);
        return {finished:new Promise(resolve => finishAnimations.push(resolve)), cancel() {}};
      }};
    nodes.set(selector, piece);
    return piece;
  };
  makePiece('entry-surface-animate', '.search-entry');
  makePiece('entry-heading-animate', '.entry-heading');
  makePiece('entry-hint-animate', '#entryKeywordHint');
  makePiece('entry-submit-animate', '.entry-submit');
  makePiece('entry-tags-animate', '.entry-tags');
  makePiece('workspace-sidebar-animate', '#sidebar');
  makePiece('workspace-papers-animate', '#papers');
  const entryRoot = {inert:false, classList:{add() {}, remove() {}},
    querySelector(selector) { return nodes.get(selector) || null; },
    animate() { return {finished:Promise.resolve(), cancel() {}}; }};
  const workspaceRoot = {inert:false, hidden:true};
  const pending = transitionEntryToWorkspace({entryRoot, workspaceRoot,
    viewDocument:{querySelector(selector) { return nodes.get(selector) || null; }},
    prepareWorkspace() { workspaceRoot.hidden = false; calls.push('prepare'); },
    hide() { calls.push('hide'); }});
  assert.equal(calls[0], 'prepare', 'the destination is prepared before any piece moves');
  const scheduledBeforeCut = calls.filter(call => Array.isArray(call));
  assert.deepEqual(scheduledBeforeCut.map(call => call[0]),
    ['entry-heading-animate', 'entry-hint-animate', 'entry-tags-animate']);
  assert.equal(calls.includes('hide'), false, 'workspace entrances never run behind the opaque entry');
  for (const finish of finishAnimations) finish();
  await new Promise(resolve => setTimeout(resolve, 1450));
  assert.equal(calls.includes('hide'), true, 'the entry hides while the shared components still fly');
  const workspaceCalls = calls.filter(call => Array.isArray(call) && call[0].startsWith('workspace'));
  assert.deepEqual(workspaceCalls, [], 'the cut reveals the final page instead of re-loading it');
  await pending;
});

test('a broken animation still cleans up inert state and hides the entry', async () => {
  const nodes = new Map();
  const entryRoot = {inert:false, classList:{add() {}, remove() {}},
    querySelector(selector) { return nodes.get(selector) || null; },
    animate() { return {finished:Promise.reject(new Error('animation aborted')), cancel() {}}; }};
  const workspaceRoot = {inert:false, classList:{add() {}, remove() {}}};
  const piece = {style:{}, animate() { return {finished:Promise.resolve(), cancel() {}}; }};
  nodes.set('.entry-keyword-row', piece);
  nodes.set('.topbar .search', piece);
  let hides = 0;
  let prepares = 0;
  try {
    await transitionEntryToWorkspace({entryRoot, workspaceRoot,
      viewDocument:{querySelector(selector) { return nodes.get(selector) || null; }},
      prepareWorkspace() { prepares++; },
      hide() { hides++; },
    });
  } catch (error) { /* Rejections surface to the controller's error path. */ }
  assert.equal(prepares, 1);
  assert.equal(hides, 1);
  assert.equal(entryRoot.inert, false);
  assert.equal(workspaceRoot.inert, false);
});

test('guidance modes animate their action button instead of hard-cutting', async () => {
  const animated = [];
  const piece = (name) => ({style:{}, animate() { animated.push(name); return {finished:Promise.resolve(), cancel() {}}; }});
  const nodes = new Map([
    ['.search-entry', piece('surface')],
    ['.entry-heading', piece('heading')],
    ['.entry-guidance-actions', piece('actions')],
    ['.topbar .search', piece('ws-search')],
    ['#sidebar', piece('ws-sidebar')],
    ['#papers', piece('ws-papers')],
  ]);
  const entryRoot = {inert:false, classList:{add() {}, remove() {}},
    querySelector(selector) { return nodes.get(selector) || null; }};
  const workspaceRoot = {inert:false, classList:{add() {}, remove() {}}};
  await transitionEntryToWorkspace({entryRoot, workspaceRoot,
    viewDocument:{querySelector(selector) { return nodes.get(selector) || null; }},
    prepareWorkspace() {},
    hide() {},
  });
  assert.deepEqual(animated.slice(0, 2), ['heading', 'actions'], animated);
});

test('handoff choreographs the live entry pieces and reveals the finished workspace', async () => {
  const pick = (left, top, width, height) => {
    const element = {style:{}, getBoundingClientRect() { return {left, top, width, height}; },
      animate(frames, options) { element.animateFrames = frames; element.animateOptions = options;
        return {finished:Promise.resolve(), cancel() {}}; }};
    return element;
  };
  const entrySurface = pick(240, 100, 800, 700);
  const entrySearch = pick(240, 300, 716, 44);
  const entrySubmit = pick(964, 300, 84, 44);
  const entryTags = pick(240, 400, 800, 180);
  const entryHeading = pick(240, 140, 660, 100);
  const entryRoot = {
    style:{},
    querySelector(selector) { return ({'.search-entry':entrySurface, '[data-shared="search-field"]':entrySearch,
      '.entry-submit':entrySubmit, '.entry-tags':entryTags, '.entry-heading':entryHeading})[selector] || null; },
    inert:false,
    classList:{add() {}, remove() {}},
    animate() { return {finished:Promise.resolve(), cancel() {}}; },
  };
  const workspaceSearch = pick(272, 13, 560, 38);
  const workspaceTags = pick(0, 64, 258, 656);
  const workspacePapers = pick(258, 135, 1022, 585);
  const workspaceRoot = {inert:false, classList:{add() {}, remove() {}}};
  const viewDocument = {
    querySelector(selector) { return ({'.topbar .search':workspaceSearch, '#sidebar':workspaceTags, '#papers':workspacePapers})[selector] || null; },
    matchMedia:() => ({matches:false}),
  };
  let hides = 0;
  let prepares = 0;
  await transitionEntryToWorkspace({entryRoot, workspaceRoot, viewDocument,
    prepareWorkspace() { prepares++; },
    hide() { hides++; },
  });
  assert.equal(prepares, 1, 'the rendered workspace is prepared before the animation');
  assert.equal(hides, 1);
  // The field and its submit stay in the topbar; only the page copy and the
  // tag grid leave before the in-place handoff.
  assert.equal(entrySearch.animateFrames, undefined);
  assert.equal(entrySubmit.animateFrames, undefined);
  // The heading and hint clear first, so the flying field never crosses
  // readable text; the tag area slides left while fading.
  assert.equal(entryHeading.animateOptions.duration, 420);
  assert.equal(entryHeading.animateFrames[0].opacity, 1);
  assert.equal(entryHeading.animateFrames.at(-1).opacity, 0);
  assert.equal(entryTags.animateOptions.delay, 420);
  assert.equal(entryTags.animateFrames.at(-1).transform, 'translateX(-96px)');
  // The workspace is already complete underneath: the cut must not restart the
  // sidebar or the list with an entrance animation.
  assert.equal(workspaceTags.animateFrames, undefined, 'the sidebar is not re-animated');
  assert.equal(workspacePapers.animateFrames, undefined, 'the list is not re-loaded');
});

test('DOM submit and Enter events during one handoff commit only once and unlock once', async t => {
  const submissions = [];
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let unlocks = 0;
  const {entry, root, listeners} = controllerHarness(t, {hooks:{
    onSubmit(payload) { submissions.push(payload); return pending; },
    afterTransition() { unlocks++; },
  }});
  entry.show({online:true});
  listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  const formEvent = {target:{matches:() => true}, preventDefault() {}};
  const enterEvent = {target:{id:'entryKeyword'}, key:'Enter', keyCode:13, preventDefault() {}};
  listeners.get('submit')(formEvent);
  listeners.get('keydown')(enterEvent);
  listeners.get('submit')(formEvent);
  assert.equal(entry.isTransitioning(), true);
  assert.equal(root.inert, true);
  assert.equal(submissions.length, 1);
  assert.equal(unlocks, 0);
  release();
  await new Promise(setImmediate);
  assert.equal(entry.isActive(), false);
  assert.equal(entry.isTransitioning(), false);
  assert.equal(root.inert, false);
  assert.equal(submissions.length, 1);
  assert.equal(unlocks, 1, 'the dialog lock is released once on success');
  listeners.get('submit')(formEvent);
  assert.equal(submissions.length, 1, 'events on the removed entry cannot submit again');
});

test('a preparation exception restores the draft, title focus and submit eligibility for retry', async t => {
  const failures = [];
  let prepares = 0;
  let unlocks = 0;
  const title = {focused:false, focus() { this.focused = true; }};
  const submit = {disabled:false};
  const {entry, root, listeners} = controllerHarness(t, {hooks:{
    onWorkspacePrepared() { prepares++; throw new Error('prepare failed'); },
    onError:error => failures.push(error),
    afterTransition() { unlocks++; },
  }});
  root.querySelector = selector => selector === '#entryTitle' ? title : selector === '.entry-submit' ? submit : null;
  entry.show({online:true});
  listeners.get('input')({target:{id:'entryKeyword', value:'  retry draft  '}});
  assert.equal(await entry.submit(), false);
  assert.equal(entry.isActive(), true);
  assert.equal(entry.isTransitioning(), false);
  assert.equal(root.inert, false);
  assert.equal(root.hidden, false);
  assert.equal(title.focused, true);
  assert.equal(submit.disabled, false);
  assert.equal(unlocks, 1);
  assert.deepEqual(entry.getDraft(), {q:'retry draft', tagIds:[], excludeTagIds:[]});
  assert.match(failures[0].message, /prepare failed/);
  assert.equal(entry.mode(), 'search');
  assert.equal(prepares, 1);
});

test('a failed handoff can be retried without duplicate completion hooks', async t => {
  let attempts = 0;
  const completed = [];
  const errors = [];
  const {entry, listeners} = controllerHarness(t, {hooks:{
    onSubmit() { attempts++; if (attempts === 1) throw new Error('temporary'); },
    onTransitionComplete() { completed.push(attempts); },
    onError:error => errors.push(error),
  }});
  entry.show({online:true});
  listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  assert.equal(await entry.submit(), false);
  assert.equal(await entry.submit(), true);
  assert.equal(attempts, 2);
  assert.deepEqual(completed, [2]);
  assert.equal(errors.length, 1);
  assert.equal(entry.isTransitioning(), false);
});

test('AI restoration cannot delay focus and duplicate submissions are ignored', async t => {
  let finishAI;
  const aiPending = new Promise(resolve => { finishAI = resolve; });
  const {entry, listeners, titles, workspace} = controllerHarness(t, {hooks:{
    onTransitionComplete() { return aiPending; },
  }});
  entry.show({online:true});
  listeners.get('input')({target:{id:'entryKeyword', value:'needle'}});
  const first = entry.submit();
  assert.equal(await entry.submit(), false);
  assert.equal(await first, true);
  assert.equal(titles['#resultsTitle'].focused, true);
  assert.equal(workspace.inert, false);
  finishAI();
});

test('entry renders one combined search form with the submit action in its footer', t => {
  const {entry, root} = controllerHarness(t);
  entry.show({online:true});
  assert.match(root.innerHTML, /data-shared="search-field" data-variant="hero"/);
  assert.match(root.innerHTML, /id="entryKeyword"/);
  const field = root.innerHTML.match(/<div class="search-field"[\s\S]*?<\/div><\/div>/)?.[0];
  assert.ok(field);
  assert.doesNotMatch(field, /<button/);
  assert.match(root.innerHTML, /id="entryTagFilter"/);
  assert.match(root.innerHTML, /id="entryTray"/);
  assert.match(root.innerHTML, /class="entry-submit-bar"[\s\S]*class="btn primary entry-submit" type="submit"/);
  assert.match(root.innerHTML, /id="entryMatchSummary"/);
});

test('topbar browse action enters the library while the combined search remains in the entry', async t => {
  let browses = 0;
  const topbarListeners = new Map();
  const topbar = {addEventListener(type, listener) { topbarListeners.set(type, listener); }};
  const {entry, root, workspace, titles} = controllerHarness(t, {topbar, hooks:{onBrowse() { browses++; }}});
  entry.show({online:true});
  assert.match(root.innerHTML, /data-entry-form/);
  assert.match(root.innerHTML, /data-variant="hero"/);
  assert.match(root.innerHTML, /id="entryKeyword"/);
  assert.match(root.innerHTML, /id="entryTagFilter"/);
  const button = {disabled:false, dataset:{act:'entry-browse'}};
  let prevented = false;
  let stopped = false;
  await topbarListeners.get('click')({
    target:{closest:selector => selector === '[data-act="entry-browse"]' ? button : null},
    preventDefault() { prevented = true; }, stopPropagation() { stopped = true; },
  });
  assert.equal(browses, 1);
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(entry.isActive(), false);
  assert.equal(workspace.hidden, false);
  assert.equal(titles['#resultsTitle'].focused, true);
});

test('entry renders absolute-count GroupCards with page-owned actions and stable identities', t => {
  const {entry, root} = controllerHarness(t);
  const results = {innerHTML:''};
  const status = {textContent:''};
  const more = {hidden:false};
  root.querySelector = selector => ({'#entryTagResults':results, '#entryTagStatus':status, '.entry-more':more})[selector] || null;
  entry.show({online:true});
  assert.match(results.innerHTML, /class="group-card" data-shared="tag-group" data-shared-id="g1"/);
  assert.match(results.innerHTML, /data-shared-id="g1" data-variant="wide" data-count-mode="absolute" data-expanded="true" style="--gc:var\(--c-topic\)"/);
  assert.match(results.innerHTML, /class="group-card group-card-unfiled" data-shared="tag-group" data-shared-id="@unfiled"/);
  assert.match(results.innerHTML, /data-shared-id="@unfiled"[^>]*style="--gc:var\(--warn\)"/);
  assert.match(results.innerHTML, /data-variant="wide" data-count-mode="absolute"/);
  assert.doesNotMatch(results.innerHTML, /entry-tag-group|entry-tag-options/);
  assert.match(results.innerHTML, /id="entry-tag-a" data-shared="tag" data-shared-id="a"/);
  assert.match(results.innerHTML, /id="entry-exclude-a"/);
  assert.match(results.innerHTML, /data-act="entry-tag"/);
  assert.match(results.innerHTML, /data-act="entry-exclude-tag"/);
  assert.match(results.innerHTML, /class="tag-option entry-tag-option"/);
  assert.match(results.innerHTML, /<span class="tag-name">Alpha<\/span><span class="tag-count">1<\/span>/);
  assert.doesNotMatch(results.innerHTML, /data-act="group-expand"/);
});

test('entry resolves and validates GroupCard colors in the page adapter', t => {
  const coloredTree = {groups:[
    {id:'g1', name:'方法', color:'#336699', tags:[{id:'a', name:'Alpha'}]},
    {id:'invalid', name:'非法颜色', color:'red;--injected:1', tags:[{id:'b', name:'Beta'}]},
  ], unfiled:[{id:'c', name:'中文标签'}]};
  const {entry, root} = controllerHarness(t, {library:{getTagTree:() => coloredTree}});
  const results = {innerHTML:''};
  root.querySelector = selector => ({'#entryTagResults':results, '#entryTagStatus':{textContent:''}, '.entry-more':{hidden:false}})[selector] || null;
  entry.show({online:true});
  assert.match(results.innerHTML, /data-shared-id="g1"[^>]*style="--gc:#336699"/);
  assert.match(results.innerHTML, /data-shared-id="invalid"[^>]*style="--gc:var\(--c-topic\)"/);
  assert.match(results.innerHTML, /data-shared-id="@unfiled"[^>]*style="--gc:var\(--warn\)"/);
  assert.doesNotMatch(results.innerHTML, /red;|--injected/);
  assert.equal(coloredTree.groups[1].color, 'red;--injected:1', 'the library view model is not mutated');
});

test('entry keyboard owns slash and suppresses hidden workspace shortcuts', () => {
  const listeners = new Map();
  const document = {activeElement:null, addEventListener(type, listener) { listeners.set(type, listener); }};
  let focused = 0;
  let workspaceKeys = 0;
  bindKeyboard({document,
    modal:{nested:() => null, isOpen:() => false},
    reader:{isOpen:() => false}, readerQuestions:{},
    search:{handleKey() { workspaceKeys++; return false; }},
    listQuestions:{}, detail:{},
    entry:{isActive:() => true, handleKey(event) {
      if (event.key === '/') { event.preventDefault(); focused++; }
    }},
  });
  const event = {key:'/', defaultPrevented:false, preventDefault() { this.defaultPrevented = true; },
    target:{closest:() => null}};
  listeners.get('keydown')(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(focused, 1);
  assert.equal(workspaceKeys, 0);
});
