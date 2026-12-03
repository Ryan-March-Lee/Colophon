import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createLibrary} from '../web/library/store.mjs';

const json = (body, status = 200) => ({ok:status < 300, status, json:async () => structuredClone(body)});
const paper = {id:'p', note:'old', starred:false, needsReview:true,
  tags:{topic:['One', 'Two']}, topicIds:['t1', 't2'], topicGroups:['g1', null]};
const items = (...items) => json({items});

async function fixture() {
  const held = [];
  let respond = () => items(paper);
  const library = createLibrary({onSaveError:() => {}, request:(url, options) => respond(url, options)});
  await library.refreshPapers();
  respond = (url, options) => new Promise(resolve => held.push({url, options, resolve}));
  return {library, held};
}

for (const timing of ['debouncing', 'in flight', 'saved', 'failed', 'dirty at start']) {
  test(`refresh preserves optimistic note and star when ${timing}`, async () => {
    const {library, held} = await fixture();
    const before = library.getPaper('p');
    const edit = () => library.schedulePatch('p', {note_md:'local', starred:true});
    let writing;
    if (timing === 'dirty at start') edit();
    const reading = library.refreshPapers();
    if (timing !== 'dirty at start') edit();
    if (timing !== 'debouncing') {
      writing = library.flushPendingWrites();
      await Promise.resolve();
      if (timing === 'failed') {
        held[1].resolve(json({}, 500));
        await assert.rejects(writing, /保存失败/);
      } else if (timing !== 'in flight') {
        held[1].resolve(json({}));
        await writing;
      }
    }
    held[0].resolve(items({...paper, title:'Fresh metadata'}));
    await reading;
    assert.equal(before.note, 'old');
    assert.equal(library.getPaper('p').note, 'local');
    assert.equal(library.getPaper('p').starred, true);
    assert.equal(library.getPaper('p').title, 'Fresh metadata');
    assert.throws(() => library.getPaper('p').tags.topic.push('New'), TypeError);

    if (timing === 'in flight') held[1].resolve(json({}));
    else if (timing === 'failed' || timing === 'debouncing') {
      writing = library.flushPendingWrites();
      await Promise.resolve();
      const request = held.at(-1);
      assert.deepEqual(JSON.parse(request.options.body), {note_md:'local', starred:true});
      request.resolve(json({}));
    }
    await writing;
    const subsequent = library.refreshPapers();
    held.at(-1).resolve(items({...paper, note:'server'}));
    await subsequent;
    assert.equal(library.getPaper('p').note, 'server');
    assert.equal(library.getPaper('p').starred, false);
  });
}

test('stale reads cannot resurrect a deleted paper or tag', async () => {
  const {library, held} = await fixture();
  const reading = library.refreshPapers();
  const readingGroups = library.refreshGroups();
  const deleting = library.deletePaper('p');
  assert.equal(held[2].options.headers['X-Colophon-Delete'], 'permanent');
  held[2].resolve(json({ok:true}));
  await deleting;
  library.removeTag('t1');
  held[0].resolve(items(paper, {...paper, id:'other'}));
  held[1].resolve(json({groups:[{id:'g', tags:[{id:'t1'}, {id:'t2'}]}]}));
  await Promise.all([reading, readingGroups]);
  assert.equal(library.getPaper('p'), null);
  assert.deepEqual(library.getPaper('other').topicIds, ['t2']);
  assert.deepEqual(library.getPaper('other').tags.topic, ['Two']);
  assert.deepEqual(library.getPaper('other').topicGroups, [null]);
  const freshGroups = library.refreshGroups();
  held.at(-1).resolve(json({groups:[{id:'g', tags:[{id:'t1'}, {id:'t2'}]}]}));
  await freshGroups;
  assert.equal(library.findTag('t1'), null);
  assert.equal(library.findGroup('g').count, 1);
});

test('confirmed topic updates keep all three topic arrays aligned through older reads and deletion', async () => {
  const {library, held} = await fixture();
  const before = library.getPaper('p');
  const reading = library.refreshPapers();
  const saved = {...paper, tags:{topic:['Two', 'Three']}, topicIds:['t2', 't3'],
    topicGroups:[null, 'g3'], needsReview:false};
  const assertTopics = (entry, names, ids, groups) => {
    assert.deepEqual(entry.tags.topic, names);
    assert.deepEqual(entry.topicIds, ids);
    assert.deepEqual(entry.topicGroups, groups);
    assert.ok(Object.isFrozen(entry.topicGroups));
  };
  library.applyPaperTags('p', saved);
  assertTopics(library.getPaper('p'), ['Two', 'Three'], ['t2', 't3'], [null, 'g3']);
  held[0].resolve(items({...paper, title:'Fresh metadata'}));
  await reading;
  assertTopics(library.getPaper('p'), ['Two', 'Three'], ['t2', 't3'], [null, 'g3']);
  assert.equal(library.getPaper('p').needsReview, false);
  assert.equal(library.getPaper('p').title, 'Fresh metadata');
  const groups = library.refreshGroups();
  held.at(-1).resolve(json({groups:[{id:'g3', tags:[{id:'t3'}]}, {id:'g4', tags:[]}]}));
  await groups;

  const beforeMove = library.getPaper('p');
  const readingBeforeMove = library.refreshPapers();
  library.moveTag('t3', 'g4');
  held.at(-1).resolve(items(saved));
  await readingBeforeMove;
  assertTopics(library.getPaper('p'), ['Two', 'Three'], ['t2', 't3'], [null, 'g4']);
  assertTopics(beforeMove, ['Two', 'Three'], ['t2', 't3'], [null, 'g3']);
  library.removeTag('t2');
  assertTopics(library.getPaper('p'), ['Three'], ['t3'], ['g4']);
  assertTopics(before, ['One', 'Two'], ['t1', 't2'], ['g1', null]);
});

test('a slower refresh cannot replace a newer snapshot', async () => {
  const {library, held} = await fixture();
  const older = library.refreshPapers();
  const newer = library.refreshPapers();
  held[1].resolve(items({...paper, note:'new'}));
  await newer;
  held[0].resolve(items(paper));
  await older;
  assert.equal(library.getPaper('p').note, 'new');
});

test('confirmed metadata preserves local notes and topics and survives an older read', async () => {
  const {library, held} = await fixture();
  library.schedulePatch('p', {note_md:'local note', starred:true});
  const reading = library.refreshPapers();
  library.applyPaperMetadata({...paper, title:'Saved title', needsReview:false,
    tags:{topic:['Old topic'], org:['New lab']}});
  held[0].resolve(items({...paper, title:'Stale title'}));
  await reading;
  const current = library.getPaper('p');
  assert.equal(current.title, 'Saved title');
  assert.equal(current.needsReview, false);
  assert.equal(current.note, 'local note');
  assert.equal(current.starred, true);
  assert.deepEqual(current.tags.org, ['New lab']);
  assert.deepEqual(current.tags.topic, paper.tags.topic);
  const writing = library.flushPendingWrites();
  await Promise.resolve();
  held[1].resolve(json({}));
  await writing;
});
