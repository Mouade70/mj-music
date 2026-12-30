// Stale-while-revalidate cache: memory + localStorage.
//
// Why: every tab switch used to unmount the view, throw its data away
// and refetch from zero (skeleton flash + seconds of network on a
// phone connection), and a reload started completely cold even though
// the chart/search/artist data from a minute ago was still good.
// Now a view renders the cached copy instantly and revalidates in the
// background; the fresh copy only replaces it when it actually changed.
//
// Bounds: localStorage is shared and small (~5MB), so the persisted
// store is capped by entries AND total characters, evicting oldest
// first. Writes are debounced to idle time so serialising never
// blocks a scroll or a tap. A corrupt/full store degrades to a miss.

import { shouldPrefetch } from './lowdata';

interface Entry<T> { at: number; data: T }

const LS_KEY = 'mj-swr-v1';
/** Hard expiry: past this age an entry is never served, however the
    network behaves — week-old charts/searches are worse than a
    skeleton. Within it, stale data may still cover a network
    failure (see swrRevalidate). */
export const SWR_MAX_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 48;
const MAX_TOTAL_CHARS = 1_400_000;
const MAX_ENTRY_CHARS = 300_000;

const mem = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
let loaded = false;
let generation = 0; // bumped by swrClear: in-flight loads must not resurrect cleared entries
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function load(): void {
  if (loaded) return;
  loaded = true;
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}') as Record<string, Entry<unknown>>;
    for (const [k, v] of Object.entries(raw))
      if (v && typeof v.at === 'number' && 'data' in v && Date.now() - v.at <= SWR_MAX_STALE_MS)
        mem.set(k, v);
  } catch { /* corrupt cache is just a cache miss */ }
}

function prune(): void {
  // Oldest-first eviction until within both caps.
  const sorted = [...mem.entries()].sort((a, b) => a[1].at - b[1].at);
  let total = 0;
  const sizes = new Map<string, number>();
  for (const [k, v] of sorted) {
    const n = JSON.stringify(v.data)?.length ?? 0;
    sizes.set(k, n);
    total += n;
  }
  for (const [k] of sorted) {
    if (mem.size <= MAX_ENTRIES && total <= MAX_TOTAL_CHARS) break;
    total -= sizes.get(k) ?? 0;
    mem.delete(k);
  }
}

function scheduleSave(): void {
  if (typeof localStorage === 'undefined' || saveTimer) return;
  const gen = generation;
  const save = () => {
    if (gen !== generation) return; // cleared after scheduling
    saveTimer = null;
    try {
      prune();
      localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(mem)));
    } catch {
      // Quota: drop the oldest half and retry once, then give up quietly.
      try {
        const sorted = [...mem.entries()].sort((a, b) => a[1].at - b[1].at);
        for (const [k] of sorted.slice(0, Math.ceil(sorted.length / 2))) mem.delete(k);
        localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(mem)));
      } catch { /* cache is best-effort */ }
    }
  };
  // Idle time: serialising ~1MB must never compete with scrolling.
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: object) => number }).requestIdleCallback;
  saveTimer = setTimeout(() => (ric ? ric(save, { timeout: 2000 }) : save()), 300);
}

/** Cached value + timestamp, or null when missing/expired. Entries
    older than maxStaleMs (default SWR_MAX_STALE_MS) are evicted and
    never served. */
export function swrPeek<T>(key: string, maxStaleMs: number = SWR_MAX_STALE_MS, now: number = Date.now()): Entry<T> | null {
  load();
  const hit = mem.get(key) as Entry<T> | undefined;
  if (!hit) return null;
  if (now - hit.at > maxStaleMs) { mem.delete(key); scheduleSave(); return null; }
  return hit;
}

/** Is this entry still inside its fresh window (no revalidation)? */
export function swrIsFresh(hit: Entry<unknown> | null, freshMs: number, now: number = Date.now()): boolean {
  return !!hit && freshMs > 0 && now - hit.at < freshMs;
}

/** Store a value (memory now, localStorage at idle). Oversize = memory only. */
export function swrWrite<T>(key: string, data: T, gen: number = generation): void {
  if (gen !== generation) return; // cleared while this load was in flight
  load();
  if (data === null || data === undefined) return;
  if (Array.isArray(data) && data.length === 0) return; // never cache empties: they block retries
  let size = 0;
  try { size = JSON.stringify(data)?.length ?? 0; } catch { return; }
  mem.delete(key);
  mem.set(key, { at: Date.now(), data });
  if (mem.size > MAX_ENTRIES * 2) prune();
  if (size <= MAX_ENTRY_CHARS) scheduleSave();
}

/**
 * Dedupe concurrent loads for the same key: home, browse and search
 * all ask for the same chart — one network round-trip serves all.
 */
export function swrDedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const job = fn().finally(() => { if (inflight.get(key) === job) inflight.delete(key); });
  inflight.set(key, job as Promise<unknown>);
  return job;
}

export interface SwrResult<T> {
  data: T;
  /** Served from cache without a network round-trip. */
  fromCache: boolean;
  /** Network failed and stale cache covered it. */
  stale: boolean;
  /** Fresh data differs from what was cached. */
  changed: boolean;
}

/**
 * One revalidation cycle with explicit semantics:
 * - fresh entry (< freshMs): served as-is, no fetch;
 * - stale entry: fetched; new data replaces it (`changed` reports
 *   whether it actually differs — identical data just refreshes the
 *   timestamp), a network failure keeps serving the stale copy
 *   instead of blanking the view, and a real empty result evicts it;
 * - missing/expired entry: fetched; failure propagates so the view
 *   can show its error state rather than ancient data.
 */
export async function swrRevalidate<T>(
  key: string, fn: () => Promise<T>,
  opts?: { freshMs?: number; maxStaleMs?: number },
): Promise<SwrResult<T>> {
  const gen = generation;
  const hit = swrPeek<T>(key, opts?.maxStaleMs);
  if (swrIsFresh(hit, opts?.freshMs ?? 0))
    return { data: hit!.data, fromCache: true, stale: false, changed: false };
  let data: T;
  try {
    data = await swrDedupe(key, fn);
  } catch (e) {
    if (hit) return { data: hit.data, fromCache: true, stale: true, changed: false };
    throw e;
  }
  if (gen !== generation) return { data, fromCache: false, stale: false, changed: false };
  if (Array.isArray(data) && data.length === 0) {
    // A real empty answer is a data change: evict the stale copy so
    // it cannot resurrect on the next peek. (Empties themselves are
    // never cached — see swrWrite — so retries stay possible.)
    if (hit) { mem.delete(key); scheduleSave(); }
    return { data, fromCache: false, stale: false, changed: !!hit };
  }
  let changed = !hit;
  if (hit) {
    try { changed = JSON.stringify(hit.data) !== JSON.stringify(data); }
    catch { changed = true; }
  }
  swrWrite(key, data, gen);
  return { data, fromCache: false, stale: false, changed };
}

let warmInflight = 0;
export const PREFETCH_MAX_CONCURRENT = 2;
/** Warm a key in the background (prefetch); no-op when already fresh.
 *  Hard budget: at most 2 concurrent prefetches — hover/idle warmers
 *  used to fan out unbounded and compete with the user's own tap /
 *  the playing stream. Excess intent is dropped, not queued (by the
 *  time a slot frees, the user has moved on). */
export function swrWarm<T>(key: string, freshMs: number, fn: () => Promise<T>): void {
  // Low-data / slow connection: prefetch is exactly the traffic the
  // user cannot afford. Every warmer (tab idle, hover) funnels here.
  if (!shouldPrefetch()) return;
  if (warmInflight >= PREFETCH_MAX_CONCURRENT) return;
  warmInflight++;
  void swrRevalidate(key, fn, { freshMs })
    .catch(() => { /* prefetch is optional */ })
    .finally(() => { warmInflight--; });
}

/** Test hook / settings "clear cache" support. */
export function swrClear(): void {
  generation++;
  mem.clear();
  inflight.clear();
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
}
