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

interface Entry<T> { at: number; data: T }

const LS_KEY = 'mj-swr-v1';
const MAX_ENTRIES = 48;
const MAX_TOTAL_CHARS = 1_400_000;
const MAX_ENTRY_CHARS = 300_000;

const mem = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function load(): void {
  if (loaded) return;
  loaded = true;
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}') as Record<string, Entry<unknown>>;
    for (const [k, v] of Object.entries(raw))
      if (v && typeof v.at === 'number' && 'data' in v) mem.set(k, v);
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
  const save = () => {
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

/** Cached value + timestamp, however stale (caller decides freshness). */
export function swrPeek<T>(key: string): Entry<T> | null {
  load();
  return (mem.get(key) as Entry<T> | undefined) ?? null;
}

/** Store a value (memory now, localStorage at idle). Oversize = memory only. */
export function swrWrite<T>(key: string, data: T): void {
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

/** Warm a key in the background (prefetch); no-op when already fresh. */
export function swrWarm<T>(key: string, freshMs: number, fn: () => Promise<T>): void {
  const hit = swrPeek<T>(key);
  if (hit && Date.now() - hit.at < freshMs) return;
  void swrDedupe(key, fn).then((d) => swrWrite(key, d)).catch(() => { /* prefetch is optional */ });
}

/** Test hook / settings "clear cache" support. */
export function swrClear(): void {
  mem.clear();
  inflight.clear();
  try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
}
