import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderSearchField, SEARCH_ICON} from '../web/ui/search-field.mjs';

test('SearchField variants share the shell and icon while keeping inputs independent', () => {
  const hero = renderSearchField({variant:'hero', id:'entryKeyword', placeholder:'标题', label:'关键词', value:'alpha', name:'q', inputMode:'search'});
  const compact = renderSearchField({id:'search', placeholder:'搜索文献', shortcut:true});
  for (const markup of [hero, compact]) {
    assert.match(markup, /data-shared="search-field"/);
    assert.match(markup, /class="search-field-control"/);
    assert.ok(markup.includes(SEARCH_ICON));
    assert.doesNotMatch(markup, /<button/);
  }
  assert.match(hero, /data-variant="hero"/);
  assert.match(compact, /data-variant="compact"/);
  assert.match(hero, /id="entryKeyword"/);
  assert.match(hero, /name="q" inputmode="search"/);
  assert.match(compact, /id="search"/);
  assert.equal(hero.includes('aria-keyshortcuts'), false);
  assert.match(compact, /aria-keyshortcuts="\/"/);
});

test('SearchField escapes values and requires an input identity', () => {
  assert.throws(() => renderSearchField({placeholder:'missing id'}), /requires an input id/);
  const markup = renderSearchField({id:'q"<', value:'"<&', placeholder:'a"<', label:"a'b", describedBy:'hint"<'});
  assert.match(markup, /id="q&quot;&lt;"/);
  assert.match(markup, /value="&quot;&lt;&amp;"/);
  assert.match(markup, /placeholder="a&quot;&lt;"/);
  assert.match(markup, /aria-label="a&#39;b"/);
  assert.match(markup, /aria-describedby="hint&quot;&lt;"/);
});
