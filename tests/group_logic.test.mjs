import assert from 'node:assert/strict';
import {test} from 'node:test';
import {UNFILED} from '../web/retrieval.mjs';
import {createReaderTagPicker} from '../web/features/reader/tag-picker.mjs';

function picker(options = {}){
  const tree = options.tree || {groups:[], unfiled:[]};
  const storage = new Map();
  const listeners = new Map();
  const paper = options.paper || {id:'paper'};
  const focused = [];
  const findGroupDef = id => id === UNFILED
    ? {id, name:'未分组', color:'var(--warn)', tags:tree.unfiled}
    : tree.groups.find(group => group.id === id) || null;
  const api = createReaderTagPicker({
    getTagTree:() => tree,
    root:{
      querySelector:selector => options.querySelector?.(selector) || {focus:() => focused.push(selector), remove() {}},
      querySelectorAll:selector => options.querySelectorAll?.(selector) || [],
      addEventListener:(type, listener) => listeners.set(type, listener),
    },
    escapeHTML:String,
    storage:{getItem:key => storage.get(key), setItem:(key,value) => storage.set(key,value)},
    findGroupDef,
    getPaper:() => paper,
    isOnline:() => options.isOnline ?? false,
    createGroup:async name => {
      const group = {id:'new', name, tags:[]};
      tree.groups.push(group);
      return group;
    },
    persistTag:options.persistTag || (async () => {}),
    renderSide:options.renderSide || (() => {}),
    renderLibrary:options.renderLibrary || (() => {}),
    showError:() => {},
    toggleStar:options.toggleStar || (() => {}),
    openLibrary:options.openLibrary || (() => {}),
    onTagSaved:options.onTagSaved,
  });
  return {tree, api, listeners, focused, storage};
}

test('首次选组，未分组不覆盖记忆的组，旧的未分组标签仍可选', () => {
  const {tree, api, storage} = picker();
  assert.match(api.groupPickerHTML(), /class="btn primary"[^>]*>＋ 新建分组/);
  assert.doesNotMatch(api.groupPickerHTML(), /<select/);
  tree.unfiled.push({name:'旧标签'});
  assert.match(api.groupPickerHTML(), /<option value="" disabled selected>选择分组/);
  assert.match(api.groupPickerHTML(), /<option value="@unfiled">未分组/);
  tree.groups.push({id:'saved', name:'已记忆', tags:[]});
  storage.set('colophon.group', 'saved');
  api.selectReaderGroup('@unfiled');
  assert.equal(api.loadGroupPref(), 'saved');
  assert.equal(storage.get('colophon.group'), 'saved');
  assert.match(api.readerTagPickerHTML([], null), />旧标签<\/button>/);
});

test('恢复有效的已保存分组；丢失的分组回落为空选择', () => {
  const {tree, api, storage} = picker();
  tree.groups.push({id:'saved', name:'已保存', tags:[]});
  storage.set('colophon.group', 'saved');
  api.syncGroups();
  assert.match(api.groupPickerHTML(), /<option value="saved" selected>/);

  tree.groups = [];
  api.syncGroups();
  assert.doesNotMatch(api.groupPickerHTML(), /selected>已保存/);
});

test('新建分组表单提交后，选择新组且空组只显示一个新建标签入口', async () => {
  const {tree, api, listeners} = picker();
  listeners.get('click')({
    target:{closest:() => ({dataset:{act:'rt-new-group'}})},
    stopPropagation() {},
  });
  listeners.get('input')({target:{id:'rtName', value:'新组'}, stopPropagation() {}});
  const submitted = listeners.get('submit')({
    target:{id:'rtEditor'}, stopPropagation() {}, preventDefault() {},
  });
  await submitted;
  assert.equal(tree.groups[0].name, '新组');
  const panel = api.readerTagPickerHTML([], null);
  assert.match(panel, /<option value="new" selected>/);
  assert.match(panel, />＋ 新建标签<\/button>/);
  assert.doesNotMatch(panel, /rt-quick|<form/);
});

test('组内展示全部标签，已加气泡禁用，加号在末尾', () => {
  const {api} = picker();
  const tags = Array.from({length:15}, (_, i) => ({name:'Tag ' + i, count:15 - i}));
  const panel = api.readerGroupTagsHTML(['Tag 5'], null, {name:'方法', tags});
  assert.equal((panel.match(/data-act="rt-quick"/g) || []).length, 15);
  assert.match(panel, /data-name="Tag 5"[^>]* disabled aria-label="Tag 5，已添加"[^>]*><span[^>]*>✓/);
  assert.match(panel, /id="rtNewTag"[^>]*>＋<\/button><\/div>$/);
  const updated = api.readerGroupTagsHTML([], null, {name:'方法', tags:tags.map(tag => ({...tag, count:0}))});
  const order = markup => Array.from(markup.matchAll(/data-name="([^"]+)"/g), match => match[1]);
  assert.deepEqual(order(panel), order(updated));
});

test('阅读器标签记录全部待处理项并在请求完成后清理', async () => {
  const resolveWrites = new Map();
  const persisted = [];
  const buttons = [
    {disabled:false, dataset:{act:'rt-quick', name:'A'}},
    {disabled:false, dataset:{act:'rt-quick', name:'B'}},
  ];
  const {api, listeners} = picker({
    isOnline:true,
    querySelectorAll:() => buttons,
    persistTag:(paperId, name) => {
      persisted.push({paperId, name});
      return new Promise(resolve => resolveWrites.set(name, resolve));
    },
  });
  api.selectReaderGroup('group');
  const click = button => listeners.get('click')({
    target:{closest:() => button},
    stopPropagation() {},
  });
  const firstSave = click(buttons[0]);
  const secondSave = click(buttons[1]);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(persisted, [{paperId:'paper', name:'A'}, {paperId:'paper', name:'B'}]);
  assert.deepEqual([...api.pendingTags('paper')], [['A', true], ['B', true]]);
  resolveWrites.get('A')();
  resolveWrites.get('B')();
  await Promise.all([firstSave, secondSave]);
  assert.equal(api.pendingTags('paper').size, 0);
});

test('标签写入失败保留表单草稿、显示可重试错误并清理忙碌状态', async () => {
  const {tree, api, listeners} = picker({
    isOnline:true,
    persistTag:async () => { throw new Error('网络暂不可用'); },
  });
  tree.groups.push({id:'saved', name:'已保存', tags:[]});
  api.selectReaderGroup('saved');
  listeners.get('click')({
    target:{closest:() => ({dataset:{act:'rt-new-tag'}})},
    stopPropagation() {},
  });
  listeners.get('input')({target:{id:'rtName', value:'保留草稿'}, stopPropagation() {}});
  await listeners.get('submit')({
    target:{id:'rtEditor'}, stopPropagation() {}, preventDefault() {},
  });

  const panel = api.readerTagPickerHTML([], new Map());
  assert.match(panel, /value="保留草稿"/);
  assert.match(panel, /网络暂不可用/);
  assert.doesNotMatch(panel, /保存中…/);
  assert.equal(api.pendingTags('paper').size, 0);
});

test('快捷添加和本文移除都由阅读器模块序列化到标签服务', async () => {
  const tree = {groups:[{id:'saved', name:'已保存', tags:[]}], unfiled:[]};
  const paper = {id:'paper', tags:{topic:[]}, topicIds:[]};
  const buttons = [
    {disabled:false, dataset:{act:'rt-quick', name:'topic'}},
    {disabled:false, dataset:{act:'rt-del-tag', name:'topic'}},
  ];
  const writes = [];
  const savedEvents = [];
  const {api, listeners} = picker({
    paper,
    isOnline:true,
    querySelectorAll:() => buttons,
    persistTag:async (itemId, name, options) => writes.push({itemId, name, options}),
    onTagSaved:(...event) => savedEvents.push(event),
  });
  api.selectReaderGroup('saved');
  const click = button => listeners.get('click')({
    target:{closest:() => button},
    stopPropagation() {},
  });

  await click(buttons[0]);
  await click(buttons[1]);
  assert.deepEqual(writes, [
    {itemId:'paper', name:'topic', options:{groupId:'saved', remove:false}},
    {itemId:'paper', name:'topic', options:{groupId:'saved', remove:true}},
  ]);
  assert.equal(api.pendingTags('paper').size, 0);
  assert.deepEqual(savedEvents, [['paper', true, false], ['paper', true, true]]);
});

test('取消草稿与切换到冲突提示中的已有分组由面板模块处理', async () => {
  const tree = {groups:[
    {id:'saved', name:'原分组', tags:[]},
    {id:'other', name:'已有分组', tags:[]},
  ], unfiled:[]};
  const {api, listeners} = picker({
    tree,
    isOnline:true,
    persistTag:async () => {
      throw Object.assign(new Error('该标签已在已有分组'), {groupId:'other'});
    },
  });
  api.syncGroups();
  api.selectReaderGroup('saved');
  const click = action => listeners.get('click')({
    target:{closest:() => ({dataset:{act:action}})},
    stopPropagation() {},
  });

  click('rt-new-tag');
  listeners.get('input')({target:{id:'rtName', value:'topic'}, stopPropagation() {}});
  await listeners.get('submit')({target:{id:'rtEditor'}, stopPropagation() {}, preventDefault() {}});
  assert.match(api.readerTagPickerHTML([], new Map()), /data-act="rt-switch-group"/);
  click('rt-switch-group');
  assert.match(api.groupPickerHTML(), /<option value="other" selected>/);
  assert.doesNotMatch(api.readerTagPickerHTML([], new Map()), /<form/);

  click('rt-new-tag');
  click('rt-cancel-editor');
  assert.doesNotMatch(api.readerTagPickerHTML([], new Map()), /<form/);
});

test('阅读器 rt 动作由阅读器模块分派，星标更新后焦点仍在按钮上', () => {
  const actions = [];
  const focused = [];
  const {listeners} = picker({
    toggleStar:itemId => actions.push(['star', itemId]),
    openLibrary:() => actions.push(['library']),
    renderLibrary:() => actions.push(['render']),
    querySelector:selector => ({focus:() => focused.push(selector)}),
    querySelectorAll:() => [],
  });
  for (const action of ['rt-star', 'rt-open-lib']) {
    let stopped = false;
    listeners.get('click')({
      target:{closest:() => ({dataset:{act:action}})},
      stopPropagation() { stopped = true; },
    });
    assert.equal(stopped, true);
  }
  assert.deepEqual(actions, [['star','paper'], ['render'], ['library']]);
  assert.deepEqual(focused, ['[data-act="rt-star"]']);
});

test('没有待处理标签时 pendingTags 返回空 Map', () => {
  const {api} = picker();
  assert.deepEqual([...api.pendingTags('missing')], []);
});
