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

function controllerHarness(t, {hooks = {}, reducedMotion = true, online = true, library: libraryOverrides = {}} = {}) {
  const listeners = new Map();
  const workspace = {inert:false, hidden:true};
  const classes = new Set();
  const titles = Object.fromEntries(['#resultsTitle', '#organizeTitle'].map(selector => [selector, {
    focused:false, focus() { this.focused = true; },
  }]));
  const viewDocument = {
    activeElement:null,
    querySelector(selector) { return selector === '#app' ? workspace : titles[selector] || null; },
    matchMedia:() => ({matches:reducedMotion}),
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

test('view-transition handoff keeps both regions inert until it finishes', async () => {
  const entryRoot = {inert:false, animate() {}};
  const workspaceRoot = {inert:false};
  let finish;
  let update;
  let hidden = false;
  let prepared = false;
  const viewDocument = {startViewTransition(callback) {
    update = callback;
    return {finished:new Promise(resolve => { finish = resolve; })};
  }};
  const pending = transitionEntryToWorkspace({entryRoot, workspaceRoot, viewDocument,
    prepareWorkspace() { prepared = true; },
    hide() { hidden = true; assert.equal(prepared, true); }});
  assert.equal(entryRoot.inert, true);
  assert.equal(workspaceRoot.inert, true);
  update();
  assert.equal(hidden, true);
  assert.equal(entryRoot.inert, true);
  assert.equal(workspaceRoot.inert, true);
  finish();
  await pending;
  assert.equal(entryRoot.inert, false);
  assert.equal(workspaceRoot.inert, false);
});

test('WAAPI fallback overlaps a visible entry and prepared workspace, then hides once', async () => {
  const entryRoot = {inert:false, classList:{add() {}, remove() {}}};
  const workspaceRoot = {inert:false, hidden:true};
  const calls = [];
  const finishAnimations = [];
  entryRoot.animate = (frames, options) => {
    calls.push(['entry-animate', frames, options]);
    return {finished:new Promise(resolve => finishAnimations.push(resolve)), cancel() {}};
  };
  workspaceRoot.animate = frames => {
    calls.push(['workspace-animate', frames]);
    return {finished:new Promise(resolve => finishAnimations.push(resolve)), cancel() {}};
  };
  const pending = transitionEntryToWorkspace({entryRoot, workspaceRoot,
    prepareWorkspace() { workspaceRoot.hidden = false; calls.push('prepare'); },
    hide() { calls.push('hide'); }});
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[0] : call), ['prepare', 'entry-animate', 'workspace-animate']);
  assert.equal(entryRoot.inert, true);
  assert.equal(workspaceRoot.inert, true);
  assert.equal(workspaceRoot.hidden, false);
  for (const finish of finishAnimations) finish();
  await pending;
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[0] : call), ['prepare', 'entry-animate', 'workspace-animate', 'hide']);
});

test('rejected view transition falls back without hiding twice or leaving inert state', async () => {
  const entryRoot = {inert:false, classList:{add() {}, remove() {}}, animate() {
    return {finished:Promise.resolve(), cancel() {}};
  }};
  const workspaceRoot = {inert:false, animate() {
    return {finished:Promise.resolve(), cancel() {}};
  }};
  let hides = 0;
  let prepares = 0;
  await transitionEntryToWorkspace({entryRoot, workspaceRoot,
    viewDocument:{startViewTransition(callback) {
      callback();
      return {finished:Promise.reject(new Error('transition aborted'))};
    }},
    prepareWorkspace() { prepares++; },
    hide() { hides++; },
  });
  assert.equal(prepares, 1);
  assert.equal(hides, 1);
  assert.equal(entryRoot.inert, false);
  assert.equal(workspaceRoot.inert, false);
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
