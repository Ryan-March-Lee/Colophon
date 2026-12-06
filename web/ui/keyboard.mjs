export function keepTabInside(event, scope, extraControl) {
  const document = scope.ownerDocument;
  const controls = [...scope.querySelectorAll('button, input, select, textarea, summary, a[href], [tabindex]')];
  if (extraControl) controls.push(extraControl);
  const visible = controls.filter(element => element.tabIndex >= 0 && !element.matches(':disabled') &&
    !element.closest('[inert]') && element.getClientRects().length &&
    document.defaultView.getComputedStyle(element).visibility === 'visible');
  const active = document.activeElement;
  const radioGroups = new Map();
  for (const radio of visible) {
    if (radio.type !== 'radio' || !radio.name) continue;
    if (!radioGroups.has(radio.form)) radioGroups.set(radio.form, new Map());
    const groups = radioGroups.get(radio.form);
    const stop = groups.get(radio.name);
    if (!stop || radio.checked || (!stop.checked && event.shiftKey)) groups.set(radio.name, radio);
  }
  const tabStop = element => element?.type === 'radio' && radioGroups.get(element.form)?.get(element.name) || element;
  const tabbable = visible.filter(element => tabStop(element) === element);
  const current = tabStop(active);
  if (tabbable.includes(current) && current !== (event.shiftKey ? tabbable[0] : tabbable.at(-1))) return;
  event.preventDefault();
  const target = event.shiftKey ? tabbable.at(-1) : tabbable[0];
  (target || scope.querySelector('.modal-card[tabindex]') || scope).focus({preventScroll:true});
}

export function bindKeyboard({document, modal, reader, readerQuestions, search, listQuestions, detail, entry}) {
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented) return;
    const {key} = event;
    const nested = modal.nested();
    if (event.isComposing || event.keyCode === 229) {
      if (nested && key === 'Escape') event.preventDefault();
      return;
    }
    if (nested) {
      if (key === 'Tab') keepTabInside(event, nested);
      return;
    }
    if (modal.isOpen()) {
      if (key === 'Tab') keepTabInside(event, modal.root);
      if (key === 'Escape') {
        event.preventDefault();
        modal.dismiss();
      }
      return;
    }
    if (entry?.isActive()) {
      entry.handleKey(event);
      return;
    }
    if (reader.isOpen()) {
      if (key === 'Tab') {
        const scope = reader.focusScope();
        const retry = scope.id === 'reader' && document.querySelector('#library-sync:not([hidden]) button');
        keepTabInside(event, scope, retry);
      } else if (!readerQuestions.handleKey(event)) reader.handleKey(event);
      return;
    }
    if (search.handleKey(event)) return;
    if (key === 'Escape') {
      if (detail.closeMetadataMenu()) return;
      if (search.filtersOpen()) search.setFiltersOpen(false);
      else if (listQuestions.isOpen()) listQuestions.close();
      else if (detail.isOpen()) detail.close();
    }
    if (key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !event.target.closest('input, textarea, select, [contenteditable]')) {
      event.preventDefault();
      search.focusSearch();
    }
  });
}
