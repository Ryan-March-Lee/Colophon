import {escapeHTML} from './dom.mjs';

// Presentation only. The caller supplies the resolved color, count and selection;
// page adapters choose the delegated actions and focus attributes. Raw identities
// are escaped exactly once here, including when used to derive element ids.
export function renderTagOption({
  tag, selection = null, variant = 'compact', color = 'var(--c-topic)',
  showExclude = false, action = 'tag-toggle', excludeAction = 'tag-exclude',
  includeId, excludeId, groupId, className = '', attributes = '',
  excludeAttributes = '',
} = {}) {
  if (!tag?.id) throw new Error('TagOption requires a tag id');
  const {id, name = '', count = 0, definition = '', disabled = false} = tag;
  const selected = selection === 'include';
  const excluded = selection === 'exclude';
  const detail = name + ' · ' + count + ' 篇' + (definition ? ' · ' + definition : '');
  const shared = ' data-shared="tag" data-shared-id="' + escapeHTML(id) + '"' +
    ' data-variant="' + escapeHTML(variant) + '"';
  const pressed = ' aria-pressed="' + selected + '" data-selection="' +
    (excluded ? 'exclude' : selected ? 'include' : '') + '"';
  const state = disabled ? ' disabled' : '';
  const option = '<button class="tag-option' + (className ? ' ' + escapeHTML(className) : '') + '"' +
    (includeId ? ' id="' + escapeHTML(includeId) + '"' : '') + shared +
    ' type="button" data-act="' + escapeHTML(action) + '" data-id="' + escapeHTML(id) + '"' +
    (groupId ? ' data-group="' + escapeHTML(groupId) + '"' : '') + pressed +
    ' style="--tc:' + escapeHTML(color) + '" title="' + escapeHTML(detail) + '"' +
    (attributes ? ' ' + attributes : '') + state + '>' +
    '<span class="tag-name">' + escapeHTML(name) + '</span>' +
    '<span class="tag-count">' + escapeHTML(count) + '</span></button>';
  if (!showExclude) return '<span class="tag-controls">' + option + '</span>';
  const excludeLabel = (excluded ? '取消排除标签「' : '排除标签「') + name + '」';
  const exclude = '<button class="tag-exclude-toggle"' +
    (excludeId ? ' id="' + escapeHTML(excludeId) + '"' : '') +
    ' type="button" data-act="' + escapeHTML(excludeAction) + '" data-id="' + escapeHTML(id) + '"' +
    ' aria-pressed="' + excluded + '" aria-label="' + escapeHTML(excludeLabel) + '"' +
    ' title="' + (excluded ? '取消排除' : '排除包含此标签的文献') + '"' +
    (excludeAttributes ? ' ' + excludeAttributes : '') + state + '>−</button>';
  return '<span class="tag-controls">' + option + exclude + '</span>';
}
