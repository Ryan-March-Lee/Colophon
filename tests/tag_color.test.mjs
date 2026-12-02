import assert from 'node:assert/strict';
import {test} from 'node:test';
import {UNFILED} from '../web/retrieval.mjs';
import {tagColor} from '../web/library/tag-color.mjs';

test('only persisted hex colors and fixed theme values reach tag styles', () => {
  assert.equal(tagColor({color:'#12aBcF'}, {color:'#001122'}), '#12aBcF');
  assert.equal(tagColor({color:''}, {color:'#001122'}), '#001122');
  assert.equal(tagColor({id:UNFILED}, {color:'#001122'}), 'var(--warn)');
  for (const color of ['', 'not "a color"', '#123456\n', 'var(--text)', 123456]) {
    assert.equal(tagColor({color}, {color}), 'var(--c-topic)');
  }
});
