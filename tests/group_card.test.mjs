import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderGroupCard} from '../web/ui/group-card.mjs';
import {UNFILED} from '../web/retrieval.mjs';

const group = {
  id:'group-1', name:'Topic <group>', color:'#336699', foot:'12 篇',
  tags:[1, 2, 3, 4, 5].map(n => ({id:'tag-' + n, name:'Tag ' + n, count:n})),
};

test('GroupCard variants share shell, header, color and stable identity', () => {
  for (const layout of ['wide', 'compact']) {
    const markup = renderGroupCard({group, layout, countMode:layout === 'wide' ? 'absolute' : 'contextual',
      selectionFor:id => id === 'tag-1' ? 'include' : id === 'tag-2' ? 'exclude' : null,
      countFor:id => 10 + Number(id.slice(-1)), showExclude:true});
    assert.match(markup, /data-shared="tag-group" data-shared-id="group-1"/);
    assert.match(markup, /class="group-card"/);
    assert.match(markup, new RegExp('data-variant="' + layout + '"'));
    assert.match(markup, new RegExp('data-count-mode="' + (layout === 'wide' ? 'absolute' : 'contextual') + '"'));
    assert.match(markup, /style="--gc:#336699"/);
    assert.match(markup, /class="group-card-name" title="Topic &lt;group&gt;">Topic &lt;group&gt;/);
    assert.match(markup, /class="group-card-foot">12 篇/);
    assert.match(markup, /data-selection="include"/);
    assert.match(markup, /data-selection="exclude"/);
    assert.match(markup, /class="tag-count">11</);
    assert.doesNotMatch(markup, /#searchEntry|#sidebar|library\.|tagColor|searchModel/);
  }
});

test('wide visibility uses the allocated limit and zero omits the card', () => {
  const markup = renderGroupCard({group, visibleLimit:2});
  assert.equal((markup.match(/data-shared="tag"/g) || []).length, 2);
  assert.doesNotMatch(markup, /group-card-more/);
  assert.equal(renderGroupCard({group, visibleLimit:0}), '');
  const empty = renderGroupCard({group:{...group, tags:[]}, visibleLimit:2});
  assert.match(empty, /data-shared-id="group-1"/);
  assert.match(empty, /class="group-card-empty">暂无标签/);
});

test('compact defaults to four items and expands or collapses all tags', () => {
  const collapsed = renderGroupCard({group, layout:'compact'});
  assert.equal((collapsed.match(/data-shared="tag"/g) || []).length, 4);
  assert.doesNotMatch(collapsed, /tag-5/);
  assert.match(collapsed, /data-act="group-expand" data-group="group-1" aria-expanded="false"/);
  assert.match(collapsed, />\+1<\/button>/);
  const expanded = renderGroupCard({group, layout:'compact', expanded:true});
  assert.equal((expanded.match(/data-shared="tag"/g) || []).length, 5);
  assert.match(expanded, /data-expanded="true"/);
  assert.match(expanded, /aria-expanded="true"[^>]*>收起<\/button>/);
  const empty = renderGroupCard({group:{...group, tags:[]}, layout:'compact', emptyText:'此组暂无标签'});
  assert.match(empty, /data-shared-id="group-1"/);
  assert.match(empty, /此组暂无标签/);
  assert.doesNotMatch(empty, /group-card-more/);
});

test('unfiled groups use the stable kernel identity and keep a layout-safe mark', () => {
  const markup = renderGroupCard({group:{...group, id:UNFILED, name:'未分组'}, layout:'compact'});
  assert.match(markup, /data-shared-id="@unfiled"/);
  assert.match(markup, /group-card-unfiled/);
  assert.match(markup, /class="group-card-mark">整理/);
  assert.match(markup, /class="group-card-name" title="未分组">未分组/);
});

test('GroupCard escapes model values once and supports page-owned actions and attributes', () => {
  assert.throws(() => renderGroupCard({group:{name:'missing'}}), /requires a group id/);
  assert.throws(() => renderGroupCard({group, visibleLimit:-1}), /non-negative integer/);
  assert.throws(() => renderGroupCard({group, visibleLimit:1.5}), /non-negative integer/);
  assert.throws(() => renderGroupCard({group, layout:'other'}), /layout must be/);
  assert.throws(() => renderGroupCard({group, countMode:'other'}), /countMode must be/);
  const markup = renderGroupCard({group:{...group, id:'g"<&', name:'a\'b'}, layout:'compact',
    action:'entry-tag', excludeAction:'entry-exclude-tag', expandAction:'entry-expand',
    showExclude:true, includeIdPrefix:'toggle-"<&', excludeIdPrefix:'exclude-"<&',
    tagAttributes:'data-entry-focus="tag"', excludeAttributes:'data-entry-focus="exclude"',
    className:'adapter-class', attributes:'data-adapter="group"',
    emptyText:'', emptyAttributes:'data-empty="true"'});
  assert.match(markup, /data-shared-id="g&quot;&lt;&amp;"/);
  assert.match(markup, /title="a&#39;b">a&#39;b/);
  assert.match(markup, /data-act="entry-tag"/);
  assert.match(markup, /data-act="entry-exclude-tag"/);
  assert.match(markup, /data-act="entry-expand"/);
  assert.match(markup, /id="toggle-&quot;&lt;&amp;tag-1"/);
  assert.match(markup, /id="exclude-&quot;&lt;&amp;tag-1"/);
  assert.match(markup, /data-entry-focus="tag"/);
  assert.match(markup, /data-entry-focus="exclude"/);
  assert.match(markup, /group-card adapter-class/);
  assert.match(markup, /data-adapter="group"/);
  assert.doesNotMatch(markup, /&amp;quot;|&amp;lt;|&amp;amp;/);
});
