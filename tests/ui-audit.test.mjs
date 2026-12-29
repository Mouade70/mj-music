import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { matchesQuery, normalizeQuery, trapIndex, searchOutcome, backStep } =
  await import('../src/ui-helpers.ts');
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const ui = read('src/components/ui.tsx');
const collab = read('src/components/Collab.tsx');
const auth = read('src/components/AuthGate.tsx');
const account = read('src/components/Account.tsx');
const styles = read('src/styles.css');

test('settings search matching: diacritics, multi-term, empty query', () => {
  assert.equal(normalizeQuery('  Beyoncé '), 'beyonce');
  assert.equal(matchesQuery('dark', ['Appearance', 'Dark', 'dark mode']), true);
  assert.equal(matchesQuery('lyrics sync', ['Lyrics sync', 'offset']), true);
  assert.equal(matchesQuery('lyrics backup', ['Lyrics sync', 'offset']), false);
  assert.equal(matchesQuery('', ['anything']), true);
  assert.equal(matchesQuery('جودة', ['جودة الصوت']), true);
});

test('focus trap wrap math: edges, outside focus, empty dialog', () => {
  assert.equal(trapIndex(3, 2, false), 0);
  assert.equal(trapIndex(3, 0, true), 2);
  assert.equal(trapIndex(3, 1, false), 2);
  assert.equal(trapIndex(3, -1, false), 0);
  assert.equal(trapIndex(3, -1, true), 2);
  assert.equal(trapIndex(0, -1, false), -1);
});

test('search outcome: category/filter empty vs source failure vs genuine empty', () => {
  assert.equal(searchOutcome(3, 3, 2), 'results');
  // Artist-only match: raw results exist, songs category shows none.
  assert.equal(searchOutcome(0, 1, 0), 'empty');
  // Everything failed: error with retry, not "no results".
  assert.equal(searchOutcome(0, 0, 1), 'error');
  assert.equal(searchOutcome(0, 0, 0), 'empty');
});

test('back step order: menu, now playing, stack, search, home, exit', () => {
  const base = { menuOpen: false, nowOpen: false, stackLength: 0, routeName: 'listen', isTabRoute: true };
  assert.equal(backStep({ ...base, menuOpen: true, nowOpen: true }), 'menu');
  assert.equal(backStep({ ...base, nowOpen: true, stackLength: 2 }), 'now-playing');
  assert.equal(backStep({ ...base, stackLength: 1, routeName: 'artist', isTabRoute: false }), 'stack');
  assert.equal(backStep({ ...base, routeName: 'search', isTabRoute: false }), 'search');
  assert.equal(backStep({ ...base, routeName: 'settings', isTabRoute: false }), 'home');
  assert.equal(backStep({ ...base, routeName: 'library' }), 'home');
  assert.equal(backStep(base), 'exit');
});

test('mini player: transport buttons stop click, touch and keyboard propagation', () => {
  const mini = app.slice(app.indexOf('function MiniPlayer'), app.indexOf('/* Lyrics clock'));
  assert.match(mini, /className="mini-open"/);
  assert.equal((mini.match(/onTouchStart=\{stop\} onTouchEnd=\{stop\} onKeyDown=\{stop\}/g) || []).length, 2);
  assert.equal((mini.match(/e\.stopPropagation\(\); (toggle|next)\(\)/g) || []).length, 2);
  assert.doesNotMatch(mini, /GlassSurface[^>]*onClick=\{onOpen\}/);
});

test('Android/browser back: history entries, popstate restore, overlay close', () => {
  assert.match(app, /history\.pushState\(\{ mjNav: navId\.current \}/);
  assert.match(app, /addEventListener\('popstate', onPop\)/);
  assert.match(app, /applySnapshot\(snap, true\)/);
  // Settings sub-screen is part of the route snapshot.
  assert.match(app, /name: 'settings'; screen\?: SettingsScreen/);
  assert.match(app, /go\(\{ name: 'settings', screen: sc \}\)/);
  // Local sheets push their own back entry.
  assert.match(ui, /history\.pushState\(\{ mjNav: navId, mjOverlay: token \}/);
  assert.match(app, /useBackOverlay\(true, onClose\)/);
  // Tapping a tab while searching goes to that tab.
  assert.doesNotMatch(app, /if \(searching\) return closeSearch\(\)/);
});

test('dialogs: focus trap, Escape and focus return on every modal surface', () => {
  assert.match(ui, /trapStack/);
  assert.match(ui, /opener\.focus\(\{ preventScroll: true \}\)/);
  assert.match(ui, /e\.key === 'Escape'/);
  assert.match(ui, /e\.key !== 'Tab'/);
  // Track menu, Now Playing, create/edit sheets, auth gate, delete gate, ban.
  assert.ok((app.match(/useFocusTrap</g) || []).length >= 5, 'App dialogs use the trap');
  assert.match(auth, /useFocusTrap<HTMLDivElement>\(\)/);
  assert.match(account, /useFocusTrap<HTMLDivElement>/);
  assert.match(account, /data-autofocus/); // safe default: Cancel
});

test('unified StateView: loading/empty/error/retry across surfaces', () => {
  assert.match(ui, /export function StateView/);
  assert.match(ui, /role=\{kind === 'error' \? 'alert' : 'status'\}/);
  assert.ok((app.match(/<StateView/g) || []).length >= 15, 'App surfaces use StateView');
  assert.ok((collab.match(/<StateView/g) || []).length >= 3, 'Collab uses StateView');
  // No hand-rolled empty-state blocks left in App.
  assert.doesNotMatch(app, /className="empty-state"/);
  assert.doesNotMatch(app, /skeleton hero-skel/);
});

test('search states: partial banner, stale indicator, suggestions semantics', () => {
  assert.match(app, /failedSources\.length > 0 && outcome === 'results'/);
  assert.match(app, /searchOutcome\(visible, rawTotal, failedSources\.length\)/);
  assert.match(app, /className="search-busy"/);
  assert.doesNotMatch(app, /role="listbox"/);
  assert.match(app, /aria-live="polite"/);
});

test('collab operation states: per-op busy, error alert, load retry, share cancel', () => {
  assert.match(collab, /const \[op, setOp\] = useState<string \| null>\(null\)/);
  for (const key of ["run('create'", "run('join'", 'run(`add:${pl.id}`',
    'run(`remove:${pl.id}:${tr.id}`', 'run(`delete:${pl.id}`', "run('refresh'"])
    assert.ok(collab.includes(key), key);
  assert.match(collab, /role=\{msg\.kind === 'error' \? 'alert' : 'status'\}/);
  assert.match(collab, /AbortError/);
  // Failed refresh keeps existing lists instead of wiping to empty.
  assert.doesNotMatch(collab, /catch \(e\) \{\s*setLists\(\[\]\)/);
  assert.match(collab, /sourceByPlaylist/);
});

test('settings discoverability: search index, shortcuts, keyboard entry points', () => {
  assert.match(app, /id="settings-search"/);
  assert.match(app, /matchesQuery\(settingsQ/);
  assert.match(app, /settings-shortcuts/);
  assert.match(app, /e\.key\.toLowerCase\(\) === 'k'/);
  assert.match(app, /e\.key === ','/);
  assert.match(app, /e\.altKey && \['1', '2', '3', '4'\]/);
});

test('small-screen touch targets are at least 44px', () => {
  const layer = styles.slice(styles.indexOf('UI audit layer'));
  for (const sel of ['.chip{min-height:44px}', '.btn-small{min-height:44px}',
    '.bell-btn{width:44px;height:44px}', '.partial-retry{min-height:44px;',
    '.settings-input,.settings-select{min-height:44px', '.sugg-row{min-height:48px}',
    '.icon-btn{min-width:44px;min-height:44px}'])
    assert.ok(layer.includes(sel), sel);
  assert.match(layer, /@media \(max-width:420px\)/);
});
