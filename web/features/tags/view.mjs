import {UNFILED} from '../../retrieval.mjs';
import {tagColor} from '../../library/tag-color.mjs';

export function renderTagSettings(section, {groups, unfiled}, esc){
  const tagCount = groups.reduce((n, g) => n + g.tags.length, unfiled.length);

  const tagPill = function(t, color){
    const def = (t.definition || '').trim();
    const hint = def || '还没有一句话定义';
    const id = esc(t.id);
    const moveLabel = esc('移动标签「' + t.name + '」');
    const renameLabel = esc('重命名标签「' + t.name + '」');
    const deleteLabel = esc('删除标签「' + t.name + '」');
    return '<span class="tag" style="--c:' + color + '" title="' + esc(hint) + '">' +
      (groups.length ? '<button class="tagx tagmove" data-act="pick-tag-group" data-id="' + id +
        '" data-tag-drag draggable="true" title="' + moveLabel + '（可拖拽）" aria-label="' + moveLabel + '">' +
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
        '<circle cx="9" cy="5" r="1.5"/><circle cx="15" cy="5" r="1.5"/><circle cx="9" cy="12" r="1.5"/>' +
        '<circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="19" r="1.5"/><circle cx="15" cy="19" r="1.5"/></svg></button>' : '') +
      '<button class="taglabel defopen" data-act="tag-def" data-id="' + id + '" data-name="' + esc(t.name) + '">' + esc(t.name) + '</button>' +
      '<b>' + t.count + '</b>' +
      '<button class="tagx tagrename" data-act="tag-rename" data-id="' + id + '" title="' + renameLabel + '" aria-label="' + renameLabel + '">' +
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
        '<path d="m15 5 4 4M4 20l4-1L20 7l-4-4L4 15z"/></svg></button>' +
      '<button class="tagx" data-act="del-tag" data-id="' + id + '" data-name="' + esc(t.name) + '" data-count="' + t.count +
        '" title="' + deleteLabel + '" aria-label="' + deleteLabel + '">×</button></span>';
  };

  const groupsHTML = groups.map(function(g){
    const vals = g.tags.slice().sort(function(a,b){ return b.count - a.count || a.name.localeCompare(b.name,'zh'); });
    const color = tagColor(g);
    return '<section class="libgroup" data-tag-drop="' + esc(g.id) + '" style="--c:' + color + '">' +
      '<div class="libhead"><span>' + esc(g.name) + '</span><span>' + (vals.length ? vals.length + ' 个' : '空组') + '</span></div>' +
      '<div class="libvals">' + (vals.length
        ? vals.map(function(t){
            return tagPill(t, color);
          }).join('')
        : '<span class="none">还没有标签。打标时选这个组，标签就落进来。</span>') +
      '</div>' +
      '<div class="libacts">' +
        '<button class="linkbtn" data-act="del-group" data-id="' + esc(g.id) + '" data-name="' + esc(g.name) + '">删除组</button>' +
      '</div>' +
    '</section>';
  }).join('');

  const unfiledHTML = '<section class="libgroup" data-tag-drop="' + UNFILED + '" style="--c:var(--warn)">' +
    '<div class="libhead"><span>未分组</span><span>' + (unfiled.length || '无') + '</span></div>' +
    '<div class="libvals">' + (unfiled.length
      ? unfiled.map(function(t){
          return tagPill(t, 'var(--warn)');
        }).join('')
      : '<span class="none">没有落在未分组的标签。</span>') +
    '</div>' +
  '</section>';

  const groupCount = groups.length;

  section.innerHTML = '<h4>标签库</h4><p class="settings-sub">标签 ' + tagCount + ' · ' + groupCount + ' 个组</p>' +
    '<section>' +
      '<div class="slabel">分组 <button class="linkbtn" data-act="new-group" style="margin-left:auto">＋ 新建组</button></div>' +
      groupsHTML + unfiledHTML +
    '</section>' +
    '<section>' +
       '<div class="slabel">数据清洗 <span class="hint">作者 / 单位的脏写法</span>' +
         '<button class="linkbtn" data-act="open-clean" style="margin-left:auto">检查</button></div>' +
       '<p class="hintline" style="margin:0">PDF 抽字会把上标、重音、邮箱和正文片段粘进作者名；单位常有 HTML 实体和截断。检查后逐条确认，不会自动写库。</p>' +
    '</section>';
}
