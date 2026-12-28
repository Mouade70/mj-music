// Taste profile + "Made for You" shelves.
//
// Signals come from the local library only (Dexie history / favorites /
// events — nothing leaves the device except the resulting Saavn searches).
// Shelves: Daily Mix, Because you listened to X, More like your favorites.
// With no listening history at all it falls back to chart seeds.

import { db, type Fav, type HistoryRow, type TasteEvent } from '../db';
import type { Track } from '../types';
import { searchSongs, suggestions } from './saavn';
import { rankTracks } from './rank';
import { globalChartTracks } from './global';
import { buildTasteVector, rankByTaste } from './taste';
import { relatedArtists, lastfmSimilarTracks } from './related';

export type { TasteEvent };

export interface TasteProfile {
  /** Artists by descending weight (primary artist counts most). */
  artists: { name: string; weight: number }[];
  /** Languages by descending weight, e.g. "hindi", "english", "arabic". */
  languages: { name: string; weight: number }[];
  artistWeights: Record<string, number>;
  languageWeights: Record<string, number>;
  /** Recent search queries, newest first. */
  searches: string[];
  /** Track ids already in history/favorites (for novelty filtering). */
  knownIds: string[];
  /** Total positive signal; 0 means cold start. */
  strength: number;
}

export interface MadeForYouSection {
  title: string;
  /** Localisable explanation key: daily/discover/because/favorites/artist/chart */
  reason?: string;
  /** Seed track title for "Because you listened to …" shelves. */
  seed?: string;
  tracks: Track[];
}

const EVENT_WEIGHT: Record<TasteEvent['kind'], number> = {
  play: 2,
  complete: 3,
  like: 4,
  skip: -2.5,
  search: 0,
};

/** Recency decay: a signal halves every 30 days, floor 25% so old favorites still count. */
function decay(at: number, now: number): number {
  const ageDays = Math.max(0, (now - at) / 86_400_000);
  return Math.max(0.25, Math.pow(0.5, ageDays / 30));
}

function splitArtists(artist: string): string[] {
  return (artist || '')
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bwith\b/i)
    .map((a) => a.trim())
    .filter(Boolean);
}

/**
 * Build a weighted taste profile from listening events, play history and
 * favorites. Accepts Dexie rows (HistoryRow/Fav) or bare Tracks.
 */
export function buildTaste(
  events: TasteEvent[],
  history: (HistoryRow | Track)[],
  favorites: (Fav | Track)[],
): TasteProfile {
  const now = Date.now();
  const artistWeights: Record<string, number> = {};
  const languageWeights: Record<string, number> = {};
  const known = new Set<string>();
  const searches: string[] = [];
  let strength = 0;

  const add = (track: Track | undefined, weight: number, at: number) => {
    if (!track) return;
    const w = weight * decay(at, now);
    splitArtists(track.artist).forEach((name, i) => {
      // First-billed artist gets full weight, collaborators 40%.
      artistWeights[name] = (artistWeights[name] || 0) + (i === 0 ? w : w * 0.4);
    });
    if (track.language) {
      const lang = track.language.toLowerCase();
      languageWeights[lang] = (languageWeights[lang] || 0) + w;
    }
    if (w > 0) strength += w;
  };
  const rowTrack = (r: HistoryRow | Fav | Track): { track: Track; at: number } =>
    'track' in r ? { track: r.track, at: r.at } : { track: r, at: now };

  for (const r of history) {
    const { track, at } = rowTrack(r);
    known.add(track.id);
    add(track, 2, at);
  }
  for (const r of favorites) {
    const { track, at } = rowTrack(r);
    known.add(track.id);
    add(track, 6, at); // a favorite is the strongest explicit signal
  }
  for (const e of [...events].sort((a, b) => b.at - a.at)) {
    if (e.kind === 'search') {
      if (e.query && searches.length < 10 && !searches.includes(e.query)) searches.push(e.query);
      continue;
    }
    if (e.track) known.add(e.track.id);
    add(e.track, EVENT_WEIGHT[e.kind] ?? 0, e.at);
  }

  const sorted = (rec: Record<string, number>) =>
    Object.entries(rec)
      .filter(([, w]) => w > 0)
      .map(([name, weight]) => ({ name, weight }))
      .sort((a, b) => b.weight - a.weight);

  return {
    artists: sorted(artistWeights),
    languages: sorted(languageWeights),
    artistWeights,
    languageWeights,
    searches,
    knownIds: [...known],
    strength,
  };
}

/* ---------------- shelf building helpers ---------------- */

const SHELF_SIZE = 20;

function dedupeTracks(tracks: Track[], exclude: Set<string>): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of tracks) {
    if (seen.has(t.id) || exclude.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

/** Round-robin merge so one seed/artist can't fill the whole shelf. */
function interleave(lists: Track[][]): Track[] {
  const out: Track[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) {
    for (const l of lists) if (l[i]) out.push(l[i]);
  }
  return out;
}

/** Deterministic shuffle: Daily Mix is stable within a day, fresh tomorrow. */
function dayShuffle<T>(items: T[], salt: string): T[] {
  const day = new Date().toISOString().slice(0, 10);
  let h = 2166136261;
  for (const c of day + salt) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const rand = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  };
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

async function safe<T>(job: Promise<T>, fallback: T): Promise<T> {
  try {
    return await job;
  } catch {
    return fallback;
  }
}

/** Official-first search for an artist, variants pushed out of the shelf. */
async function artistTracks(artist: string, limit = 12): Promise<Track[]> {
  const hits = await safe(searchSongs(artist, limit + 8), [] as Track[]);
  const ranked = rankTracks(hits, artist);
  const official = ranked.filter((t) => t.official);
  return (official.length >= 4 ? official : ranked).slice(0, limit);
}

async function seedSuggestions(seeds: Track[], limit = 20): Promise<Track[]> {
  const lists = await Promise.all(
    seeds.filter((s) => s.source === 'saavn').map((s) => safe(suggestions(s, limit), [] as Track[])),
  );
  return interleave(lists);
}

/** Cold-start shelves (no history yet): slices of the real global chart.
 *  Generic Saavn text searches ('top hits') skew heavily Hindi/Bollywood,
 *  so they are only a fallback if the chart sources are unreachable. */
const CHART_SEEDS: { title: string; query: string }[] = [
  { title: 'Trending now', query: 'top hits' },
  { title: 'Popular right now', query: 'trending songs' },
  { title: 'Chart toppers', query: 'popular hits' },
];

/** Weighted listening signals for the taste vector (same weights as buildTaste). */
function weightedSignals(events: TasteEvent[], history: HistoryRow[], favorites: Fav[]) {
  const now = Date.now();
  const out: { track: Track; weight: number }[] = [];
  for (const r of history) out.push({ track: r.track, weight: 2 * decay(r.at, now) });
  for (const r of favorites) out.push({ track: r.track, weight: 6 * decay(r.at, now) });
  for (const e of events) if (e.track) out.push({ track: e.track, weight: (EVENT_WEIGHT[e.kind] ?? 0) * decay(e.at, now) });
  return out;
}

/** Candidate pool from collaborative graphs: related artists' top tracks. */
async function relatedCandidates(topArtists: string[]): Promise<Track[]> {
  const names = (await Promise.all(topArtists.slice(0, 2).map((a) => relatedArtists(a, 5)))).flat();
  const uniq = [...new Set(names)].slice(0, 6);
  const lists = await Promise.all(uniq.map((a) => artistTracks(a, 6)));
  return interleave(lists);
}

/**
 * Build the Made for You shelves from local history/favorites/events.
 * Returns only non-empty shelves; [] when every source is unreachable.
 */
export async function madeForYou(): Promise<MadeForYouSection[]> {
  const [history, favorites, events] = await Promise.all([
    safe(db.history.orderBy('at').reverse().limit(100).toArray(), [] as HistoryRow[]),
    safe(db.favorites.orderBy('at').reverse().toArray(), [] as Fav[]),
    safe(db.events.orderBy('at').reverse().limit(300).toArray(), [] as TasteEvent[]),
  ]);
  const taste = buildTaste(events, history, favorites);
  const known = new Set(taste.knownIds);
  const sections: MadeForYouSection[] = [];

  if (taste.strength === 0) {
    // Cold start: chart shelves until the user builds a history.
    const chart = await safe(globalChartTracks(36), [] as Track[]);
    const per = Math.ceil(chart.length / CHART_SEEDS.length);
    const lists = chart.length
      ? CHART_SEEDS.map((_, i) => chart.slice(i * per, (i + 1) * per))
      : await Promise.all(CHART_SEEDS.map((c) => safe(searchSongs(c.query, 20), [] as Track[])));
    const used = new Set<string>();
    CHART_SEEDS.forEach((c, i) => {
      const tracks = dedupeTracks(lists[i], used).slice(0, SHELF_SIZE);
      tracks.forEach((t) => used.add(t.id));
      if (tracks.length) sections.push({ title: c.title, tracks });
    });
    return sections;
  }

  const vector = buildTasteVector(weightedSignals(events, history, favorites));
  const recentTracks = history.map((r) => r.track);
  const favoriteTracks = favorites.map((r) => r.track);
  const topArtists = taste.artists.slice(0, 3).map((a) => a.name);
  const topLanguage = taste.languages[0]?.name;

  // --- Daily Mix: top artists + suggestion seeds + a few known favorites,
  //     shuffled deterministically per day. Mostly new, some familiar. ---
  const dailySeeds = [...favoriteTracks.slice(0, 2), ...recentTracks.slice(0, 2)];
  const [dailyFromArtists, dailyFromSeeds, dailyFromRelated] = await Promise.all([
    Promise.all(topArtists.map((a) => artistTracks(a, 10))).then(interleave),
    seedSuggestions(dailySeeds, 15),
    relatedCandidates(topArtists),
  ]);
  const dailyPool = dedupeTracks(interleave([dailyFromArtists, dailyFromSeeds, dailyFromRelated]), known);
  const dailyNew = rankByTaste(dailyPool, vector, SHELF_SIZE, { known }).map((x) => x.track);
  const dailyKnown = dayShuffle(favoriteTracks, 'known').slice(0, 4);
  const daily = dayShuffle(
    dedupeTracks([...dailyNew.slice(0, SHELF_SIZE - dailyKnown.length), ...dailyKnown], new Set()),
    topArtists.join('|') + (topLanguage || ''),
  ).slice(0, SHELF_SIZE);
  if (daily.length) sections.push({ title: 'Daily Mix', reason: 'daily', tracks: daily });

  // --- Discover Weekly: novelty-first, related-graph heavy, weekly-stable. ---
  const discoverPool = dedupeTracks([...dailyFromRelated, ...dailyFromSeeds], known);
  const discover = dayShuffle(
    rankByTaste(discoverPool, vector, SHELF_SIZE, { known, noveltyBonus: 0.16, lambda: 0.6 }).map((x) => x.track),
    'discover-' + new Date().toISOString().slice(0, 4) + '-w' + Math.floor(Date.now() / 604_800_000),
  ).slice(0, SHELF_SIZE);
  if (discover.length >= 6) sections.push({ title: 'Discover Weekly', reason: 'discover', tracks: discover });

  // --- Because you listened to X: newest Saavn track in history. ---
  const becauseSeed =
    recentTracks.find((t) => t.source === 'saavn') || favoriteTracks.find((t) => t.source === 'saavn');
  if (becauseSeed) {
    const [sugg, lfSeeds] = await Promise.all([
      seedSuggestions([becauseSeed], 24),
      lastfmSimilarTracks(becauseSeed.artist.split(',')[0], becauseSeed.title, 8),
    ]);
    const lfTracks = lfSeeds.length
      ? interleave(await Promise.all(lfSeeds.slice(0, 4).map((q) => safe(searchSongs(q, 3), [] as Track[]))))
      : [];
    const tracks = rankByTaste(dedupeTracks([...lfTracks, ...sugg], known), vector, SHELF_SIZE, { known })
      .map((x) => x.track);
    if (tracks.length) {
      sections.push({
        title: `Because you listened to ${becauseSeed.title}`,
        reason: 'because',
        seed: becauseSeed.title,
        tracks,
      });
    }
  }

  // --- More like your favorites (or top-artist deep cuts without favorites). ---
  if (favoriteTracks.length) {
    const [fromSeeds, fromArtists] = await Promise.all([
      seedSuggestions(favoriteTracks.slice(0, 3), 15),
      topArtists[0] ? artistTracks(topArtists[0], 10) : Promise.resolve([] as Track[]),
    ]);
    const tracks = dedupeTracks(interleave([fromSeeds, fromArtists]), known).slice(0, SHELF_SIZE);
    if (tracks.length) sections.push({ title: 'More like your favorites', reason: 'favorites', tracks });
  } else if (topArtists.length > 1) {
    const tracks = dedupeTracks(await artistTracks(topArtists[1], 16), known).slice(0, SHELF_SIZE);
    if (tracks.length) sections.push({ title: `More from ${topArtists[1]}`, reason: 'artist', tracks });
  }

  // Thin history can leave one shelf; top up with a chart shelf.
  if (sections.length < 2) {
    const query = topLanguage ? `top ${topLanguage} songs` : CHART_SEEDS[0].query;
    const tracks = dedupeTracks(await safe(searchSongs(query, 20), [] as Track[]), known).slice(0, SHELF_SIZE);
    if (tracks.length) sections.push({ title: 'Trending now', tracks });
  }

  return sections;
}
