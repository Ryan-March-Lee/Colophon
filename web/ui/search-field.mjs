import {escapeHTML} from './dom.mjs';

export const SEARCH_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
  '<circle cx="7" cy="7" r="4.6" stroke="currentColor" stroke-width="1.4"/>' +
  '<path d="M10.6 10.6 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

// Presentation only: pages keep their own input instances and delegated input,
// keyboard and submit handlers. A submit button deliberately lives outside the
// shared field shell so the component never owns a page's submission behavior.
// Values and identities are raw strings; this component is the single escaping
// boundary when they are written into markup.
export function renderSearchField({
  variant = 'compact', id, value = '', placeholder = '', label,
  describedBy, autoFocus = false, name, inputMode, shortcut = false,
  attributes = '',
} = {}) {
  if (!id) throw new Error('SearchField requires an input id');
  return '<div class="search-field" data-shared="search-field" data-variant="' + escapeHTML(variant) + '">' +
    '<div class="search-field-control">' +
      '<span class="search-field-icon" aria-hidden="true">' + SEARCH_ICON + '</span>' +
      '<input id="' + escapeHTML(id) + '" type="search" autocomplete="off"' +
        (name ? ' name="' + escapeHTML(name) + '"' : '') +
        (inputMode ? ' inputmode="' + escapeHTML(inputMode) + '"' : '') +
        (autoFocus ? ' autofocus' : '') +
        ' placeholder="' + escapeHTML(placeholder) + '"' +
        ' aria-label="' + escapeHTML(label || placeholder) + '"' +
        (describedBy ? ' aria-describedby="' + escapeHTML(describedBy) + '"' : '') +
        (shortcut ? ' aria-keyshortcuts="/"' : '') +
        ' value="' + escapeHTML(value) + '"' + (attributes ? ' ' + attributes : '') + '>' +
      (shortcut ? '<kbd class="search-field-shortcut" aria-hidden="true">/</kbd>' : '') +
    '</div></div>';
}
