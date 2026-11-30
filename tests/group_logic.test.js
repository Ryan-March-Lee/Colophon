const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'web', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
new vm.Script(script);
function grab(name){
  const match = script.match(new RegExp(`\nfunction ${name}\\([\\s\\S]*?\n}\n`));
  assert.ok(match, name);
  return match[0];
}

const functions = ['findGroupDef', 'groupPickerHTML', 'loadGroupPref', 'rememberGroup',
  'selectReaderGroup', 'readerGroupTagsHTML', 'readerTagPickerHTML'];
const setup = new Function('state', 'Retrieval', 'localStorage', 'esc',
  functions.map(grab).join('\n') + '\nreturn {' + functions.join(',') + '};');

function picker(){
  const state = {groups:[], unfiled:[], groupSel:null, readerTagEditor:null};
  const storage = new Map();
  const api = setup(state, {UNFILED:'@unfiled'}, {
    getItem:key => storage.get(key), setItem:(key, value) => storage.set(key, value)
  }, String);
  return {state, api};
}

test('首次选组，空库突出新建，旧的未分组标签仍可选', () => {
  const {state, api} = picker();
  assert.match(api.groupPickerHTML(), /class="btn primary"[^>]*>＋ 新建分组/);
  assert.doesNotMatch(api.groupPickerHTML(), /<select/);
  state.unfiled.push({name:'旧标签'});
  assert.match(api.groupPickerHTML(), /<option value="" disabled selected>选择分组/);
  assert.match(api.groupPickerHTML(), /<option value="@unfiled">未分组/);
  api.selectReaderGroup('@unfiled');
  assert.equal(api.loadGroupPref(), '@unfiled');
  assert.match(api.readerTagPickerHTML([], null), />旧标签<\/button>/);
});

test('新建分组表单结束后，空组只显示一个新建标签入口', () => {
  const {state, api} = picker();
  state.readerTagEditor = {kind:'group', draft:'新组'};
  assert.match(api.readerTagPickerHTML([], null), /创建分组/);
  assert.doesNotMatch(api.readerTagPickerHTML([], null), /rtNewTag/);
  state.groups.push({id:'new', name:'新组', tags:[]});
  api.selectReaderGroup('new');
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
