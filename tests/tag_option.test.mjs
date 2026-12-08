import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderTagOption} from '../web/ui/tag-option.mjs';
import {renderTagChip} from '../web/ui/tag-chip.mjs';

test('TagOption shares identity and presentation while adapters keep page actions', () => {
  const markup = renderTagOption({
    tag:{id:'tag"<1', name:'Topic <one>', count:12, definition:'A "definition"'},
    color:'#336699', variant:'wide', selection:'include', showExclude:true,
    action:'entry-tag', excludeAction:'entry-exclude-tag',
    includeId:'include-1', excludeId:'exclude-1', groupId:'group-1',
    attributes:'data-entry-focus="tag-1"',
  });
  assert.match(markup, /data-shared="tag" data-shared-id="tag&quot;&lt;1"/);
  assert.match(markup, /data-variant="wide"/);
  assert.match(markup, /data-act="entry-tag" data-id="tag&quot;&lt;1" data-group="group-1"/);
  assert.match(markup, /id="include-1"/);
  assert.match(markup, /aria-pressed="true" data-selection="include"/);
  assert.match(markup, /style="--tc:#336699"/);
  assert.match(markup, /Topic &lt;one&gt;/);
  assert.match(markup, /class="tag-count">12</);
  assert.match(markup, /title="Topic &lt;one&gt; · 12 篇 · A &quot;definition&quot;"/);
  assert.match(markup, /data-act="entry-exclude-tag"/);
  assert.match(markup, /aria-pressed="false" aria-label="排除标签「Topic &lt;one&gt;」"/);
  assert.doesNotMatch(markup, /tagColor|searchModel/);
});

test('TagOption exclusion, compact and disabled states use the same structure', () => {
  const excluded = renderTagOption({tag:{id:'t', name:'T'}, selection:'exclude', showExclude:true});
  assert.match(excluded, /data-variant="compact"/);
  assert.match(excluded, /aria-pressed="false" data-selection="exclude"/);
  assert.match(excluded, /aria-pressed="true" aria-label="取消排除标签「T」"/);
  assert.match(excluded, /title="取消排除"/);
  const compact = renderTagOption({tag:{id:'t', name:'T'}});
  assert.equal((compact.match(/<button/g) || []).length, 1);
  assert.doesNotMatch(compact, /tag-exclude-toggle/);
  const disabled = renderTagOption({tag:{id:'t', name:'T', disabled:true}, showExclude:true});
  assert.equal((disabled.match(/ disabled/g) || []).length, 2);
});

test('TagOption escapes raw ids exactly once, including derived element ids', () => {
  assert.throws(() => renderTagOption({tag:{name:'missing'}}), /requires a tag id/);
  const markup = renderTagOption({tag:{id:'"<&', name:"a'b", count:'<3>'},
    includeId:'tag-toggle-"<&', excludeId:'tag-exclude-"<&'});
  assert.match(markup, /data-id="&quot;&lt;&amp;"/);
  assert.match(markup, /id="tag-toggle-&quot;&lt;&amp;"/);
  assert.doesNotMatch(markup, /&amp;quot;|&amp;lt;|&amp;amp;/);
  assert.match(markup, /a&#39;b/);
  assert.match(markup, /&lt;3&gt;/);
});

test('TagChip carries the same identity and supports include/exclude removal', () => {
  const markup = renderTagChip({tag:{id:'t"1', name:'Topic', definition:'Topic definition'}, color:'#112233',
    selection:'exclude', field:'exclude', action:'entry-remove-tag',
    className:'entry-selected-tag', attributes:'data-return-focus="option"'});
  assert.match(markup, /data-shared="tag" data-shared-id="t&quot;1" data-variant="chip"/);
  assert.match(markup, /data-act="entry-remove-tag" data-id="t&quot;1" data-field="exclude"/);
  assert.match(markup, /class="tag tag-chip entry-selected-tag"/);
  assert.match(markup, /style="--c:#112233"/);
  assert.match(markup, /aria-label="取消排除标签「Topic」"/);
  assert.match(markup, /title="取消排除 · Topic definition"/);
  assert.match(markup, /− Topic/);
  assert.match(markup, /aria-hidden="true">×</);
  const include = renderTagChip({tag:{id:'t', name:'Topic'}});
  assert.match(include, /data-field="include"/);
  assert.match(include, /aria-label="移除标签「Topic」"/);
  assert.throws(() => renderTagChip({tag:{name:'missing'}}), /requires a tag id/);
});
