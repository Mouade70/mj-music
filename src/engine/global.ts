// Global catalogue charts: real external charts, not Saavn's home feed.
//
// Saavn search defaults skew heavily Hindi/Bollywood, so the home and
// browse charts are seeded from real world charts instead:
//   - iTunes RSS Top Songs (CORS: *, verified 2026-12-27) for US/FR/GB/…
//     (DZ/MA feeds exist but return no entries — handled as empty.)
//   - Deezer global chart. api.deezer.com sends no Access-Control-Allow-
//     Origin, so in the browser it is read via its JSONP mode; outside a
//     browser (tests) plain fetch is used.
// Chart rows are only { title, artist, artwork } — each is then matched to
// a full-length Saavn stream via searchSongs. Unmatched rows are dropped,
// never shown as unplayable previews. Bollywood stays a genre shelf only.

import type { Track } from '../types';
import { searchSongs, matchScore, dedupe } from './saavn';
import { enrichArtwork } from './artwork';
import { keepOriginals } from './originals';
import { filterToRegistry } from './registry';
import { LruCache } from './cache';

export interface ChartEntry {
  title: string;
  artist: string;
  artwork: string;
  album?: string;
  source: 'itunes' | 'deezer';
  country?: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

// MM007: bounded (50 chart variants, 30 min TTL).
const cache = new LruCache<string, ChartEntry[]>({
  maxEntries: 50,
  ttlMs: 30 * 60_000,
});

async function fetchJson(url: string, ms = 4000): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const upscale = (url: string) => url.replace(/\/\d+x\d+bb\.(jpg|png)/i, '/1000x1000bb.$1');

/** iTunes RSS Top Songs for a storefront, e.g. 'us', 'fr', 'gb', 'eg', 'in'. */
export async function fetchItunesTopSongs(country = 'us', limit = 25): Promise<ChartEntry[]> {
  const cc = country.toLowerCase();
  const key = `itunes:${cc}:${limit}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const json = await fetchJson(`https://itunes.apple.com/${cc}/rss/topsongs/limit=${limit}/json`);
  const raw = json?.feed?.entry;
  const entries = (Array.isArray(raw) ? raw : raw ? [raw] : [])
    .map((e: any): ChartEntry | null => {
      const title = e?.['im:name']?.label;
      const artist = e?.['im:artist']?.label;
      if (!title || !artist) return null;
      const images = e?.['im:image'] || [];
      return {
        title, artist,
        artwork: upscale(images[images.length - 1]?.label || ''),
        album: e?.['im:collection']?.['im:name']?.label || undefined,
        source: 'itunes', country: cc,
      };
    })
    .filter((e: ChartEntry | null): e is ChartEntry => !!e);
  cache.set(key, entries);
  return entries;
}

/** Deezer JSONP read (browser) — the API supports ?output=jsonp&callback=. */
function deezerJsonp(url: string, ms = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const cb = `__mjDeezer${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const script = document.createElement('script');
    const timer = setTimeout(() => { cleanup(); reject(new Error('Deezer chart timed out')); }, ms);
    const cleanup = () => {
      clearTimeout(timer);
      delete (window as any)[cb];
      script.remove();
    };
    (window as any)[cb] = (data: any) => { cleanup(); resolve(data); };
    script.onerror = () => { cleanup(); reject(new Error('Deezer chart unreachable')); };
    script.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
    document.head.appendChild(script);
  });
}

/** Deezer worldwide chart (chart/0 = global). */
export async function fetchDeezerChart(limit = 25): Promise<ChartEntry[]> {
  const key = `deezer:${limit}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const url = `https://api.deezer.com/chart/0/tracks?limit=${limit}`;
  const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
  if (json?.error) throw new Error('Deezer chart error');
  const entries = (json?.data || [])
    .map((t: any): ChartEntry | null => (t?.title && t?.artist?.name ? {
      title: t.title,
      artist: t.artist.name,
      artwork: t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || '',
      album: t.album?.title || undefined,
      source: 'deezer' as const,
    } : null))
    .filter((e: ChartEntry | null): e is ChartEntry => !!e);
  cache.set(key, entries);
  return entries;
}

const normKey = (e: ChartEntry) =>
  `${e.title.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9 ]/g, ' ').trim()}|` +
  e.artist.toLowerCase().split(/,|&|feat\.?/)[0].trim();

/**
 * The global chart: US iTunes first (the de-facto world chart), blended
 * with FR iTunes and the Deezer world chart so it is not US-only.
 * DZ is attempted too — its feed currently returns no entries, so it
 * contributes nothing until Apple populates it. Throws only if every
 * source fails/empty, so callers can fall back.
 */
export async function fetchGlobalChart(limit = 25): Promise<ChartEntry[]> {
  const settled = await Promise.allSettled([
    fetchItunesTopSongs('us', limit),
    fetchItunesTopSongs('fr', Math.ceil(limit / 2)),
    fetchDeezerChart(limit),
    fetchItunesTopSongs('dz', Math.ceil(limit / 2)),
  ]);
  const [us, fr, deezer, dz] = settled.map((s) => (s.status === 'fulfilled' ? s.value : []));
  // Interleave 3 US : 1 FR : 1 Deezer (DZ first if it ever has entries),
  // deduped, keeping chart order within each source.
  const queues = [dz, us, fr, deezer].map((q) => [...q]);
  const pattern = [1, 1, 1, 2, 3, 0];
  const seen = new Set<string>();
  const out: ChartEntry[] = [];
  let guard = 0;
  while (out.length < limit && queues.some((q) => q.length) && guard++ < limit * 8) {
    for (const qi of pattern) {
      const next = queues[qi].shift();
      if (!next) continue;
      const k = normKey(next);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(next);
      if (out.length >= limit) break;
    }
  }
  if (!out.length) throw new Error('Global chart sources unreachable');
  return out;
}

/** Match chart rows to full Saavn streams; weak/no matches are dropped. */
export async function matchChartEntries(entries: ChartEntry[], limit = entries.length): Promise<Track[]> {
  const matched: (Track | null)[] = new Array(entries.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < entries.length) {
      const i = next++;
      const e = entries[i];
      try {
        const hits = await searchSongs(`${e.title} ${e.artist}`, 8);
        let best: Track | null = null;
        let bestScore = -Infinity;
        for (const h of hits) {
          const s = matchScore(h, e.title, e.artist);
          if (s > bestScore) { bestScore = s; best = h; }
        }
        // Require real title+artist overlap (matchScore: 3/title word,
        // 4/artist word, covers penalised) — a wrong song is worse than
        // a shorter chart. Same-title/different-artist rows must not pass
        // on title words alone, so the primary artist must overlap too.
        const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
          .filter((w) => w.length > 2 && !['the', 'and', 'for'].includes(w));
        const wantArtist = fold(e.artist.split(/,|&|\bfeat\.?\b/i)[0]);
        const gotArtist = new Set(fold(best?.artist || ''));
        const artistOk = !wantArtist.length || wantArtist.some((w) => gotArtist.has(w));
        if (best && bestScore >= 7 && artistOk) {
          matched[i] = { ...best, cover: e.artwork || best.cover, verified: true, verifiedBy: ['chart'], official: true };
        }
      } catch { /* one row failing must not sink the chart */ }
    }
  };
  // Startup deadline: return partial matches instead of holding the
  // whole home screen hostage to the slowest Saavn search.
  await Promise.race([
    Promise.all(Array.from({ length: Math.min(6, entries.length) }, worker)),
    new Promise((r) => setTimeout(r, 5000)),
  ]);
  return dedupe(matched.filter((t): t is Track => !!t)).slice(0, limit);
}

// Last-resort global staples (no Bollywood) if chart sources are down but
// Saavn still answers.
const CURATED_GLOBAL = [
  'Blinding Lights The Weeknd', 'Shape of You Ed Sheeran', 'Believer Imagine Dragons',
  'Levitating Dua Lipa', 'As It Was Harry Styles', 'Stay The Kid Laroi Justin Bieber',
  'Perfect Ed Sheeran', 'Someone Like You Adele',
];

async function curatedGlobal(limit: number): Promise<Track[]> {
  const lists = await Promise.all(CURATED_GLOBAL.map((q) => searchSongs(q, 4).catch(() => [] as Track[])));
  const out = (await filterToRegistry(keepOriginals(dedupe(lists.map((l) => l[0]).filter((t): t is Track => !!t))))).slice(0, limit);
  if (!out.length) throw new Error('empty');
  return out;
}

/** Home/browse default chart: real global chart, matched to full streams. */
export async function globalChartTracks(limit = 20): Promise<Track[]> {
  try {
    const entries = await fetchGlobalChart(Math.max(limit, 20));
    const tracks = await matchChartEntries(entries, limit);
    if (tracks.length >= Math.min(6, limit)) return enrichArtwork(tracks);
    const extra = await curatedGlobal(limit).catch(() => [] as Track[]);
    const merged = dedupe([...tracks, ...extra]).slice(0, limit);
    if (merged.length) return enrichArtwork(merged);
    throw new Error('empty');
  } catch {
    return enrichArtwork(await curatedGlobal(limit));
  }
}

const COUNTRY_CODES: Record<string, string> = {
  Algeria: 'dz', France: 'fr', USA: 'us', UK: 'gb', India: 'in', Egypt: 'eg', Morocco: 'ma',
  Tunisia: 'tn', 'Saudi Arabia': 'sa', UAE: 'ae', Qatar: 'qa', Kuwait: 'kw', Jordan: 'jo',
  Lebanon: 'lb', Iraq: 'iq', Palestine: 'ps', Libya: 'ly', Belgium: 'be', Switzerland: 'ch',
  Spain: 'es', Italy: 'it', Germany: 'de', Canada: 'ca', Türkiye: 'tr', 'South Korea': 'kr',
  Japan: 'jp', Brazil: 'br', Mexico: 'mx', Nigeria: 'ng', 'South Africa': 'za', Australia: 'au',
};
// Storefronts whose iTunes chart is empty (DZ/MA/TN verified): seed from
// local-catalogue searches instead of silently showing France.
const LOCAL_QUERIES: Record<string, string[]> = {
  dz: ['Cheb Khaled', 'Soolking', 'Cheb Mami', 'Lounis Ait Menguellet', 'Didine Canon 16', 'Mister You', 'Cheb Hasni', 'Cheb Bilal', 'Kader Japonais'],
  ma: ['Saad Lamjarred', 'Douzi', 'Hatim Ammor', 'Zouhair Bahaoui', 'Moroccan hits'],
  tn: ['Balti', 'Saber Rebai', 'Latifa', 'Tunisian hits'],
  ly: ['Libyan hits', 'Arabic hits'],
  ps: ['Mohammed Assaf', 'Palestinian hits'],
  eg: ['Amr Diab', 'Tamer Hosny', 'Mohamed Ramadan', 'Sherine', 'Wegz'],
  sa: ['Mohammed Abdu', 'Rashed Al-Majed', 'Abdul Majeed Abdullah'],
  lb: ['Fairuz', 'Elissa', 'Nancy Ajram', 'Wael Kfoury'],
  iq: ['Kadim Al Sahir', 'Iraqi hits'],
  jo: ['Jordanian hits', 'Arabic hits'],
  kw: ['Nawal Al Kuwaitia', 'Kuwaiti hits'],
  qa: ['Qatari hits', 'Arabic hits'],
  ae: ['Hussain Al Jassmi', 'Emirati hits'],
};

/**
 * Arabic catalogue chart: real storefront charts that actually publish
 * Arabic repertoire (EG/SA/AE iTunes — DZ/MA/TN feeds are empty, verified
 * live 2026-12-29), matched to full streams like the global chart.
 * This is the Arabic improvement source: official Arabic chart rows first,
 * Maghreb local seeds blended in by the caller for DZ/MA/TN.
 */
export async function arabicChartTracks(limit = 20): Promise<Track[]> {
  const settled = await Promise.allSettled([
    fetchItunesTopSongs('eg', Math.max(limit, 20)),
    fetchItunesTopSongs('sa', Math.ceil(limit / 2)),
  ]);
  // AE chart is mostly global pop; EG/SA carry the Arabic repertoire.
  const [eg, sa] = settled.map((x) => (x.status === 'fulfilled' ? x.value : []));
  const queues = [eg, sa].map((q) => [...q]);
  const seen = new Set<string>();
  const entries: ChartEntry[] = [];
  while (entries.length < limit && queues.some((q) => q.length)) {
    for (const q of queues) {
      const next = q.shift();
      if (!next) continue;
      const k = normKey(next);
      if (seen.has(k)) continue;
      seen.add(k);
      entries.push(next);
      if (entries.length >= limit) break;
    }
  }
  if (!entries.length) return [];
  const tracks = await matchChartEntries(entries, limit);
  return enrichArtwork(keepOriginals(tracks));
}
async function localCountryTracks(cc: string, limit: number): Promise<Track[]> {
  const queries = LOCAL_QUERIES[cc]; if (!queries) return [];
  const lists = await Promise.all(queries.map(async (q) => {
    const hits = await searchSongs(q, 8).catch(() => [] as Track[]);
    // Artist-name seeds must return that artist — Saavn text search
    // otherwise surfaces same-word junk ("Khaled — Nikko Akala").
    if (/hits|rai|ambient/i.test(q)) return hits;
    const want = q.toLowerCase();
    return hits.filter((t) => {
      const got = t.artist.toLowerCase().split(/,|&|feat\.?/)[0].trim();
      return got === want || got.includes(want) || want.includes(got);
    });
  }));
  const seen = new Set<string>(); const out: Track[] = [];
  // Round-robin so one artist does not fill the whole chart.
  for (let i = 0; out.length < limit && lists.some((l) => l[i]); i++)
    for (const l of lists) { const tr = l[i]; if (tr && !seen.has(tr.id)) { seen.add(tr.id); out.push(tr); if (out.length >= limit) break; } }
  return filterToRegistry(keepOriginals(out));
}

/**
 * Browse chart for a country chip. Storefronts with no published chart
 * (DZ/MA today) fall back to the FR chart rather than a Saavn text search,
 * which is what flooded the old chart with unrelated Indian tracks.
 * India is only ever shown when the user explicitly picks it.
 */
export async function countryChartTracks(country: string, limit = 20): Promise<Track[]> {
  if (!country || country === 'Global' || country === 'global') return globalChartTracks(limit);
  const cc = COUNTRY_CODES[country] || (/^[a-z]{2}$/.test(country) ? country : undefined);
  if (!cc) return globalChartTracks(limit);
  const entries = await fetchItunesTopSongs(cc, Math.max(limit, 20)).catch(() => [] as ChartEntry[]);
  if (entries.length >= 5) {
    const tracks = await matchChartEntries(entries, limit);
    if (tracks.length >= 4) return enrichArtwork(tracks);
  }
  const local = await localCountryTracks(cc, limit);
  // Arabic repertoire: official EG/SA/AE chart rows fill the catalogue
  // Saavn alone misses (Amr Diab/Fairuz class), local Maghreb seeds first.
  const arabic = LOCAL_QUERIES[cc]
    ? await arabicChartTracks(limit).catch(() => [] as Track[])
    : [];
  const blended = dedupe([...local, ...arabic]).slice(0, limit);
  if (blended.length >= 4) return enrichArtwork(blended);
  // Last resort: blend local seeds with the global chart, local first.
  const global = await globalChartTracks(limit).catch(() => [] as Track[]);
  const merged = dedupe([...blended, ...global]).slice(0, limit);
  return merged.length ? enrichArtwork(merged) : global;
}
