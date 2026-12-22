/** Vector marks used by the HUD. Constant markup only, all drawn on whole-number grids. */
const DARK = 'rgb(9 12 14)';
const AMBER = 'rgb(232 178 62)';
const PAPER = 'rgb(236 238 234)';
const RED = 'rgb(226 76 52)';

/** Objective diamond with a letter. */
export const diamond = (letter = '', fill = AMBER) => `<path d="M16 1.5 30.5 16 16 30.5 1.5 16Z" fill="${fill}" stroke="${DARK}" stroke-opacity=".75" stroke-width="1.6"/>`
  + (letter ? `<text x="16" y="21.6" text-anchor="middle" font-family="Barlow C" font-weight="700" font-size="16" fill="${DARK}">${letter}</text>` : `<path d="M16 9 23 16 16 23 9 16Z" fill="${DARK}"/>`);

/** Marker shapes by kind: [viewBox, markup]. */
export const MARKS = {
  objective: (letter) => ['0 0 32 32', diamond(letter)],
  supply: () => ['0 0 32 32', `<rect x="3" y="7" width="26" height="18" fill="${PAPER}" stroke="${DARK}" stroke-opacity=".75" stroke-width="1.6"/><path d="M10 21v-6.5l1.5-3 1.5 3V21zM14.5 21v-6.5l1.5-3 1.5 3V21zM19 21v-6.5l1.5-3 1.5 3V21z" fill="${DARK}"/>`],
  weapon: () => ['0 0 32 32', `<rect x="3" y="7" width="26" height="18" fill="${PAPER}" stroke="${DARK}" stroke-opacity=".75" stroke-width="1.6"/><path d="M6 13h17v-1h1v1h2v2h-6l-1 1h-3l-1.5 5h-3l1-4H10l-3 3H6z" fill="${DARK}"/>`],
  enemy: () => ['0 0 32 32', `<path d="M16 26 5 8h22z" fill="${RED}" stroke="${DARK}" stroke-opacity=".7" stroke-width="1.6"/>`],
};

/** Arrow head that orbits a marker clamped to the screen edge. */
export const EDGE = `<path d="M32 1.5 39 10H25z" fill="${AMBER}" stroke="${DARK}" stroke-opacity=".75" stroke-width="1.2"/>`;

export const CHEVRON_LEFT = '<path d="M9 2 3 8l6 6" fill="none" stroke="currentColor" stroke-width="2.2"/>';
export const CHEVRON_RIGHT = '<path d="M3 2l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2"/>';
export const NEEDLE = `<path d="M0 0h14L7 9z" fill="${PAPER}"/>`;
export const PLAYER = `<path d="M12 2.5 19.5 21 12 16.8 4.5 21z" fill="${PAPER}" stroke="${DARK}" stroke-width="1.5" stroke-linejoin="round"/>`;
export const CONE = '<defs><linearGradient id="cone" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><path d="M60 90 4 0h112z" fill="url(#cone)"/>';
export const GRENADE = `<path d="M8.5 6.5V4H7V2h7l3 5.5-1.5 1-2-3v1c3 1.2 4.6 4 4.6 7.4C18.100 19 15 23 11 23s-7-4-7-9.100c0-3.400 1.700-6.200 4.500-7.400z" fill="${PAPER}"/>`;
export const SKULL = `<path d="M10 1.500c4.700 0 8 3.200 8 7.500 0 2.800-1.200 4.600-3 5.700V18H5v-3.300C3.200 13.600 2 11.800 2 9c0-4.300 3.300-7.500 8-7.500zM6.700 8.300a1.900 1.900 0 1 0 0 3.800 1.900 1.900 0 0 0 0-3.800zm6.600 0a1.900 1.900 0 1 0 0 3.800 1.900 1.900 0 0 0 0-3.800z" fill="${RED}"/>`;
export const TICK = `<path d="M3 10.500 8 15.500 17 5" fill="none" stroke="${AMBER}" stroke-width="2.400"/>`;
export const NOW = `<path d="M10 2 18 10 10 18 2 10Z" fill="${AMBER}"/>`;
export const TODO = '<path d="M10 3 17 10 10 17 3 10Z" fill="none" stroke="currentColor" stroke-width="1.500"/>';

/** Fire-mode bullets: one, three or an unbroken row. */
export const MODES = {
  semi: '<rect x="25" y="2" width="4" height="12" fill="currentColor"/>',
  burst: '<path d="M11 2h4v12h-4zM18 2h4v12h-4zM25 2h4v12h-4z" fill="currentColor"/>',
  auto: '<path d="M4 2h4v12H4zM11 2h4v12h-4zM18 2h4v12h-4zM25 2h4v12h-4z" fill="currentColor"/>',
};

/** Four strokes around the aim point. */
export const hitMark = (colour, inner, outer, width) => {
  const line = (x, y) => `M${32 + x * inner} ${32 + y * inner}L${32 + x * outer} ${32 + y * outer}`;
  const path = line(-1, -1) + line(1, -1) + line(-1, 1) + line(1, 1);
  return `<path d="${path}" stroke="#000" stroke-opacity=".5" stroke-width="${width + 1.6}"/><path d="${path}" stroke="${colour}" stroke-width="${width}"/>`;
};
export const HITS = {
  normal: hitMark(PAPER, 8, 17, 2.2), head: hitMark(AMBER, 7, 19, 2.8), kill: hitMark(RED, 8, 22, 3.2),
};

/** Damage arc: a tapered crescent at the top of a 400 px circle. The caller rotates it. */
export const ARC = '<path d="M118 47.600A173 173 0 0 1 282 47.600 214 214 0 0 0 118 47.600Z" fill="rgb(12 4 3)" fill-opacity=".45"/><path d="M124 45.500A173 173 0 0 1 276 45.500 205 205 0 0 0 124 45.500Z" fill="rgb(212 48 30)"/><path d="M152 37.500A170 170 0 0 1 248 37.500 190 190 0 0 0 152 37.500Z" fill="rgb(255 132 104)"/>';

/** Simple silhouettes for weapons that have no rendered icon. */
const SHAPES = {
  rifle: 'M2 13h20l3-4h22l2-3h7l1 3h26v-3h3v3h22v3h9v2H88v2H70l-3 3h-6l5 14h-8l-5-13h-6l-4 9h-7l2-10H25L8 24H2z',
  pistol: 'M34 8h44v9H56l-2 5h-6l-5 14H32l5-16-4-5z',
  shotgun: 'M2 14h18l6-4h26l2-1h62v4H92v3H62l-3 3h-9l-3 6h-5l1-7H26L8 25H2z',
};
const uri = (path) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 118 38'><path d='${path}'/></svg>`)}")`;

/** Icons rendered from the real gun models, by weapon id. See src/ui/tools/icons.js. */
export const GUN_FILES = new Set();

/** CSS image for a weapon id, used as a mask. */
export function gunImage(id = '') {
  if (GUN_FILES.has(id)) return `url("${new URL(`./assets/ui/guns/${id}.webp`, document.baseURI)}")`;
  if (/pist|side|hand|9|45/i.test(id)) return uri(SHAPES.pistol);
  if (/shot|breach|12/i.test(id)) return uri(SHAPES.shotgun);
  return uri(SHAPES.rifle);
}
