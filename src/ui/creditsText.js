/**
 * Credits for the credits page, taken from docs/credits/*.md when the game is built.
 * Many sources are CC BY, so the player must be able to read the author and licence of each one.
 */
const FILES = import.meta.glob('../../docs/credits/*.md', { query: '?raw', import: 'default', eager: true });
const NAMES = { level: 'Level', render: 'Sky and light', weapons: 'Weapons', enemies: 'Characters', fx: 'Effects', audio: 'Audio', ui: 'Interface', lead: 'Engine' };

/** Turn a Markdown credits file into plain lines. Tables become comma-separated text. */
function parse(markdown) {
  return markdown.split('\n').map((line) => line.trim())
    .filter((line) => line && !/^#/.test(line) && !/^\|?[\s:|-]+\|?$/.test(line))
    .filter((line, i, all) => !(line.startsWith('|') && (i === 0 || !all[i - 1].startsWith('|')))) // table header
    .map((line) => line.replace(/^[-*]\s+/, '').replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()).filter(Boolean).join(' · ')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)').replace(/[*`]/g, ''));
}

/** @returns {Array<{title: string, entries: string[]}>} */
export function creditSections() {
  const sections = Object.entries(FILES).map(([path, text]) => {
    const id = path.match(/([^/]+)\.md$/)[1];
    return { title: NAMES[id] ?? id, entries: parse(text) };
  });
  sections.push({ title: 'Software', entries: ['three.js · MIT · threejs.org', 'postprocessing · Zlib · github.com/pmndrs/postprocessing', 'N8AO · CC0 · github.com/N8python/n8ao', 'Rapier · Apache 2.0 · rapier.rs', 'three-mesh-bvh · MIT · github.com/gkjohnson/three-mesh-bvh'] });
  return sections.filter((s) => s.entries.length);
}
