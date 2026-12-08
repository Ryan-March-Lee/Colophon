import {escapeHTML} from './dom.mjs';

// A selected tag is a single removable control. Pages keep ownership of the
// removal action and of the focus target after the shared identity disappears.
export function renderTagChip({
  tag, selection = 'include', field = selection, action = 'tag-remove',
  color = 'var(--c-topic)', disabled = false, className = '', attributes = '',
} = {}) {
  if (!tag?.id) throw new Error('TagChip requires a tag id');
  const {id, name = '', definition = ''} = tag;
  const excluded = selection === 'exclude' || field === 'exclude';
  const label = (excluded ? '取消排除标签「' : '移除标签「') + name + '」';
  const title = (excluded ? '取消排除' : '移除标签') + (definition ? ' · ' + definition : '');
  return '<button class="tag tag-chip' + (className ? ' ' + escapeHTML(className) : '') + '"' +
    ' data-shared="tag" data-shared-id="' + escapeHTML(id) + '" data-variant="chip"' +
    ' type="button" data-act="' + escapeHTML(action) + '" data-id="' + escapeHTML(id) + '"' +
    ' data-field="' + (excluded ? 'exclude' : 'include') + '"' +
    ' style="--c:' + escapeHTML(color) + '"' +
    ' aria-label="' + escapeHTML(label) + '" title="' + escapeHTML(title) + '"' +
    (attributes ? ' ' + attributes : '') + (disabled ? ' disabled' : '') + '>' +
    '<span class="tag-name">' + (excluded ? '− ' : '') + escapeHTML(name) + '</span>' +
    '<span class="tag-remove" aria-hidden="true">×</span></button>';
}
