export function toggleTagSelection(tagQuery, id, exclude) {
  const selected = exclude ? tagQuery.exclude : tagQuery.include;
  const other = exclude ? tagQuery.include : tagQuery.exclude;
  const index = selected.indexOf(id);
  if (index >= 0) {
    selected.splice(index, 1);
    return;
  }
  const previous = other.indexOf(id);
  if (previous >= 0) other.splice(previous, 1);
  selected.push(id);
}

export function createTagQuery(onMutation = () => {}) {
  let query = {op:'and', include:[], exclude:[]};

  const api = {
    get:() => ({op:query.op, include:query.include.slice(), exclude:query.exclude.slice()}),
    selection(id) {
      if (query.exclude.includes(id)) return 'exclude';
      if (query.include.includes(id)) return 'include';
      return '';
    },
    toggle(id, exclude) {
      toggleTagSelection(query, id, exclude);
      onMutation();
    },
    setOperator(op) {
      query.op = op === 'or' ? 'or' : 'and';
      onMutation();
    },
    clear() {
      query = {op:'and', include:[], exclude:[]};
      onMutation();
    },
    replace(next, targetId) {
      if (!next || typeof next !== 'object') {
        const replace = ids => [...new Set(ids.map(tagId => tagId === next ? targetId : tagId))];
        query.exclude = replace(query.exclude);
        query.include = replace(query.include).filter(tagId => !query.exclude.includes(tagId));
      } else {
        const exclude = [...new Set(Array.isArray(next.exclude) ? next.exclude : [])];
        const excluded = new Set(exclude);
        query = {
          op:next.op === 'or' ? 'or' : 'and',
          include:[...new Set((Array.isArray(next.include) ? next.include : []).filter(id => !excluded.has(id)))],
          exclude,
        };
      }
      onMutation();
    },
    retain(validIds) {
      query.include = query.include.filter(id => validIds.has(id));
      query.exclude = query.exclude.filter(id => validIds.has(id));
      onMutation();
    },
    remove(id) {
      query.include = query.include.filter(tagId => tagId !== id);
      query.exclude = query.exclude.filter(tagId => tagId !== id);
      onMutation();
    },
    removeFrom(field, id) {
      query[field] = query[field].filter(tagId => tagId !== id);
      onMutation();
    },
    bindEvents(root, {onChange, getElementById = id => document.getElementById(id)}) {
      root.addEventListener('click', event => {
        const button = event.target.closest('[data-act]');
        const action = button?.dataset.act;
        if (action === 'tag-toggle' || action === 'tag-exclude') {
          const options = button.closest('.group-card-options');
          const scrollLeft = options?.scrollLeft;
          const scrollTop = options?.scrollTop;
          api.toggle(button.dataset.id, action === 'tag-exclude');
          onChange(button.id);
          const updated = getElementById(button.id);
          const updatedOptions = updated?.closest('.group-card-options');
          if (updated && updatedOptions) {
            updatedOptions.scrollTo(scrollLeft, scrollTop);
            updated.focus({preventScroll:true});
          }
          event.stopPropagation();
        } else if (action === 'tag-join') {
          api.setOperator(button.dataset.op);
          onChange(button.id);
          event.stopPropagation();
        } else if (action === 'apply-rescue' && button.dataset.kind === 'remove-tag') {
          const field = button.dataset.field === 'exclude' ? 'exclude' : 'include';
          api.removeFrom(field, button.dataset.key);
          onChange();
          event.stopPropagation();
        }
      });
    },
  };

  return Object.freeze(api);
}
