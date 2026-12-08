// Shared-element choreography for native ES modules. Only a non-interactive
// display clone moves: the real forms keep their identities and delegated
// handlers. This module deliberately does not take a page snapshot or use the
// View Transition API.

import {GROUP_PREVIEW_LIMIT} from './group-card.mjs';

const SHARED_SELECTOR = '[data-shared]';
const SEARCH_FIELD_SELECTOR = '[data-shared="search-field"]';
export const GROUP_CARD_SELECTOR = '[data-shared="tag-group"]';
export const TAG_SELECTOR = '[data-shared="tag"]';
export const TAG_CHIP_SELECTOR = '[data-shared="tag"][data-variant="chip"]';
export const MAX_REGULAR_GROUP_TRANSITIONS = GROUP_PREVIEW_LIMIT;
export const MAX_SELECTED_TAG_TRANSITIONS = 8;
const FOCUSABLE_SELECTOR = 'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), a[href], [tabindex]';
const INTERACTIVE_TAGS = new Set(['input', 'button', 'select', 'textarea', 'a']);
const CLONE_ATTRIBUTES = ['class', 'data-shared', 'data-shared-id', 'data-variant', 'data-selection', 'data-field', 'role'];

let activeTransition = null;

function recordsOf(rects) {
  if (!rects) return [];
  if (typeof rects.values === 'function') return Array.from(rects.values());
  return Array.from(rects);
}

function sharedElements(root, selector = SHARED_SELECTOR) {
  if (typeof root?.querySelectorAll !== 'function') return [];
  try {
    const elements = Array.from(root.querySelectorAll(selector));
    if (typeof root.matches === 'function' && root.matches(selector)) elements.unshift(root);
    return elements;
  } catch (error) {
    return [];
  }
}

function validRect(rect) {
  return Boolean(rect) && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0;
}

function elementVisible(element, view) {
  if (!element || element.isConnected === false) return false;
  if (typeof element.closest === 'function' && element.closest('[hidden]')) return false;
  if (typeof element.getClientRects === 'function' && !element.getClientRects().length) return false;
  const rect = element.getBoundingClientRect?.();
  if (!validRect(rect)) return false;
  const width = view?.innerWidth ?? Number.POSITIVE_INFINITY;
  const height = view?.innerHeight ?? Number.POSITIVE_INFINITY;
  let left = Math.max(0, rect.left);
  let right = Math.min(width, rect.right);
  let top = Math.max(0, rect.top);
  let bottom = Math.min(height, rect.bottom);
  // Visibility and clipping are inherited through ancestors. In particular, a
  // group inside a scroller may have client rects while being fully clipped.
  for (let node = element; node; node = node.parentElement) {
    const style = view?.getComputedStyle?.(node);
    if (style && (style.display === 'none' || style.visibility === 'hidden' ||
      style.visibility === 'collapse' || style.contentVisibility === 'hidden' ||
      Number.parseFloat(style.opacity) === 0)) return false;
    if (!style || node === node.ownerDocument?.documentElement) continue;
    const clipsX = style.overflowX === 'hidden' || style.overflowX === 'auto' ||
      style.overflowX === 'scroll' || style.overflowX === 'clip';
    const clipsY = style.overflowY === 'hidden' || style.overflowY === 'auto' ||
      style.overflowY === 'scroll' || style.overflowY === 'clip';
    if (!clipsX && !clipsY) continue;
    const box = node.getBoundingClientRect?.();
    if (!box) continue;
    const clientLeft = box.left + (node.clientLeft || 0);
    const clientTop = box.top + (node.clientTop || 0);
    if (clipsX) {
      left = Math.max(left, clientLeft);
      right = Math.min(right, clientLeft + (node.clientWidth ?? box.width));
    }
    if (clipsY) {
      top = Math.max(top, clientTop);
      bottom = Math.min(bottom, clientTop + (node.clientHeight ?? box.height));
    }
  }
  return right - left > 0 && bottom - top > 0;
}

function readRect(element) {
  const rect = element.getBoundingClientRect();
  return {
    x:rect.x, y:rect.y, top:rect.top, right:rect.right, bottom:rect.bottom, left:rect.left,
    width:rect.width, height:rect.height,
  };
}

/**
 * Measure shared elements inside one root. The result is an array of
 * {type, id, element, rect, visible}; IDs are stable data-shared-id values and
 * search-field is the sole ID-less type. Off-screen and duplicate elements are
 * retained as records so pairing can reject them rather than guess a fallback.
 */
export function captureSharedRects(root, selector = SHARED_SELECTOR) {
  const view = root?.ownerDocument?.defaultView;
  return sharedElements(root, selector).map(element => ({
    type:element.getAttribute?.('data-shared') || '',
    id:element.getAttribute?.('data-shared-id') ?? null,
    element,
    rect:readRect(element),
    visible:elementVisible(element, view),
  }));
}

function keyOf(type, id) {
  return type === 'search-field' ? type + '\0' : type + '\0' + id;
}

function uniqueRecords(records) {
  const counts = new Map();
  for (const record of recordsOf(records)) {
    if (!record || typeof record.type !== 'string' || !record.type) continue;
    if (record.type !== 'search-field' && (typeof record.id !== 'string' || !record.id)) continue;
    const key = keyOf(record.type, record.id);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const unique = new Map();
  for (const record of recordsOf(records)) {
    if (!record || typeof record.type !== 'string' || !record.type) continue;
    if (record.type !== 'search-field' && (typeof record.id !== 'string' || !record.id)) continue;
    const key = keyOf(record.type, record.id);
    if (counts.get(key) !== 1 || unique.has(key)) continue;
    unique.set(key, record);
  }
  return unique;
}

/**
 * Pair only unique, visible identities present in both captures. Names, order
 * and indexes never participate. Each pair includes both elements and both
 * rectangles for callers that need to inspect or animate the measured geometry.
 */
export function pairSharedElements(sourceRects, targetRects) {
  const sources = uniqueRecords(sourceRects);
  const targets = uniqueRecords(targetRects);
  const pairs = [];
  for (const [key, source] of sources) {
    const target = targets.get(key);
    if (!target || source.visible === false || target.visible === false) continue;
    if (!validRect(source.rect) || !validRect(target.rect)) continue;
    pairs.push({
      type:source.type,
      id:source.id ?? null,
      source:source.element,
      target:target.element,
      sourceElement:source.element,
      targetElement:target.element,
      sourceRect:source.rect,
      targetRect:target.rect,
      sourceVisible:source.visible,
      targetVisible:target.visible,
      visible:source.visible && target.visible,
    });
  }
  return pairs;
}

/**
 * Pair the stable GroupCard identities captured before and after rendering.
 * Off-screen, clipped, duplicate and missing cards have already been rejected.
 * The cap applies to the selected pairs (not arbitrary source order), so absent
 * or hidden targets cannot consume the animation budget. Extra IDs, such as
 * the unfiled card, are allowed one each beyond the regular-group limit.
 */
export function pairGroupTransitions(sourceRects, targetRects, {
  maxRegularGroups = MAX_REGULAR_GROUP_TRANSITIONS, extraIds = [],
} = {}) {
  const extra = new Set(Array.isArray(extraIds) ? extraIds : []);
  const limit = Number.isInteger(maxRegularGroups) && maxRegularGroups >= 0
    ? maxRegularGroups : MAX_REGULAR_GROUP_TRANSITIONS;
  const extraCounts = new Map();
  let regularCount = 0;
  return pairSharedElements(sourceRects, targetRects).filter(pair => {
    if (!extra.has(pair.id)) {
      if (regularCount >= limit) return false;
      regularCount += 1;
      return true;
    }
    const count = extraCounts.get(pair.id) || 0;
    if (count >= 1) return false;
    extraCounts.set(pair.id, count + 1);
    return true;
  });
}

/**
 * Pair the visible selected chips captured from the entry tray with workspace
 * TagOptions. The cap keeps the handoff on the same fixed timeline regardless
 * of selection size; unpaired chips simply leave with the rest of the tray.
 */
export function pairTagTransitions(sourceRects, targetRects, {
  maxTags = MAX_SELECTED_TAG_TRANSITIONS,
} = {}) {
  const limit = Number.isInteger(maxTags) && maxTags >= 0 ? maxTags : MAX_SELECTED_TAG_TRANSITIONS;
  return pairSharedElements(sourceRects, targetRects).slice(0, limit);
}

function findOne(root, selector) {
  const matches = sharedElements(root, selector);
  return matches.length === 1 ? matches[0] : null;
}

function transitionDocument(sourceRoot, targetRoot) {
  const document = sourceRoot?.ownerDocument || targetRoot?.ownerDocument || globalThis.document;
  return document?.body ? document : null;
}

function hideRealElements(elements) {
  const states = [];
  const seen = new Set();
  for (const element of elements) {
    if (!element || seen.has(element)) continue;
    seen.add(element);
    states.push({element, present:element.hasAttribute('style'), value:element.getAttribute('style')});
    element.style.setProperty('visibility', 'hidden', 'important');
  }
  return () => {
    for (const state of states) {
      if (state.present) state.element.setAttribute('style', state.value ?? '');
      else state.element.removeAttribute('style');
    }
  };
}

function saveInert(roots) {
  const states = [];
  const seen = new Set();
  for (const root of roots) {
    if (!root || seen.has(root)) continue;
    seen.add(root);
    states.push({root, present:root.hasAttribute('inert'), value:root.getAttribute('inert')});
    root.setAttribute('inert', '');
  }
  return () => {
    for (const state of states) {
      if (state.present) state.root.setAttribute('inert', state.value ?? '');
      else state.root.removeAttribute('inert');
    }
  };
}

function copyComputedStyle(source, clone, view) {
  const computed = view?.getComputedStyle?.(source);
  if (!computed) return;
  for (let index = 0; index < computed.length; index += 1) {
    const property = computed[index];
    if (property.startsWith('animation') || property.startsWith('transition') || property === 'pointer-events') continue;
    clone.style.setProperty(property, computed.getPropertyValue(property));
  }
}

// Rebuild a display-only tree. No listener, ID, name, action, form association,
// tabindex or editable state crosses into the overlay. Form controls become
// static text spans; SVG is retained so a field's icon still renders.
function displayClone(source, document, view) {
  const tag = source.localName?.toLowerCase() || 'span';
  const interactive = INTERACTIVE_TAGS.has(tag);
  const clone = tag === 'svg' || source.namespaceURI === 'http://www.w3.org/2000/svg'
    ? document.createElementNS(source.namespaceURI || 'http://www.w3.org/2000/svg', source.localName)
    : document.createElement(interactive ? 'span' : tag);
  for (const attribute of CLONE_ATTRIBUTES) {
    if (source.hasAttribute?.(attribute)) clone.setAttribute(attribute, source.getAttribute(attribute));
  }
  clone.setAttribute('aria-hidden', 'true');
  copyComputedStyle(source, clone, view);
  // Real elements are hidden before their display copies are built. Never let
  // that inherited visibility leak into the overlay, including descendants.
  clone.style.visibility = 'visible';
  if (interactive) {
    if (tag === 'input') {
      clone.classList.add('shared-field-value');
      clone.textContent = source.value || '';
    }
    else if (tag === 'textarea') clone.textContent = source.value || '';
    else if (tag === 'select') clone.textContent = source.selectedOptions?.[0]?.textContent || source.textContent || '';
    else clone.textContent = source.textContent || '';
    return clone;
  }
  for (const child of source.childNodes || []) {
    if (child.nodeType === 3) clone.appendChild(document.createTextNode(child.textContent || ''));
    else if (child.nodeType === 1) clone.appendChild(displayClone(child, document, view));
  }
  return clone;
}

function positionClone(clone, rect) {
  clone.style.position = 'fixed';
  clone.style.top = '0';
  clone.style.left = '0';
  clone.style.width = rect.width + 'px';
  clone.style.height = rect.height + 'px';
  clone.style.margin = '0';
  clone.style.boxSizing = 'border-box';
  clone.style.transformOrigin = 'top left';
  clone.style.pointerEvents = 'none';
  clone.style.visibility = 'visible';
  clone.style.opacity = '1';
  clone.style.animation = 'none';
  clone.style.transition = 'none';
}

// An animation may be cancelled synchronously inside its own animate() call.
// Register it only while the session is live; otherwise the detached overlay
// would keep waiting on an animation that cleanup can no longer settle.
function trackAnimation(animations, animation, session) {
  if (session.cleaned) {
    try { animation.cancel(); } catch (error) { /* Already finished. */ }
    return false;
  }
  animations.push(animation);
  return true;
}

function animateAppearance(clone, pair, animations, view, duration, session) {
  if (!view?.getComputedStyle) return;
  const animateProperties = (element, target, properties) => {
    if (!element || !target) return null;
    const from = view.getComputedStyle(element);
    const to = view.getComputedStyle(target);
    const fromFrame = {};
    const toFrame = {};
    for (const property of properties) {
      const cssProperty = property.replace(/[A-Z]/g, match => '-' + match.toLowerCase());
      const start = from.getPropertyValue(cssProperty);
      const end = to.getPropertyValue(cssProperty);
      if (start && end && start !== end) {
        fromFrame[property] = start;
        toFrame[property] = end;
      }
    }
    if (!Object.keys(fromFrame).length) return null;
    const animation = element.animate([fromFrame, toFrame], {duration, easing:'cubic-bezier(.22,.8,.28,1)', fill:'both'});
    return trackAnimation(animations, animation, session) ? animation : null;
  };

  const sourceInput = pair.source.querySelector?.('input');
  const targetInput = pair.target.querySelector?.('input');
  const value = clone.querySelector?.('.shared-field-value');
  if (value && targetInput) {
    value.style.whiteSpace = 'pre';
    value.style.overflow = 'hidden';
    // Keep the visible slice of long values stable across the handoff.
    if (sourceInput) targetInput.scrollLeft = sourceInput.scrollLeft || 0;
    animateProperties(value, targetInput, [
      'fontSize', 'lineHeight', 'height', 'paddingInlineStart', 'paddingInlineEnd',
      'borderRadius', 'backgroundColor', 'color',
    ]);
    value.style.transform = 'translateX(' + -(targetInput.scrollLeft || 0) + 'px)';
  }
  const targetIcon = pair.target.querySelector?.('.search-field-icon');
  animateProperties(clone.querySelector?.('.search-field-icon'), targetIcon, ['left', 'color']);

  // The shortcut belongs to the compact variant only. Cross-fade it rather
  // than letting a new glyph pop in when the real field is revealed.
  const control = clone.querySelector?.('.search-field-control');
  const targetShortcut = pair.target.querySelector?.('.search-field-shortcut');
  const shortcut = clone.querySelector?.('.search-field-shortcut');
  if (control && targetShortcut && !shortcut) {
    const added = displayClone(targetShortcut, pair.target.ownerDocument, view);
    added.style.opacity = '0';
    control.appendChild(added);
    const animation = added.animate([{opacity:0}, {opacity:1}], {duration, fill:'both'});
    trackAnimation(animations, animation, session);
  } else if (shortcut && !targetShortcut) {
    const animation = shortcut.animate([{opacity:1}, {opacity:0}], {duration, fill:'both'});
    trackAnimation(animations, animation, session);
  }
}

function cssPixels(value) {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : 0;
}

// A border-box rectangle alone cannot position inner content: cards and options
// have different borders and padding in the two layouts.
function contentRect(element, rect, view) {
  const style = view?.getComputedStyle?.(element);
  const left = cssPixels(style?.borderLeftWidth) + cssPixels(style?.paddingLeft);
  const top = cssPixels(style?.borderTopWidth) + cssPixels(style?.paddingTop);
  const right = cssPixels(style?.borderRightWidth) + cssPixels(style?.paddingRight);
  const bottom = cssPixels(style?.borderBottomWidth) + cssPixels(style?.paddingBottom);
  return {
    x:rect.x + left, y:rect.y + top,
    width:Math.max(0, rect.width - left - right),
    height:Math.max(0, rect.height - top - bottom),
    left, top,
    paddingLeft:cssPixels(style?.paddingLeft), paddingTop:cssPixels(style?.paddingTop),
  };
}

function positionContent(content, rect) {
  Object.assign(content.style, {
    position:'fixed', top:'0', left:'0', width:rect.width + 'px', height:rect.height + 'px',
    margin:'0', padding:'0', border:'0', boxSizing:'content-box',
    transform:'translate(' + rect.x + 'px, ' + rect.y + 'px)',
    transformOrigin:'top left', pointerEvents:'none', visibility:'visible',
  });
}

// The shell interpolates its own border-box. Content is a separate overlay
// sibling, so no ancestor transform can scale typography. It appears only after
// the shell has mostly settled, at the target's exact content-box position.
function animateGroupCards(pairs, tagPairs, document, view, overlay, animations, duration, session) {
  const ease = 'cubic-bezier(.22,.8,.28,1)';
  const contentOffset = 0.7;
  const movingTagIds = new Set(tagPairs.map(pair => pair.id));
  for (const pair of pairs) {
    const clone = displayClone(pair.source, document, view);
    // Computed-style enumeration omits custom properties such as --gc, which
    // carries GroupCard's validated group color.
    for (let index = 0; index < (pair.source.style?.length || 0); index += 1) {
      const property = pair.source.style[index];
      if (property.startsWith('--')) clone.style.setProperty(property, pair.source.style.getPropertyValue(property));
    }
    const from = pair.sourceRect;
    const to = pair.targetRect;
    positionClone(clone, from);
    clone.replaceChildren();
    clone.dataset.sharedGroupClone = pair.id;
    overlay.appendChild(clone);

    const inner = contentRect(pair.target, to, view);
    const content = document.createElement('div');
    content.className = 'shared-group-content';
    content.dataset.sharedGroupContent = pair.id;
    positionContent(content, inner);
    content.style.overflow = 'visible';
    content.style.opacity = '0';
    for (const child of pair.target.children || []) content.appendChild(displayClone(child, document, view));
    // A selected option has its own flying shell. Leaving a second copy in the
    // card's late content would double-expose its label and make counts flicker.
    for (const moving of content.querySelectorAll?.(TAG_SELECTOR) || []) {
      if (movingTagIds.has(moving.getAttribute('data-shared-id'))) moving.style.visibility = 'hidden';
    }
    overlay.appendChild(content);
    if (!trackAnimation(animations, clone.animate([
      {transform:'translate(' + from.x + 'px, ' + from.y + 'px)', width:from.width + 'px', height:from.height + 'px'},
      {transform:'translate(' + to.x + 'px, ' + to.y + 'px)', width:to.width + 'px', height:to.height + 'px'},
    ], {duration:duration * contentOffset, easing:ease, fill:'both'}), session)) return;
    trackAnimation(animations, content.animate([
      {opacity:0}, {opacity:0, offset:contentOffset}, {opacity:1},
    ], {duration, easing:'ease-out', fill:'both'}), session);
  }
}

// Selected chips keep their readable source label for the first half, then hand
// it to the target option's label/count for the second half. Each content layer
// uses its own content-box, so the label starts and lands exactly where the real
// control paints it. The contextual count never appears early.
function animateSelectedTags(pairs, document, view, overlay, animations, duration, session) {
  const ease = 'cubic-bezier(.22,.8,.28,1)';
  const half = duration / 2;
  for (const pair of pairs) {
    const clone = displayClone(pair.target, document, view);
    for (let index = 0; index < (pair.target.style?.length || 0); index += 1) {
      const property = pair.target.style[index];
      if (property.startsWith('--')) clone.style.setProperty(property, pair.target.style.getPropertyValue(property));
    }
    const sourceContent = document.createElement('span');
    sourceContent.classList.add('shared-tag-source-content');
    for (const child of pair.source.childNodes || []) {
      if (child.nodeType === 3) sourceContent.appendChild(document.createTextNode(child.textContent || ''));
      else if (child.nodeType === 1) sourceContent.appendChild(displayClone(child, document, view));
    }
    const targetContent = document.createElement('span');
    targetContent.className = 'shared-tag-target-content';
    for (const child of pair.target.childNodes || []) {
      if (child.nodeType === 3) targetContent.appendChild(document.createTextNode(child.textContent || ''));
      else if (child.nodeType === 1) targetContent.appendChild(displayClone(child, document, view));
    }
    const from = pair.sourceRect;
    const to = pair.targetRect;
    const sourceInner = contentRect(pair.source, from, view);
    const targetInner = contentRect(pair.target, to, view);
    const contentStyle = (element, inner) => ({
      // Absolutely positioned children start at the shell's padding edge, so
      // only padding belongs here; the border is already outside that box.
      position:'absolute', inset:'auto', left:inner.paddingLeft + 'px', top:inner.paddingTop + 'px',
      display:'flex', alignItems:'center',
      gap:view.getComputedStyle?.(element)?.gap || '4px', minWidth:'0',
      width:inner.width + 'px', height:inner.height + 'px', boxSizing:'content-box',
      pointerEvents:'none', visibility:'visible', padding:'0', border:'0',
    });
    const sourceStyle = view?.getComputedStyle?.(pair.source);
    const targetStyle = view?.getComputedStyle?.(pair.target);
    Object.assign(sourceContent.style, contentStyle(pair.source, sourceInner), {
      background:'none', boxShadow:'none', opacity:'1',
      color:sourceStyle?.color, fontSize:sourceStyle?.fontSize, lineHeight:sourceStyle?.lineHeight,
    });
    Object.assign(targetContent.style, contentStyle(pair.target, targetInner), {opacity:'0'});
    // The real count is end-aligned by flex layout, not by a used margin value
    // captured from the destination's current width.
    for (const count of targetContent.querySelectorAll?.('.tag-count') || []) count.style.marginInlineStart = 'auto';
    clone.replaceChildren(sourceContent, targetContent);
    positionClone(clone, from);
    clone.dataset.sharedTagClone = pair.id;
    overlay.appendChild(clone);

    const appearance = {};
    const targetAppearance = {};
    for (const property of ['backgroundColor', 'borderColor', 'color', 'fontSize', 'padding',
      'borderRadius', 'boxShadow']) {
      const start = sourceStyle?.getPropertyValue(property.replace(/[A-Z]/g, match => '-' + match.toLowerCase()));
      const end = targetStyle?.getPropertyValue(property.replace(/[A-Z]/g, match => '-' + match.toLowerCase()));
      if (start && end) {
        appearance[property] = start;
        targetAppearance[property] = end;
      }
    }
    if (!trackAnimation(animations, clone.animate([{
      ...appearance,
      transform:'translate(' + from.x + 'px, ' + from.y + 'px)', width:from.width + 'px', height:from.height + 'px',
    }, {
      ...targetAppearance,
      transform:'translate(' + to.x + 'px, ' + to.y + 'px)', width:to.width + 'px', height:to.height + 'px',
    }], {duration, easing:ease, fill:'both'}), session)) return;
    trackAnimation(animations, sourceContent.animate([
      {opacity:1}, {opacity:0, offset:half / duration},
    ], {duration, easing:'linear', fill:'both'}), session);
    trackAnimation(animations, targetContent.animate([
      {opacity:0}, {opacity:0, offset:half / duration}, {opacity:1},
    ], {duration, easing:'linear', fill:'both'}), session);
  }
}

function chooseFocusTarget(options, target, targetRoot) {
  if (Object.prototype.hasOwnProperty.call(options, 'focusTarget')) return options.focusTarget;
  if (options.focusSelector) return findOne(targetRoot, options.focusSelector) || target.matches?.(options.focusSelector) && target;
  if (target.matches?.(FOCUSABLE_SELECTOR)) return target;
  return target.querySelector?.(FOCUSABLE_SELECTOR) || null;
}

function focusTarget(element) {
  if (!element || element.isConnected === false) return false;
  const view = element.ownerDocument?.defaultView;
  const style = view?.getComputedStyle?.(element);
  if (style?.visibility === 'hidden' || style?.display === 'none') return false;
  // The page may still own an inert root when a reduced-motion handoff settles.
  // Lift only the target's inert ancestry for the synchronous focus call, then
  // put it back before paint; the caller's inert contract remains intact.
  const inertStates = [];
  for (let node = element; node; node = node.parentElement) {
    if (!node.hasAttribute?.('inert')) continue;
    inertStates.push({node, value:node.getAttribute('inert')});
    node.removeAttribute('inert');
  }
  try {
    element.focus({preventScroll:true});
    return element.ownerDocument?.activeElement === element;
  } catch (error) {
    return false;
  } finally {
    for (const state of inertStates) state.node.setAttribute('inert', state.value ?? '');
  }
}

function skippedResult(reason, pairs = []) {
  return {status:'skipped', reason, paired:pairs.length, animated:false, reducedMotion:false};
}

/**
 * Animate one uniquely matched element from sourceRoot to targetRoot.
 * Returns {status, reason, paired, animated, reducedMotion}. Status is one of
 * completed, cancelled, skipped or failed. Identical re-entrant calls share the
 * active promise; a different request is skipped. finishSharedTransition()
 * cancels it. All visibility, inert and focus changes are restored/forwarded
 * before that promise settles.
 */
export function startSharedTransition(options = {}) {
  const {
    sourceRoot, targetRoot, sourceSelector = SEARCH_FIELD_SELECTOR,
    targetSelector = SEARCH_FIELD_SELECTOR, reducedMotion = false, duration = 280,
    groupPairs = [], tagPairs = [], signal,
  } = options;
  const connectedPairs = pairs => Array.isArray(pairs) ? pairs.filter(pair =>
    pair?.source?.isConnected !== false && pair?.target?.isConnected !== false &&
    validRect(pair.sourceRect) && validRect(pair.targetRect)) : [];
  const groups = connectedPairs(groupPairs);
  const tags = connectedPairs(tagPairs);
  const requestKey = [sourceRoot, targetRoot, sourceSelector, targetSelector,
    JSON.stringify(groups.map(pair => pair.id)), JSON.stringify(tags.map(pair => pair.id))];
  if (activeTransition) {
    return activeTransition.requestKey?.every((value, index) => value === requestKey[index])
      ? activeTransition.promise : Promise.resolve(skippedResult('transition-active'));
  }
  const document = transitionDocument(sourceRoot, targetRoot);
  if (!document) return Promise.resolve(skippedResult('no-document'));
  const source = findOne(sourceRoot, sourceSelector);
  const target = findOne(targetRoot, targetSelector);
  if (!source || !target) return Promise.resolve(skippedResult('missing-or-duplicate-field'));
  const view = document.defaultView;
  const pairs = pairSharedElements(
    captureSharedRects(sourceRoot, sourceSelector),
    captureSharedRects(targetRoot, targetSelector),
  );
  if (!pairs.length) return Promise.resolve(skippedResult('no-visible-pair'));
  const pair = pairs[0];
  const focus = chooseFocusTarget(options, target, targetRoot);

  // Reduced motion is a direct handoff: no overlay and no spatial animation.
  if (reducedMotion || typeof pair.source.animate !== 'function' || !view) {
    const focused = focus ? focusTarget(focus) : true;
    return Promise.resolve({status:focused ? 'completed' : 'failed', reason:focused ? null : 'focus-failed',
      paired:1, animated:false, reducedMotion:Boolean(reducedMotion)});
  }

  const controller = new AbortController();
  const animations = [];
  let resolveDone;
  let cleaned = false;
  let overlay;
  let restoreVisibility;
  let restoreInert;
  const onAbort = () => session.finish('cancelled');
  const session = {
    controller,
    requestKey,
    promise:null,
    get cleaned() { return cleaned; },
    finish(status, reason = null) {
      if (cleaned) return session.promise;
      cleaned = true;
      if (activeTransition === session) activeTransition = null;
      signal?.removeEventListener('abort', onAbort);
      controller.abort();
      for (const animation of animations) {
        try { animation.cancel(); } catch (error) { /* Already finished. */ }
      }
      restoreVisibility?.();
      restoreInert?.();
      overlay?.remove();
      const focused = status !== 'failed' && focus ? focusTarget(focus) : true;
      const result = {status:focused ? status : 'failed', reason:focused ? reason : 'focus-failed',
        paired:1, animated:true, reducedMotion:false};
      resolveDone?.(result);
      return session.promise;
    },
  };
  session.promise = new Promise(resolve => { resolveDone = resolve; });
  activeTransition = session;
  signal?.addEventListener('abort', onAbort, {once:true});
  if (signal?.aborted) {
    session.finish('cancelled');
    return session.promise;
  }

  try {
    overlay = document.createElement('div');
    overlay.setAttribute('data-shared-transition-layer', '');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.setAttribute('inert', '');
    Object.assign(overlay.style, {
      position:'fixed', inset:'0', zIndex:'2147483647', pointerEvents:'none',
      overflow:'visible', margin:'0', padding:'0', border:'0', background:'none',
    });
    // Start with the source field's geometry and typography. Interpolating the
    // outer width/height instead of scaling the whole shell keeps the value and
    // icon upright while the field changes from the hero to compact variant.
    const clone = displayClone(pair.source, document, view);
    positionClone(clone, pair.sourceRect);
    overlay.appendChild(clone);
    document.body.appendChild(overlay);
    restoreVisibility = hideRealElements([pair.source, pair.target,
      ...groups.flatMap(group => [group.source, group.target]),
      ...tags.flatMap(tag => [tag.source, tag.target])]);
    restoreInert = saveInert([sourceRoot, targetRoot]);
    animateGroupCards(groups, tags, document, view, overlay, animations, duration, session);
    if (session.cleaned) return session.promise;
    animateSelectedTags(tags, document, view, overlay, animations, duration, session);
    if (session.cleaned) return session.promise;

    const from = pair.sourceRect;
    const to = pair.targetRect;
    const animation = clone.animate([
      {transform:'translate(' + from.x + 'px, ' + from.y + 'px)', width:from.width + 'px', height:from.height + 'px'},
      {transform:'translate(' + to.x + 'px, ' + to.y + 'px)', width:to.width + 'px', height:to.height + 'px'},
    ], {duration, easing:'cubic-bezier(.22,.8,.28,1)', fill:'both'});
    if (!trackAnimation(animations, animation, session)) return session.promise;
    animateAppearance(clone, pair, animations, view, duration, session);
    if (session.cleaned) return session.promise;
    // A WAAPI animation cancelled before its first tick can expose an idle
    // `finished` promise that never rejects. Exclude idle animations explicitly
    // so synchronous cancellation cannot leave the session waiting forever.
    const running = animations.filter(animation => animation.playState !== 'idle');
    if (!running.length) session.finish('cancelled', 'animation-cancelled');
    else Promise.all(running.map(animation => animation.finished)).then(
      () => session.finish('completed'),
      error => session.finish(error?.name === 'AbortError' ? 'cancelled' : 'failed', error?.message || null),
    );
  } catch (error) {
    session.finish('failed', error?.message || 'transition-setup-failed');
  }
  return session.promise;
}

/** Cancel the active handoff, if any. Safe to call repeatedly or after completion. */
export function finishSharedTransition() {
  return activeTransition?.finish('cancelled') || Promise.resolve(null);
}

// Kept as a named entry point for page choreography that measures first and
// starts an already prepared pair set later.
export const runSharedTransition = startSharedTransition;
