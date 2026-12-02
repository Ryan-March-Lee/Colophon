import {UNFILED} from '../retrieval.mjs';

// Match the persisted color format used by share packages. Theme colors are UI constants.
export function tagColor(group, tag) {
  if (group?.id === UNFILED) return 'var(--warn)';
  for (const color of [group?.color, tag?.color]) {
    if (typeof color === 'string' && color.length === 7 && /^#[0-9a-f]{6}$/i.test(color)) return color;
  }
  return 'var(--c-topic)';
}
