/**
 * Leveled, namespaced logging. The rest of the code never calls `console` directly.
 *
 * Usage:
 *   const log = createLogger('weapons');
 *   log.info('equipped', weapon.id);
 *
 * The level comes from `?log=debug|info|warn|error` (default `warn`). The last 500 records
 * are kept in memory, so the capture tool can read them through `window.__game.logs()`.
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const params = new URLSearchParams(globalThis.location?.search ?? '');
const threshold = LEVELS[params.get('log')] ?? LEVELS.warn;
const history = [];

/** @param {string} scope Short name of the module, shown in front of every record. */
export function createLogger(scope) {
  const write = (level) => (...args) => {
    history.push({ t: performance.now(), level, scope, text: args.map(describe).join(' ') });
    if (history.length > 500) history.shift();
    if (LEVELS[level] >= threshold) console[level](`[${scope}]`, ...args);
  };
  return { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') };
}

/** Turn any value into short text for the in-memory history. */
function describe(value) {
  if (value instanceof Error) return value.stack ?? value.message;
  if (typeof value !== 'object' || value === null) return String(value);
  try { return JSON.stringify(value)?.slice(0, 400); } catch { return Object.prototype.toString.call(value); }
}

/** @returns {Array<{t:number, level:string, scope:string, text:string}>} Recent log records. */
export const logHistory = () => history.slice();
