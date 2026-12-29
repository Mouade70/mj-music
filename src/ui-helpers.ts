/** Pure UI-state helpers (no DOM/React) so the audit fixes are unit
 *  testable: settings search matching, focus-trap wrap math, search
 *  outcome classification and the Android/browser back-step order. */

/** Lowercase + strip diacritics so "beyonce" matches "Beyoncé" and
 *  settings search works the same in every language. Arabic letters
 *  are kept (only combining marks are removed). */
export const normalizeQuery = (v: string): string =>
  v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Every whitespace-separated term must appear in some field. */
export function matchesQuery(query: string, fields: readonly string[]): boolean {
  const terms = normalizeQuery(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = fields.map(normalizeQuery);
  return terms.every((term) => hay.some((f) => f.includes(term)));
}

/** Next index inside a focus trap. `current` is the index of the
 *  focused element, or -1 when focus is outside the dialog. */
export function trapIndex(count: number, current: number, shiftKey: boolean): number {
  if (count <= 0) return -1;
  if (current < 0) return shiftKey ? count - 1 : 0;
  return (current + (shiftKey ? -1 : 1) + count) % count;
}

export type SearchOutcome = 'results' | 'empty' | 'error';
/** Classify a finished search for the selected category/filter view.
 *  - something visible in this category -> results
 *  - raw results exist but the category/filter hides them all -> empty
 *    (never a blank page, and never blame the network)
 *  - nothing at all and at least one source failed -> error + retry
 *    (a failed source must not masquerade as "no results")
 *  - nothing at all, every source answered -> genuine empty */
export function searchOutcome(visible: number, rawTotal: number, failedSources: number): SearchOutcome {
  if (visible > 0) return 'results';
  if (rawTotal > 0) return 'empty';
  return failedSources > 0 ? 'error' : 'empty';
}

export type BackStep = 'menu' | 'now-playing' | 'stack' | 'search' | 'home' | 'exit';
/** One Android/browser back press, innermost layer first: track menu,
 *  then Now Playing, then the route stack, then search back to its
 *  tab, then any other screen back home, then (root tab) exit. */
export function backStep(s: {
  menuOpen: boolean; nowOpen: boolean; stackLength: number;
  routeName: string; isTabRoute: boolean;
}): BackStep {
  if (s.menuOpen) return 'menu';
  if (s.nowOpen) return 'now-playing';
  if (s.stackLength > 0) return 'stack';
  if (s.routeName === 'search') return 'search';
  if (!s.isTabRoute) return 'home';
  return s.routeName === 'listen' ? 'exit' : 'home';
}
