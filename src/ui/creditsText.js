/**
 * Credits for the credits page, taken from docs/credits/*.md when the game is built.
 * Some sources are CC BY or MIT, so the player must be able to read the author, licence and address of every one.
 */
const FILES = import.meta.glob('../../docs/credits/*.md', { query: '?raw', import: 'default', eager: true });
const LICENCES = import.meta.glob('../../docs/credits/licences/*.md', { query: '?raw', import: 'default', eager: true });
const NAMES = { level: 'Level', render: 'Sky and light', weapons: 'Weapons', enemies: 'Characters', fx: 'Effects', audio: 'Audio', ui: 'Interface', lead: 'Engine' };
const ORDER = ['weapons', 'enemies', 'level', 'render', 'fx', 'audio', 'ui', 'lead'];
const LONG_LIST = 90; // Characters of a file list that are shown. The rest is only of use to developers.

const plain = (text) => text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)').replace(/[*`]/g, '').trim();
const cells = (line) => line.replace(/^\||\|$/g, '').split('|').map(plain);
const URL = /https?:\/\/[^\s,)]+/g;

/** One table row as a credit: what it is called, who made it under which licence, where it is from, what it is used for. */
function fromRow(header, row) {
  const field = (name) => row[header.findIndex((title) => title.toLowerCase() === name)] ?? '';
  const source = field('title') || field('source'); const used = field('asset') || field('files');
  const links = [...new Set([...(source.match(URL) ?? []), ...(field('url').match(URL) ?? [])])];
  const title = source.replace(URL, '').replace(/[\s,(]+\)?$/, '').replace(/^"|"(?=,|$)/g, '').replace(/,\s*,/g, ',').trim();
  const known = title && !/^[\W_]*$/.test(title);
  return { title: known ? title : used, by: [field('author'), field('licence')].filter(Boolean).join(', '), links, used: known && used.length <= LONG_LIST ? used : '' };
}

/** Turn a Markdown credits file into credits (tables, lists) and paragraphs. */
export function parse(markdown) {
  const entries = []; let header = null; let paragraph = null;
  for (const raw of markdown.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('|')) {
      paragraph = null;
      if (/^\|[\s:|-]+\|$/.test(line)) continue;
      if (!header) { header = cells(line); continue; }
      entries.push(fromRow(header, cells(line)));
      continue;
    }
    header = null;
    if (!line || line.startsWith('#')) { paragraph = null; continue; }
    if (/^[-*]\s/.test(line)) { entries.push(paragraph = { text: plain(line.slice(2)), row: true }); continue; }
    if (paragraph) paragraph.text += ` ${plain(line)}`; else entries.push(paragraph = { text: plain(line) });
  }
  // Notes about build scripts and folders are for developers.
  return entries.filter(({ text, row }) => text === undefined || row || !/^(Scripts\.|All files are|Written by|Sources are fetched)/.test(text));
}

/** @returns {Array<{title: string, entries: Array<{title?, by?, links?, used?, text?}>}>} */
export function creditSections() {
  const id = (path) => path.match(/([^/]+)\.md$/)[1];
  const rank = (name) => (ORDER.indexOf(name) + 99) % 99;
  const sections = Object.entries(FILES).map(([path, text]) => [id(path), text]).sort(([a], [b]) => rank(a) - rank(b))
    .map(([name, text]) => ({ title: NAMES[name] ?? name, entries: parse(text) }));
  sections.push({ title: 'Software', entries: [
    { title: 'three.js, with its add-on loaders and SMAA', by: 'three.js authors, MIT', links: ['https://threejs.org'] },
    { title: 'Rapier physics', by: 'Dimforge, Apache 2.0', links: ['https://rapier.rs'] },
    { title: 'three-mesh-bvh', by: 'Garrett Johnson, MIT', links: ['https://github.com/gkjohnson/three-mesh-bvh'] },
    { title: 'meshoptimizer decoder', by: 'Arseny Kapoulkine, MIT', links: ['https://github.com/zeux/meshoptimizer'] },
  ] });
  sections.push({ title: 'Licence texts', entries: [
    { title: 'Creative Commons Attribution 4.0 (CC BY 4.0)', by: '', links: ['https://creativecommons.org/licenses/by/4.0/'] },
    { title: 'Creative Commons Zero (CC0 1.0)', by: '', links: ['https://creativecommons.org/publicdomain/zero/1.0/'] },
    ...Object.values(LICENCES).flatMap((text) => parse(text)),
  ] });
  return sections.filter((s) => s.entries.length);
}
