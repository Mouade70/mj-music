// Bounded in-memory cache + async request guard, shared by the engine.
//
// MM007: several engine modules kept plain Maps that only ever grew for the
// life of the tab (Saavn responses, lyrics, artwork, chart entries). Every
// cache is now an LruCache with a hard entry cap and a TTL, so a long
// session cannot accumulate unbounded metadata.
//
// MM001: RequestGuard is the generation counter behind the playback race
// fix in store.ts — every new playback intent takes the next id, and a
// stale async continuation must check `isCurrent(id)` before committing
// any state, so rapid track switching always lets the latest request win.

export interface LruCacheOptions {
  /** Hard cap on stored entries; least-recently-used entries are evicted. */
  maxEntries: number;
  /** Entries older than this (ms) are treated as absent. Omit = no expiry. */
  ttlMs?: number;
  /** Clock override for tests. */
  now?: () => number;
}

interface Entry<V> {
  value: V;
  at: number;
}

/**
 * Least-recently-used cache with optional TTL. `get`/`has` refresh recency;
 * `set` evicts from the cold end until within `maxEntries`. Cached `null`
 * values (negative results) are supported — use `has` to distinguish them
 * from a miss.
 */
export class LruCache<K, V> {
  readonly #map = new Map<K, Entry<V>>();
  readonly #maxEntries: number;
  readonly #ttlMs?: number;
  readonly #now: () => number;

  constructor(options: LruCacheOptions) {
    this.#maxEntries = Math.max(1, Math.floor(options.maxEntries) || 1);
    this.#ttlMs = options.ttlMs;
    this.#now = options.now ?? Date.now;
  }

  #expired(entry: Entry<V>): boolean {
    return this.#ttlMs !== undefined && this.#now() - entry.at >= this.#ttlMs;
  }

  #pruneExpired(): void {
    if (this.#ttlMs === undefined) return;
    for (const [key, entry] of this.#map) {
      if (this.#expired(entry)) this.#map.delete(key);
    }
  }

  get(key: K): V | undefined {
    const entry = this.#map.get(key);
    if (!entry) return undefined;
    if (this.#expired(entry)) {
      this.#map.delete(key);
      return undefined;
    }
    // Refresh recency: re-insert at the hot end.
    this.#map.delete(key);
    this.#map.set(key, entry);
    return entry.value;
  }

  has(key: K): boolean {
    const entry = this.#map.get(key);
    if (!entry) return false;
    if (this.#expired(entry)) {
      this.#map.delete(key);
      return false;
    }
    return true;
  }

  set(key: K, value: V): this {
    this.#map.delete(key);
    this.#map.set(key, { value, at: this.#now() });
    this.#pruneExpired();
    while (this.#map.size > this.#maxEntries) {
      const coldest = this.#map.keys().next().value as K;
      this.#map.delete(coldest);
    }
    return this;
  }

  delete(key: K): boolean {
    return this.#map.delete(key);
  }

  clear(): void {
    this.#map.clear();
  }

  /** Snapshot of live entries (for persistence layers). */
  entries(): [K, V][] {
    this.#pruneExpired();
    return [...this.#map.entries()].map(([k, e]) => [k, e.value]);
  }

  get size(): number {
    this.#pruneExpired();
    return this.#map.size;
  }
}

/**
 * Monotonic generation counter for async race control. Take an id with
 * `next()` when starting work; before committing results, verify
 * `isCurrent(id)` — any later `next()`/`invalidate()` makes earlier ids
 * stale. Id 0 is never issued and never current.
 */
export class RequestGuard {
  #seq = 0;

  /** Start a new generation and return its id (invalidates all earlier). */
  next(): number {
    return ++this.#seq;
  }

  /** Invalidate whatever generation is current, without starting work. */
  invalidate(): number {
    return ++this.#seq;
  }

  isCurrent(id: number): boolean {
    return id !== 0 && id === this.#seq;
  }

  get current(): number {
    return this.#seq;
  }
}
