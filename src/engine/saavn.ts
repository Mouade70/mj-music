// JioSaavn engine via public jiosaavn-api instances (see docs/ENGINE_HUNT_REA.md).
// Full-length streams are inline in search results (downloadUrl). No previews, ever.
import type { Track, Album, Artist, ArtistPage, AlbumPage } from '../types';
import { decode } from '../types';

export const INSTANCES = [
  'https://saavn.vercel.app',
  'https://saavnx.vercel.app',
  'https://jiosaavnsearch-up.vercel.app',
];
let lastGood = 0;
const cache = new Map<string, { at: number; data: unknown }>();

async function api<T>(path: string): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.data as T;
  let lastErr: unknown;
  for (let i = 0; i < INSTANCES.length; i++) {
    const base = INSTANCES[(lastGood + i) % INSTANCES.length];
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(base + path, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json?.success || json.data == null) throw new Error('bad payload');
      lastGood = (lastGood + i) % INSTANCES.length;
      cache.set(path, { at: Date.now(), data: json.data });
      return json.data as T;
    } catch (e) { lastErr = e; }
  }
  throw lastErr instanceof Error ? lastErr : new Error('All music sources are unreachable');
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const img = (arr: any[] | undefined, pref = 2) =>
  arr?.[pref]?.url || arr?.[arr.length - 1]?.url || arr?.[0]?.url || '';

export function mapSong(r: any): Track | null {
  if (!r?.id || !r?.name) return null;
  const streams: Record<string, string> = {};
  for (const d of r.downloadUrl || []) if (d?.quality && d?.url) streams[d.quality] = d.url;
  if (!Object.keys(streams).length) return null; // unplayable rows never surface
  const primary = r.artists?.primary || [];
  return {
    id: `saavn:${r.id}`, source: 'saavn', sourceId: String(r.id),
    title: decode(r.name),
    artist: primary.map((a: any) => decode(a.name)).join(', ') || 'Unknown artist',
    artistId: primary[0]?.id ? String(primary[0].id) : undefined,
    album: r.album?.name ? decode(r.album.name) : undefined,
    albumId: r.album?.id ? String(r.album.id) : undefined,
    cover: img(r.image), duration: Number(r.duration) || 0,
    year: r.year ? String(r.year) : undefined, language: r.language,
    explicit: !!r.explicitContent, playCount: r.playCount || undefined, streams,
  };
}
export const mapAlbum = (r: any): Album => ({
  id: String(r.id), name: decode(r.name || r.title || ''),
  artist: (r.artists?.primary || []).map((a: any) => decode(a.name)).join(', '),
  artistId: r.artists?.primary?.[0]?.id ? String(r.artists.primary[0].id) : undefined,
  cover: img(r.image), year: r.year ? String(r.year) : undefined,
  songCount: r.songCount, language: r.language,
});
export const mapArtist = (r: any): Artist => ({
  id: String(r.id), name: decode(r.name || r.title || ''), cover: img(r.image), role: r.role,
});

/** Dedupe duplicate catalogue entries (same title+artist+~duration), keep first. */
export function dedupe(tracks: Track[]): Track[] {
  const seen = new Map<string, Track>();
  for (const t of tracks) {
    const key = `${t.title.toLowerCase().replace(/\(.*?\)/g, '').trim()}|${t.artist.toLowerCase().split(',')[0].trim()}|${Math.round(t.duration / 4)}`;
    if (!seen.has(key)) seen.set(key, t); // API order puts the original album first
  }
  return [...seen.values()];
}

const BAD = /\b(karaoke|cover version|tribute|nightcore|sped up|slowed|lofi|8d audio|ringtone|instrumental version)\b/i;
/** Score a candidate against a wanted title/artist; penalise covers etc. unless asked for. */
export function matchScore(t: Track, title: string, artist: string): number {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const tw = new Set(norm(title)), aw = new Set(norm(artist));
  let score = 0;
  for (const w of norm(t.title)) if (tw.has(w)) score += 3;
  for (const w of norm(t.artist)) if (aw.has(w)) score += 4;
  if (BAD.test(t.title) && !BAD.test(title)) score -= 12;
  if (t.playCount) score += Math.min(7, Math.max(0, Math.log10(t.playCount) - 3));
  return score;
}

export async function searchSongs(query: string, limit = 30): Promise<Track[]> {
  const data = await api<any>(`/api/search/songs?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  const tracks = (data.results || []).map(mapSong).filter(Boolean) as Track[];
  // Rank: exact-ish title/artist match first, covers pushed down, then popularity.
  return dedupe(tracks)
    .map((t, i) => ({ t, s: matchScore(t, query, query) + Math.max(0, 3 - i * 0.12) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.t);
}
export async function searchAlbums(query: string, limit = 20): Promise<Album[]> {
  const data = await api<any>(`/api/search/albums?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  const seen = new Set<string>();
  return (data.results || []).map(mapAlbum).filter((a: Album) => {
    const k = a.name.toLowerCase() + a.artist.toLowerCase();
    if (seen.has(k) || !a.cover) return false; seen.add(k); return true;
  });
}
export async function searchArtists(query: string, limit = 20): Promise<Artist[]> {
  const data = await api<any>(`/api/search/artists?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  return (data.results || []).map(mapArtist).filter((a: Artist) => a.name && !/publishing|default/i.test(a.name));
}
export async function getArtist(id: string): Promise<ArtistPage> {
  const d = await api<any>(`/api/artists/${encodeURIComponent(id)}`);
  return {
    artist: { ...mapArtist(d), followers: d.followerCount },
    topSongs: dedupe((d.topSongs || []).map(mapSong).filter(Boolean) as Track[]),
    topAlbums: (d.topAlbums || []).map(mapAlbum),
    singles: (d.singles || []).map(mapAlbum),
    similar: (d.similarArtists || []).map(mapArtist),
  };
}
export async function getAlbum(id: string): Promise<AlbumPage> {
  const d = await api<any>(`/api/albums?id=${encodeURIComponent(id)}`);
  return {
    album: { ...mapAlbum(d), description: d.description ? decode(d.description) : undefined },
    songs: (d.songs || []).map(mapSong).filter(Boolean) as Track[],
  };
}
export async function suggestions(track: Track, limit = 20): Promise<Track[]> {
  if (track.source !== 'saavn') return [];
  const d = await api<any>(`/api/songs/${encodeURIComponent(track.sourceId)}/suggestions?limit=${limit}`);
  const list = Array.isArray(d) ? d : d.results || [];
  return dedupe(list.map(mapSong).filter(Boolean) as Track[])
    .filter((t) => t.id !== track.id && !BAD.test(t.title));
}
export async function resolveSong(id: string): Promise<Track | null> {
  const d = await api<any>(`/api/songs/${encodeURIComponent(id)}`);
  const row = Array.isArray(d) ? d[0] : d;
  return row ? mapSong(row) : null;
}
export function streamFor(track: Track, quality: string): string | undefined {
  if (track.source === 'audius') return track.streamUrl;
  const s = track.streams || {};
  return s[quality] || s['160kbps'] || s['320kbps'] || s['96kbps'] || Object.values(s)[0];
}
