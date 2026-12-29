// ListenBrainz (MetaBrainz) — open listening-graph recommendations.
//
// Why: MJ's own collaborative filtering only sees one device. ListenBrainz
// aggregates real listens from many users and publishes the graph openly:
//   - Labs similar-artists / similar-recordings (session-based CF, no key,
//     CORS * — verified live 2026-12-29: Adele -> Ed Sheeran, Taylor Swift…)
//   - popularity/top-recordings-for-artist (most-listened recordings, no key)
//   - stats/sitewide/recordings (weekly open chart, no key)
// Artist name -> MBID resolution: MusicBrainz search first (rate-limited,
// sometimes 503), Wikidata (P434 MusicBrainz ID, exact label + musician
// description) as fallback. Results cached 30 days in localStorage.
// Everything fails soft to []/null — recommendations never break on it.
// No code copied from any client; endpoints used as documented public APIs.
// Data: ListenBrainz/MusicBrainz/Wikidata open data (CC0/CC BY-SA — see
// docs/CREDITS.md). Only artist/track names are sent, never user identity.

const LABS = 'https://labs.api.listenbrainz.org';
const API = 'https://api.listenbrainz.org/1';
const ARTIST_ALGO =
  'session_based_days_1800_session_300_contribution_3_threshold_10_limit_100_filter_True_skip_30';
const RECORDING_ALGO =
  'session_based_days_7500_session_300_contribution_5_threshold_15_limit_50_skip_30_top_n_listeners_1000';

export interface LbSimilarArtist { name: string; mbid: string; score: number }
export interface LbRecording { title: string; artist: string; recordingMbid?: string; listens?: number }

const mem = new Map<string, { at: number; value: unknown }>();
const TTL = 6 * 3600_000;
function cached<T>(key: string): T | null {
  const hit = mem.get(key);
  return hit && Date.now() - hit.at < TTL ? (hit.value as T) : null;
}
function store<T>(key: string, value: T): T {
  if (mem.size > 200) mem.clear();
  mem.set(key, { at: Date.now(), value });
  return value;
}

async function fetchJson(url: string, ms = 9000): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */

const normName = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const MBID_LS = 'mj-mbid-v1';
function mbidCache(): Record<string, { mbid: string | null; at: number }> {
  try { return JSON.parse(localStorage.getItem(MBID_LS) || '{}'); } catch { return {}; }
}
function saveMbid(name: string, mbid: string | null) {
  try {
    const all = mbidCache();
    all[normName(name)] = { mbid, at: Date.now() };
    const entries = Object.entries(all).slice(-300);
    localStorage.setItem(MBID_LS, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* storage full/blocked: in-memory still works */ }
}

const MUSIC_DESC = /singer|rapper|musician|band|duo|group|songwriter|producer|dj\b|vocalist|composer|artist/i;

/** Wikidata fallback: exact label, musician description, P434 = MBID. */
async function wikidataMbid(artist: string): Promise<string | null> {
  const search = await fetchJson(
    'https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&origin=*&language=en&type=item&limit=8&search=' +
      encodeURIComponent(artist));
  const candidates = (search.search || []).filter(
    (r: any) => normName(r.label || '') === normName(artist) && MUSIC_DESC.test(r.description || ''));
  for (const c of candidates.slice(0, 3)) {
    const claims = await fetchJson(
      `https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&origin=*&property=P434&entity=${c.id}`);
    const mbid = claims?.claims?.P434?.[0]?.mainsnak?.datavalue?.value;
    if (typeof mbid === 'string' && /^[0-9a-f-]{36}$/.test(mbid)) return mbid;
  }
  return null;
}

/** MusicBrainz search (exact artist, high score). Often busy -> caller falls back. */
async function musicbrainzMbid(artist: string): Promise<string | null> {
  const json = await fetchJson(
    'https://musicbrainz.org/ws/2/artist/?fmt=json&limit=5&query=' +
      encodeURIComponent(`artist:"${artist.replace(/"/g, '')}"`));
  const hit = (json.artists || []).find(
    (a: any) => normName(a.name || '') === normName(artist) && Number(a.score || 0) >= 90);
  return hit?.id || null;
}

/** Resolve an artist name to a MusicBrainz ID, or null. Cached 30 days. */
export async function resolveArtistMbid(artist: string): Promise<string | null> {
  const key = `mbid:${normName(artist)}`;
  const hit = cached<string | null>(key);
  if (hit !== null) return hit;
  try {
    const saved = mbidCache()[normName(artist)];
    if (saved && Date.now() - saved.at < 30 * 86_400_000) return store(key, saved.mbid);
  } catch { /* no localStorage (tests) */ }
  let mbid: string | null = null;
  try { mbid = await musicbrainzMbid(artist); } catch { /* busy/rate-limited */ }
  if (!mbid) { try { mbid = await wikidataMbid(artist); } catch { /* offline */ } }
  saveMbid(artist, mbid);
  return store(key, mbid);
}

/** Parse Labs similar-artists payload (exported for tests). */
export function parseSimilarArtists(json: any, limit = 8): LbSimilarArtist[] {
  if (!Array.isArray(json)) return [];
  return json
    .filter((r: any) => r?.name && r?.artist_mbid)
    .sort((a: any, b: any) => Number(b.score || 0) - Number(a.score || 0))
    .slice(0, limit)
    .map((r: any) => ({ name: String(r.name), mbid: String(r.artist_mbid), score: Number(r.score || 0) }));
}

/** Similar artists from the open ListenBrainz listening graph. */
export async function listenbrainzSimilarArtists(artist: string, limit = 8): Promise<string[]> {
  const key = `lb:sa:${normName(artist)}`;
  const hit = cached<string[]>(key);
  if (hit) return hit.slice(0, limit);
  try {
    const mbid = await resolveArtistMbid(artist);
    if (!mbid) return store(key, []);
    const json = await fetchJson(
      `${LABS}/similar-artists/json?artist_mbids=${mbid}&algorithm=${ARTIST_ALGO}`);
    const names = parseSimilarArtists(json, 20)
      .map((a) => a.name)
      .filter((n) => normName(n) !== normName(artist));
    return store(key, names).slice(0, limit);
  } catch {
    return [];
  }
}

/** Most-listened recordings for an artist (open popularity data). */
export async function listenbrainzTopRecordings(artist: string, limit = 15): Promise<LbRecording[]> {
  const key = `lb:top:${normName(artist)}`;
  const hit = cached<LbRecording[]>(key);
  if (hit) return hit.slice(0, limit);
  try {
    const mbid = await resolveArtistMbid(artist);
    if (!mbid) return store(key, []);
    const json = await fetchJson(`${API}/popularity/top-recordings-for-artist/${mbid}`);
    const rows: LbRecording[] = (Array.isArray(json) ? json : [])
      .filter((r: any) => r?.recording_name)
      .map((r: any) => ({
        title: String(r.recording_name),
        artist: String(r.artist_name || artist),
        recordingMbid: r.recording_mbid || undefined,
        listens: Number(r.total_listen_count || 0) || undefined,
      }));
    // Same recording appears per release; keep first (most-listened) copy.
    const seen = new Set<string>();
    const deduped = rows.filter((r) => {
      const k = normName(r.title);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return store(key, deduped).slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Similar recordings to a seed track: find the seed in the artist's
 * most-listened list to get its recording MBID, then Labs similar-recordings.
 * Returns "title artist" search seeds for the playable catalogue.
 */
export async function listenbrainzSimilarTracks(
  artist: string, title: string, limit = 10,
): Promise<string[]> {
  const key = `lb:st:${normName(artist)}|${normName(title)}`;
  const hit = cached<string[]>(key);
  if (hit) return hit.slice(0, limit);
  try {
    const top = await listenbrainzTopRecordings(artist, 50);
    const seed = top.find((r) => normName(r.title) === normName(title) && r.recordingMbid)
      || top.find((r) => r.recordingMbid);
    if (!seed?.recordingMbid) return store(key, []);
    const json = await fetchJson(
      `${LABS}/similar-recordings/json?recording_mbids=${seed.recordingMbid}&algorithm=${RECORDING_ALGO}`);
    const seeds = (Array.isArray(json) ? json : [])
      .filter((r: any) => r?.recording_name && r?.artist_credit_name)
      .sort((a: any, b: any) => Number(b.score || 0) - Number(a.score || 0))
      .map((r: any) => `${r.recording_name} ${r.artist_credit_name}`);
    return store(key, [...new Set<string>(seeds)]).slice(0, limit);
  } catch {
    return [];
  }
}

/** Open weekly sitewide chart seeds ("title artist"), real listeners. */
export async function listenbrainzWeeklySeeds(limit = 20): Promise<string[]> {
  const key = 'lb:weekly';
  const hit = cached<string[]>(key);
  if (hit) return hit.slice(0, limit);
  try {
    const json = await fetchJson(`${API}/stats/sitewide/recordings?range=week&count=50`);
    const seeds = (json?.payload?.recordings || [])
      .filter((r: any) => r?.track_name && r?.artist_name)
      .map((r: any) => `${r.track_name} ${r.artist_name}`);
    return store(key, [...new Set<string>(seeds)]).slice(0, limit);
  } catch {
    return [];
  }
}
