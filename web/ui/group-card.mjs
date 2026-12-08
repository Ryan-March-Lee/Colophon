import {escapeHTML} from './dom.mjs';
import {UNFILED} from '../retrieval.mjs';
import {renderTagOption} from './tag-option.mjs';

// The workspace preview and the handoff budget share one source of truth.
export const GROUP_PREVIEW_LIMIT = 6;

// Presentation only. Adapters resolve colors, counts and selection before
// rendering; the card owns only layout, visibility and shared identity.
export function renderGroupCard({
  group, layout = 'wide', countMode = 'absolute', expanded = false,
  visibleLimit = layout === 'compact' ? 4 : Number.MAX_SAFE_INTEGER,
  selectionFor = () => null, countFor = () => 0,
  showExclude = false, action = 'tag-toggle', excludeAction = 'tag-exclude',
  expandAction = 'group-expand', includeIdPrefix, excludeIdPrefix,
  tagAttributes = '', excludeAttributes = '',
  emptyText = '暂无标签', emptyAttributes = '',
  className = '', attributes = '',
} = {}) {
  if (!group?.id) throw new Error('GroupCard requires a group id');
  if (layout !== 'wide' && layout !== 'compact') {
    throw new Error('GroupCard layout must be wide or compact');
  }
  if (countMode !== 'absolute' && countMode !== 'contextual') {
    throw new Error('GroupCard countMode must be absolute or contextual');
  }
  if (typeof visibleLimit !== 'number' || !Number.isInteger(visibleLimit) || visibleLimit < 0) {
    throw new Error('GroupCard visibleLimit must be a non-negative integer');
  }

  const {id, name = '', color = 'var(--c-topic)', tags = []} = group;
  const canExpand = layout === 'compact' && tags.length > visibleLimit;
  const visible = layout === 'compact' && expanded ? tags : tags.slice(0, visibleLimit);
  // An entry-wide quota of zero removes the card, but a workspace card keeps
  // its identity and empty state so later expansion and pairing remain valid.
  if (layout === 'wide' && visibleLimit === 0) return '';
  const isUnfiled = group.isUnfiled ?? id === UNFILED;
  const options = visible.map(tag => {
    const tagVM = {...tag, count:countFor(tag.id)};
    return renderTagOption({
      tag:tagVM, color, variant:layout,
      selection:selectionFor(tag.id), showExclude, action, excludeAction,
      includeId:includeIdPrefix ? includeIdPrefix + tag.id : undefined,
      excludeId:excludeIdPrefix ? excludeIdPrefix + tag.id : undefined,
      groupId:id, className:tag.className,
      attributes:tagAttributes, excludeAttributes,
    });
  }).join('');
  const more = canExpand ? '<button class="group-card-more" type="button" data-act="' +
    escapeHTML(expandAction) + '" data-group="' + escapeHTML(id) + '"' +
    ' aria-expanded="' + expanded + '" aria-label="' +
    escapeHTML((expanded ? '收起' : '展开') + '分组「' + name + '」') + '">' +
    (expanded ? '收起' : '+' + (tags.length - visibleLimit)) + '</button>' : '';
  const foot = group.foot !== undefined && group.foot !== null && group.foot !== ''
    ? '<span class="group-card-foot">' + escapeHTML(group.foot) + '</span>' : '';
  const content = options
    ? '<div class="group-card-options">' + options + '</div>'
    : '<p class="group-card-empty"' + (emptyAttributes ? ' ' + emptyAttributes : '') + '>' +
      escapeHTML(emptyText) + '</p>';
  return '<section class="group-card' + (isUnfiled ? ' group-card-unfiled' : '') +
    (className ? ' ' + escapeHTML(className) : '') + '"' +
    ' data-shared="tag-group" data-shared-id="' + escapeHTML(id) + '"' +
    ' data-variant="' + layout + '" data-count-mode="' + countMode + '"' +
    ' data-expanded="' + expanded + '" style="--gc:' + escapeHTML(color) + '"' +
    (attributes ? ' ' + attributes : '') + '>' +
    '<div class="group-card-header">' +
    '<h3 class="group-card-name" title="' + escapeHTML(name) + '">' + escapeHTML(name) + '</h3>' +
    (isUnfiled ? '<span class="group-card-mark">整理</span>' : '') + foot + '</div>' +
    '<div class="group-card-content">' + content + more + '</div></section>';
}
