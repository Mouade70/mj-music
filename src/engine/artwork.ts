// Official artwork enrichment via the iTunes Search API (CORS: *).
//
// Artwork ONLY: this module never reads `previewUrl` and never touches
// streams — full songs come from the Saavn/Audius engines. A cover is only
// replaced when an iTunes result matches title + artist confidently, so a
// same-named song by someone else can never steal the artwork.

import type { Track } from '../types';
import { LruCache } from './cache';

interface ItunesSong {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  trackTimeMillis?: number;
  // previewUrl deliberately not declared: previews are never used here.
}

/**
 * key -> 600x600 artwork URL, or null for a confident "no match" (negative
 * cache). MM007: bounded (300 entries, 6 h TTL) instead of growing forever.
 */
const cache = new LruCache<string, string | null>({
  maxEntries: 300,
  ttlMs: 6 * 60 * 60_000,
});
/** In-flight lookups, so duplicate tracks share one request. */
const inflight = new Map<string, Promise<string | null>>();
// Bumped on clear so a pre-clear lookup cannot repopulate the cache or
// evict a newer in-flight entry when it lands.
let generation = 0;

export function clearArtworkCache(): void {
  generation++;
  cache.clear();
  inflight.clear();
}

function norm(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Title without "(feat. …)", "[Remix]" or " - Single" suffixes. */
function coreTitle(title: string): string {
  return norm(
    (title || '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\s+-\s+.*$/, ' '),
  );
}

/** First-billed artist: "A, B feat. C" -> "a". */
function primaryArtist(artist: string): string {
  return norm((artist || '').split(/,|&|\bfeat\.?\b|\bft\.?\b|\bwith\b/i)[0]);
}

function cacheKey(t: Track): string {
  return `${coreTitle(t.title)}|${primaryArtist(t.artist)}`;
}

/**
 * Confidence that an iTunes row is the same recording as `t`.
 * Title and artist must both match; album/duration only break ties.
 * Returns -1 when the row is not a confident match.
 */
function matchConfidence(t: Track, r: ItunesSong): number {
  if (!r.trackName || !r.artistName || !r.artworkUrl100) return -1;
  const wantTitle = coreTitle(t.title);
  const gotTitle = coreTitle(r.trackName);
  const wantArtist = primaryArtist(t.artist);
  const gotArtist = primaryArtist(r.artistName);
  if (!wantTitle || !wantArtist) return -1;

  let score = 0;
  if (gotTitle === wantTitle) score += 50;
  else if (gotTitle.startsWith(wantTitle) || wantTitle.startsWith(gotTitle)) score += 34;
  else return -1; // different song

  if (gotArtist === wantArtist) score += 50;
  else if (gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist)) score += 32;
  else return -1; // same title, different artist — never steal artwork

  if (t.album && r.collectionName && norm(t.album) === norm(r.collectionName)) score += 12;
  if (t.duration > 0 && r.trackTimeMillis) {
    const diff = Math.abs(t.duration - r.trackTimeMillis / 1000);
    if (diff <= 3) score += 10;
    else if (diff > 12) score -= 25; // probably a different version
  }
  return score >= 80 ? score : -1;
}

/** artworkUrl100 is …/100x100bb.jpg; the same asset exists at 600x600. */
function upscale(url: string): string {
  return url.replace(/\/\d+x\d+bb\.(jpg|png)/i, '/600x600bb.$1');
}

async function lookup(t: Track): Promise<string | null> {
  const key = cacheKey(t);
  if (cache.has(key)) return cache.get(key) ?? null;
  const pending = inflight.get(key);
  if (pending) return pending;

  const gen = generation;
  let job!: Promise<string | null>;
  job = (async (): Promise<string | null> => {
    try {
      const term = `${t.title.replace(/\([^)]*\)|\[[^\]]*\]/g, '').trim()} ${t.artist.split(',')[0].trim()}`;
      const url =
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}` +
        `&media=music&entity=song&limit=8`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const json = (await res.json()) as { results?: ItunesSong[] };
      let best: { score: number; art: string } | null = null;
      for (const r of json.results || []) {
        const score = matchConfidence(t, r);
        if (score >= 0 && r.artworkUrl100 && (!best || score > best.score)) {
          best = { score, art: upscale(r.artworkUrl100) };
        }
      }
      const art = best?.art ?? null;
      if (gen === generation) cache.set(key, art); // cache misses too
      return art;
    } catch {
      return null; // offline / blocked: keep the existing cover, don't cache
    } finally {
      if (inflight.get(key) === job) inflight.delete(key);
    }
  })();

  inflight.set(key, job);
  return job;
}

/**
 * Replace covers with official 600x600 iTunes artwork where title + artist
 * match confidently. Tracks without a confident match keep their cover.
 * Never throws; input array/objects are not mutated. Subtypes (e.g.
 * RankedTrack) are preserved.
 */
export async function enrichArtwork<T extends Track>(tracks: T[]): Promise<T[]> {
  const out = [...tracks];
  let next = 0;
  const worker = async () => {
    while (next < out.length) {
      const i = next++;
      const t = out[i];
      if (!t.title || !t.artist || /600x600/.test(t.cover)) continue;
      const art = await lookup(t);
      if (art && art !== t.cover) out[i] = { ...t, cover: art };
    }
  };
  // Small pool: iTunes rate-limits bursts (~20 req/min per IP).
  await Promise.all(Array.from({ length: Math.min(4, out.length) }, worker));
  return out;
}
