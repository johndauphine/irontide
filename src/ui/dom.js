/**
 * Small DOM helpers. Every setter remembers the last value on the node and returns early when
 * nothing changed, so per-frame code can call them freely without causing style or layout work.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Create an element with a class, append it to `parent` and optionally set its text. */
export function el(tag, className = '', parent = null, text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  parent?.append(node);
  return node;
}

/** Create an SVG element from inner markup. Only pass trusted, constant markup. */
export function svg(viewBox, markup, className = '', parent = null) {
  const node = document.createElementNS(SVG_NS, 'svg');
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('aria-hidden', 'true');
  if (className) node.setAttribute('class', className);
  node.innerHTML = markup;
  parent?.append(node);
  return node;
}

/** Set text only when it differs from the last value set here. */
export function setText(node, value) {
  const text = String(value);
  if (node.$text === text) return false;
  node.$text = text;
  node.textContent = text;
  return true;
}

/** Toggle a class only when its state changes. */
export function setClass(node, name, on) {
  const key = `$c_${name}`;
  if (node[key] === !!on) return;
  node[key] = !!on;
  node.classList.toggle(name, !!on);
}

/** Set a transform only when the string changes. */
export function setTransform(node, value) {
  if (node.$transform === value) return;
  node.$transform = value;
  node.style.transform = value;
}

/** Set opacity in steps of 1/50, which the eye cannot tell apart. */
export function setOpacity(node, value) {
  const rounded = Math.round(value * 50) / 50;
  if (node.$opacity === rounded) return;
  node.$opacity = rounded;
  node.style.opacity = rounded;
}

/** True when the visitor asked the system for less motion. */
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Run a transform/opacity animation from the start, cancelling the one this node still plays. */
export function animate(node, frames, options) {
  node.$animation?.cancel();
  node.$animation = node.animate(reducedMotion() ? frames.map(({ transform, ...rest }) => rest) : frames, { fill: 'both', ...options });
  return node.$animation;
}

/** Root font size in pixels, updated by UiSystem on resize. Shared so that nobody reads layout. */
export const metrics = { rem: 16, width: 1280, height: 720 };

/** 125 -> "2:05". */
export function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 12500 -> "12,500". */
export const thousands = (value) => Math.round(value).toLocaleString('en-US');
