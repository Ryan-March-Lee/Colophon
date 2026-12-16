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

// A handoff harness: the live nodes the choreography touches, with every
// animation recorded so the beats can be read back in order.
function handoffHarness({viewDocument = true} = {}) {
  const log = [];
  const animated = [];
  const cancelled = [];
  const animation = name => {
    const handle = {name, cancel() { cancelled.push(name); }};
    return handle;
  };
  const piece = (name, height = 64) => ({
    inert:false,
    classList:{add(value) { log.push(['class-add', name, value]); }, remove(value) { log.push(['class-remove', name, value]); }},
    getBoundingClientRect:() => ({height}),
    animate(frames, options) { animated.push([name, frames, options]); log.push(['animate', name]); return animation(name); },
  });
  const rule = {className:'', attrs:{}, removed:false,
    setAttribute(key, value) { this.attrs[key] = value; },
    remove() { this.removed = true; },
    animate(frames, options) { animated.push(['rule', frames, options]); return animation('rule'); }};
  const topbar = piece('topbar');
  topbar.appendChild = child => log.push(['append', child]);
  const nodes = new Map([
    ['.search-entry', piece('surface')],
    ['.entry-submit', piece('submit')],
    ['.topbar', topbar],
    ['.topbar .topacts', piece('topacts', 0)],
    ['#workspaceSearchSlot', piece('slot', 0)],
  ]);
  const entryRoot = piece('entry');
  entryRoot.querySelector = selector => nodes.get(selector) || null;
  const workspaceRoot = piece('workspace');
  const document = viewDocument ? {
    querySelector: selector => nodes.get(selector) || null,
    createElement() { log.push(['create', 'rule']); return rule; },
  } : {querySelector: () => null};
  return {log, animated, cancelled, rule, entryRoot, workspaceRoot, viewDocument:document,
    nodes, byName(name) { return animated.filter(entry => entry[0] === name); },
    names() { return animated.map(entry => entry[0]); }};
}

test('handoff carries nothing across: no components are cloned or paired between pages', async () => {
  const harness = handoffHarness();
  const sharedQueries = [];
  harness.entryRoot.querySelectorAll = selector => { sharedQueries.push(selector); return []; };
  harness.workspaceRoot.querySelectorAll = selector => { sharedQueries.push(selector); return []; };
  const {entryRoot, workspaceRoot, viewDocument} = harness;
  const result = await transitionEntryToWorkspace({entryRoot, workspaceRoot, viewDocument,
    prepareWorkspace() {}, hide() {}});
  assert.deepEqual(result, {groupTransition:[], tagTransition:[]});
  assert.deepEqual(sharedQueries, [], 'the entry and the workspace are never cross-measured');
  assert.equal(harness.names().includes('workspace'), false, 'the destination is never animated as a whole');
});

test('every piece leaves on one timeline and the cut lands on a still workspace', async () => {
  const harness = handoffHarness();
  const order = [];
  let hidden = 0;
  const pending = transitionEntryToWorkspace({
    entryRoot:harness.entryRoot, workspaceRoot:harness.workspaceRoot, viewDocument:harness.viewDocument,
    prepareWorkspace() { order.push('prepare'); },
    hide() { order.push('hide'); hidden++; },
  });
  assert.deepEqual(order, ['prepare'], 'the destination is rendered before the gesture starts');
  assert.equal(hidden, 0, 'the entry holds the screen while its own pieces leave');
  assert.equal(harness.entryRoot.inert, true);
  assert.equal(harness.workspaceRoot.inert, true);
  await pending;
  assert.equal(hidden, 1, 'the entry is removed exactly once');
  assert.equal(harness.entryRoot.inert, false);
  assert.equal(harness.workspaceRoot.inert, false);

  // Press, hairline, page copy, masthead cluster, paper: one shared vocabulary
  // of fades and one drawn line — no component travels between layouts.
  assert.deepEqual(harness.names(), ['submit', 'rule', 'surface', 'topacts', 'entry', 'topacts', 'slot', 'rule']);
  const [, , pressOptions] = harness.byName('submit')[0];
  assert.equal(pressOptions.duration, 170, 'the pressed action answers first');
  const [, drawFrames] = harness.byName('rule')[0];
  assert.deepEqual(drawFrames.map(frame => frame.transform), ['scaleX(0)', 'scaleX(1)'], 'the hairline is drawn, not faded in');
  const [, liftFrames, liftOptions] = harness.byName('surface')[0];
  assert.equal(liftFrames.at(-1).opacity, 0);
  assert.equal(liftFrames.at(-1).transform, 'translateY(-10px)', 'the page copy lifts a few pixels and leaves');
  assert.equal(liftOptions.duration, 220, 'a short, single-beat exit');
  const [, paperFrames, paperOptions] = harness.byName('entry')[0];
  assert.deepEqual(paperFrames, [{opacity:1}, {opacity:0}], 'the bare sheet only fades');
  assert.equal(paperOptions.delay + paperOptions.duration, 460, 'the cut waits for the paper to be gone');
  // The masthead crosses the cut: its cluster fades through, and the field only
  // appears once it owns the slot.
  const clusters = harness.byName('topacts');
  assert.deepEqual(clusters[0][1], [{opacity:1}, {opacity:0}]);
  assert.deepEqual(clusters[1][1], [{opacity:0}, {opacity:1}]);
  assert.deepEqual(harness.byName('slot')[0][1], [{opacity:0}, {opacity:1}]);
});

test('the entry stays mounted and both regions inert until the paper is gone', async () => {
  const harness = handoffHarness();
  let hidden = false;
  const pending = transitionEntryToWorkspace({
    entryRoot:harness.entryRoot, workspaceRoot:harness.workspaceRoot, viewDocument:harness.viewDocument,
    prepareWorkspace() {}, hide() { hidden = true; },
  });
  assert.equal(harness.entryRoot.inert, true);
  assert.equal(harness.workspaceRoot.inert, true);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(hidden, false, 'the opaque sheet still covers the workspace mid-gesture');
  assert.equal(harness.entryRoot.inert, true);
  assert.equal(harness.workspaceRoot.inert, true);
  await pending;
  assert.equal(hidden, true);
  assert.equal(harness.entryRoot.inert, false);
  assert.equal(harness.workspaceRoot.inert, false);
});

test('the destination never re-enters: the sidebar and the list are left alone', async () => {
  const harness = handoffHarness();
  const workspaceNodes = new Map([['#sidebar', harness.entryRoot], ['#papers', harness.entryRoot]]);
  harness.workspaceRoot.querySelector = selector => workspaceNodes.get(selector) || null;
  await transitionEntryToWorkspace({entryRoot:harness.entryRoot, workspaceRoot:harness.workspaceRoot,
    viewDocument:harness.viewDocument, prepareWorkspace() {}, hide() {}});
  assert.equal(harness.names().includes('workspace'), false);
  assert.deepEqual(harness.log.filter(entry => entry[0] === 'animate' && entry[1] === 'workspace'), []);
});

test('guidance modes press their action and lift on the same timeline', async () => {
  const harness = handoffHarness();
  harness.nodes.delete('.entry-submit');
  harness.nodes.set('.entry-guidance-actions .btn', {animate(frames, options) {
    harness.animated.push(['action', frames, options]); return {cancel() {}};
  }});
  await transitionEntryToWorkspace({entryRoot:harness.entryRoot, workspaceRoot:harness.workspaceRoot,
    viewDocument:harness.viewDocument, prepareWorkspace() {}, hide() {}});
  assert.deepEqual(harness.names().slice(0, 3), ['action', 'rule', 'surface'],
    'the guidance page runs the same press, line and lift');
  assert.equal(harness.byName('surface')[0][2].duration, 220);
});

test('a broken animation still cleans up inert state, the rule and the entry', async () => {
  const harness = handoffHarness();
  harness.entryRoot.animate = () => { throw new Error('animation aborted'); };
  let hides = 0;
  let prepares = 0;
  try {
    await transitionEntryToWorkspace({entryRoot:harness.entryRoot, workspaceRoot:harness.workspaceRoot,
      viewDocument:harness.viewDocument,
      prepareWorkspace() { prepares++; }, hide() { hides++; }});
  } catch (error) { /* Rejections surface to the controller's error path. */ }
  assert.equal(prepares, 1);
  assert.equal(hides, 1);
  assert.equal(harness.entryRoot.inert, false);
  assert.equal(harness.workspaceRoot.inert, false);
  assert.equal(harness.rule.removed, true, 'the drawn hairline never outlives the gesture');
  assert.deepEqual(harness.log.filter(entry => entry[0].startsWith('class-remove')).map(entry => entry[2]),
    ['entry-transitioning', 'entry-handoff']);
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
