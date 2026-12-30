// Auto slow-connection / low-data mode + lite (smoothness) mode.
//
// One source of truth, no imports (artwork/store/App/swr all read it,
// so it must never create a cycle):
//  - mode 'auto' (default) | 'on' | 'off', persisted in localStorage.
//  - auto turns ON when the browser reports Data Saver (saveData), a
//    slow effectiveType (slow-2g/2g, weak 3g), a low downlink, very
//    high RTT, being offline, OR when runtime evidence says the
//    connection is actually slow: repeated fetches taking >=3.5s to
//    first byte, or playback stalls (store feeds those in). Runtime
//    evidence decays, so auto recovers by itself when things speed up.
//  - while active: stream quality is capped at 96kbps (the user's
//    saved quality preference is NOT overwritten), artwork is served
//    at light sizes, prefetch is skipped, and html.mj-low-data kills
//    backdrop blur / decorative animation in styles.css.
//  - html.mj-lite is the smoothness twin: low-data OR a low-end
//    device (weak CPU/RAM, see isLowEndSpecs) — Lottie/Liquid Glass are
//    skipped entirely there, not just CSS-hidden.
export type LowDataMode = 'auto' | 'on' | 'off';
export type LowDataReason =
  | 'manual' | 'save-data' | 'slow-connection' | 'runtime' | 'offline' | null;

export interface ConnectionLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number; // Mbps, browser estimate (capped on fast links)
  rtt?: number; // ms
  type?: string;
  addEventListener?: (type: string, cb: () => void) => void;
  removeEventListener?: (type: string, cb: () => void) => void;
}

export interface LowDataState {
  mode: LowDataMode;
  active: boolean;
  lite: boolean;
  reason: LowDataReason;
  effectiveType: string;
  downlink: number | null;
  saveData: boolean;
}

const LS_KEY = 'mj-low-data';
const SLOW_FETCH_MS = 3500;
const FAST_FETCH_MS = 1500;
const RUNTIME_TTL_MS = 120_000; // runtime-slow evidence expires

/** Is this connection slow / data-saver, from browser signals alone? */
export function classifyConnection(
  conn: ConnectionLike | null | undefined,
  online = true,
): { slow: boolean; reason: LowDataReason } {
  if (!online) return { slow: true, reason: 'offline' };
  if (!conn) return { slow: false, reason: null };
  if (conn.saveData) return { slow: true, reason: 'save-data' };
  const et = (conn.effectiveType || '').toLowerCase();
  const down = typeof conn.downlink === 'number' && conn.downlink > 0 ? conn.downlink : null;
  const rtt = typeof conn.rtt === 'number' && conn.rtt > 0 ? conn.rtt : null;
  if (et === 'slow-2g' || et === '2g') return { slow: true, reason: 'slow-connection' };
  // 96kbps audio + artwork needs ~0.3Mbps sustained; below 0.8Mbps
  // estimate, 160/320kbps streams stall and covers crawl.
  if (down !== null && down < 0.8) return { slow: true, reason: 'slow-connection' };
  if (et === '3g' && ((down !== null && down < 1.2) || (rtt !== null && rtt >= 500)))
    return { slow: true, reason: 'slow-connection' };
  if (rtt !== null && rtt >= 1000 && (down === null || down < 1.5))
    return { slow: true, reason: 'slow-connection' };
  return { slow: false, reason: null };
}

export function resolveLowData(
  mode: LowDataMode,
  conn: ConnectionLike | null | undefined,
  runtimeSlow = false,
  online = true,
): { active: boolean; reason: LowDataReason } {
  if (mode === 'on') return { active: true, reason: 'manual' };
  if (mode === 'off') return { active: false, reason: null };
  const c = classifyConnection(conn, online);
  if (c.slow) return { active: true, reason: c.reason };
  if (runtimeSlow) return { active: true, reason: 'runtime' };
  return { active: false, reason: null };
}

/** Stream-quality cap: low-data never streams/downloads above 96kbps.
 *  The saved preference itself is left alone, so turning low-data off
 *  (or the connection recovering) restores it with no re-picking. */
export function capQuality<T extends string>(quality: T, active: boolean): T | '96kbps' {
  return active ? '96kbps' : quality;
}

/** Light artwork tiers: roughly half the pixels (quarter the bytes),
 *  capped at 320px so Saavn art snaps to its 150px variant instead of
 *  500px and Apple/Deezer stop shipping 700-1000px heroes. */
export function lightArtPx(px: number, active: boolean): number {
  if (!active) return px;
  if (px <= 160) return 96;
  if (px <= 240) return 144;
  if (px <= 400) return 200;
  if (px <= 600) return 300;
  return 320;
}

export const isLowDataMode = (v: unknown): v is LowDataMode =>
  v === 'auto' || v === 'on' || v === 'off';

/* ---------------- runtime state ---------------- */

function readMode(): LowDataMode {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    return isLowDataMode(v) ? v : 'auto';
  } catch { return 'auto'; }
}

function currentConnection(): ConnectionLike | null {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    return (nav as { connection?: ConnectionLike } | undefined)?.connection ?? null;
  } catch { return null; }
}

/** Pure low-end classification (exported for tests): very weak
 *  devices, or weak CPU + weak RAM together. A mid phone (8 cores /
 *  4GB bucket) stays full-fat; a 4-core/4GB budget phone goes lite
 *  (no Liquid Glass, no Lottie, no backdrop blur) instead of janking. */
export function isLowEndSpecs(cores: number, memGb: number): boolean {
  return (cores > 0 && cores <= 2) || (memGb > 0 && memGb <= 2)
    || (cores > 0 && cores <= 4 && memGb > 0 && memGb <= 4);
}
function isLowEndDevice(): boolean {
  try {
    if (typeof navigator === 'undefined') return false;
    return isLowEndSpecs(
      navigator.hardwareConcurrency || 0,
      (navigator as { deviceMemory?: number }).deviceMemory || 0);
  } catch { return false; }
}

let mode: LowDataMode = readMode();
let slowHits = 0;
let lastSlowAt = 0;
let runtimeTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const runtimeSlowNow = () =>
  slowHits >= 2 && Date.now() - lastSlowAt <= RUNTIME_TTL_MS;

function computeState(): LowDataState {
  const conn = currentConnection();
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const { active, reason } = resolveLowData(mode, conn, runtimeSlowNow(), online);
  return {
    mode, active, reason,
    lite: active || isLowEndDevice(),
    effectiveType: conn?.effectiveType || '',
    downlink: typeof conn?.downlink === 'number' ? conn.downlink : null,
    saveData: !!conn?.saveData,
  };
}

let snapshot: LowDataState = computeState();

function publish(): void {
  const next = computeState();
  const changed = next.mode !== snapshot.mode || next.active !== snapshot.active
    || next.lite !== snapshot.lite || next.reason !== snapshot.reason
    || next.effectiveType !== snapshot.effectiveType
    || next.downlink !== snapshot.downlink || next.saveData !== snapshot.saveData;
  snapshot = next;
  if (typeof document !== 'undefined' && document.documentElement?.classList) {
    const root = document.documentElement;
    root.classList.toggle('mj-low-data', next.active);
    root.classList.toggle('mj-lite', next.lite);
    root.dataset.lowData = next.mode;
    root.dataset.lowDataActive = next.active ? '1' : '0';
  }
  if (changed) for (const cb of [...listeners]) { try { cb(); } catch { /* listener */ } }
}

export function getLowDataState(): LowDataState {
  // Lazy expiry: runtime evidence older than the TTL no longer counts,
  // even if the expiry timer was throttled in a background tab.
  if (snapshot.reason === 'runtime' && !runtimeSlowNow()) publish();
  return snapshot;
}
export const isLowDataActive = (): boolean => getLowDataState().active;
export const isLiteMode = (): boolean => getLowDataState().lite;
/** Prefetch (tab warming, hover warming, next-track stream) is the
 *  first thing low-data turns off. */
export const shouldPrefetch = (): boolean => !isLowDataActive();
export const effectiveQuality = <T extends string>(q: T): T | '96kbps' =>
  capQuality(q, isLowDataActive());

export function subscribeLowData(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function setLowDataMode(next: LowDataMode): void {
  mode = next;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LS_KEY, next);
  } catch { /* private mode: session-only */ }
  if (next !== 'auto') { slowHits = 0; lastSlowAt = 0; }
  publish();
}

/** Runtime evidence: one slow fetch/stall. Two hits (or one >=7s)
 *  flip auto mode on; fast fetches decay the count so a single bad
 *  moment never sticks, and the whole signal expires after 2min. */
export function noteFetchTiming(ms: number): void {
  if (mode !== 'auto' || !Number.isFinite(ms) || ms < 0) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (ms >= SLOW_FETCH_MS) {
    slowHits += ms >= SLOW_FETCH_MS * 2 ? 2 : 1;
    lastSlowAt = Date.now();
    if (runtimeTimer) clearTimeout(runtimeTimer);
    runtimeTimer = setTimeout(() => { slowHits = 0; publish(); }, RUNTIME_TTL_MS + 50);
    publish();
  } else if (ms < FAST_FETCH_MS && slowHits > 0) {
    slowHits -= 1;
    if (slowHits < 2) publish();
  }
}
/** Playback stall (waiting -> playing) is the same signal, stronger. */
export const notePlaybackStall = (ms: number): void => noteFetchTiming(ms);

/** Test hook: clear runtime evidence + mode without touching storage
 *  semantics of the app itself. */
export function resetLowDataForTests(nextMode: LowDataMode = 'auto'): void {
  mode = nextMode; slowHits = 0; lastSlowAt = 0;
  if (runtimeTimer) { clearTimeout(runtimeTimer); runtimeTimer = null; }
  publish();
}

/* ---------------- browser wiring ---------------- */

let inited = false;
export function initLowData(): void {
  // Real browser only: tests stub window/document as plain objects.
  if (inited || typeof window === 'undefined'
    || typeof window.addEventListener !== 'function'
    || typeof document === 'undefined' || !document.documentElement?.classList) {
    publish(); return;
  }
  inited = true;
  publish();
  const conn = currentConnection();
  conn?.addEventListener?.('change', () => {
    // A clearly-fast connection clears stale runtime evidence.
    if (!classifyConnection(currentConnection()).slow
      && (currentConnection()?.downlink ?? 0) >= 2) slowHits = 0;
    publish();
  });
  window.addEventListener('online', publish);
  window.addEventListener('offline', publish);
  // Time fetches to first byte (fetch resolves at headers). This is
  // how auto mode notices a connection the browser calls "4g" but
  // that behaves like 2g. Transparent: same promise, same errors;
  // aborted-by-design requests (search deadlines) are not evidence.
  const origFetch = window.fetch?.bind(window);
  if (origFetch && !(window.fetch as { __mjLowData?: boolean }).__mjLowData) {
    const wrapped = ((...args: Parameters<typeof fetch>) => {
      const started = performance.now();
      const job = origFetch(...args);
      void job.then(
        () => noteFetchTiming(performance.now() - started),
        (err: unknown) => {
          if ((err as { name?: string })?.name !== 'AbortError')
            noteFetchTiming(performance.now() - started);
        },
      );
      return job;
    }) as typeof fetch & { __mjLowData?: boolean };
    wrapped.__mjLowData = true;
    window.fetch = wrapped;
  }
}

// Activate on first import in the browser (store/App/artwork all pull
// this in before first paint finishes); main.tsx also calls init.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') initLowData();
