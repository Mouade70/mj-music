import { db, type Playlist } from '../db';
import { decode, type Track } from '../types';
import { stripYouTubeThumb } from './artwork';

/* Playlist identity + deduplication.
   Root cause of the "many identical playlists" report: pullLibrary
   looked playlists up with db.playlists.where('name') — but `name`
   is not an index in the Dexie schema, so the lookup always failed
   and every sync pull re-added the whole library. The copies were
   then pushed back to the account, multiplying each round trip.
   Fix: a stable `uid` that travels with the playlist across
   devices/sync/backup, matching by uid/sourceKey first, then by
   normalized name + track overlap for legacy copies, and a cleanup
   pass that merges existing duplicates (union of tracks, nothing
   lost) instead of deleting songs. */

export const normalizePlaylistName = (name: string) =>
  decode(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

const normText = (s: string) =>
  decode(s || '').toLowerCase().replace(/\(feat\.[^)]*\)/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const trackKey = (t: Track) =>
  t.id || (t.isrc ? `isrc:${t.isrc.toLowerCase()}` : `${normText(t.title)}|${normText(t.artist)}`);

export function dedupeTracks(tracks: Track[] = []): Track[] {
  const seen = new Set<string>(); const out: Track[] = [];
  for (const t of tracks) {
    if (!t || !t.title) continue;
    const k = trackKey(t);
    if (seen.has(k)) continue;
    seen.add(k); out.push(t);
  }
  return out;
}

export const newPlaylistUid = () =>
  (globalThis.crypto?.randomUUID?.() ||
    `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/** Are these two rows the same playlist (not just the same name)?
    Same uid/sourceKey always. Same normalized name merges only when
    the track sets prove it: one is empty, one is a subset of the
    other, or they overlap by at least half of the smaller list —
    the signature of sync copies that diverged. Two genuinely
    different same-name playlists with disjoint songs stay separate. */
export function isSamePlaylist(a: Playlist, b: Playlist): boolean {
  if (a.uid && b.uid && a.uid === b.uid) return true;
  if (a.sourceKey && b.sourceKey && a.sourceKey === b.sourceKey) return true;
  if (normalizePlaylistName(a.name) !== normalizePlaylistName(b.name)) return false;
  const ka = new Set(dedupeTracks(a.tracks).map(trackKey));
  const kb = new Set(dedupeTracks(b.tracks).map(trackKey));
  if (!ka.size || !kb.size) return true;
  let overlap = 0;
  for (const k of ka) if (kb.has(k)) overlap++;
  return overlap >= Math.min(ka.size, kb.size) / 2;
}

function mergeGroup(group: Playlist[]): Playlist {
  const sorted = [...group].sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
  const first = sorted[0];
  const tracks = dedupeTracks(sorted.flatMap((p) => p.tracks || []));
  const custom = sorted.find((p) => p.cover);
  return {
    ...first,
    uid: sorted.find((p) => p.uid)?.uid || newPlaylistUid(),
    sourceKey: sorted.find((p) => p.sourceKey)?.sourceKey,
    name: decode(first.name || '').trim() || first.name,
    createdAt: first.createdAt || Date.now(),
    updatedAt: Math.max(...sorted.map((p) => p.updatedAt || p.createdAt || 0)),
    tracks,
    cover: custom?.cover,
    coverSource: custom?.coverSource,
  };
}

/** Merge duplicate playlists, union of tracks, earliest row wins. */
export function mergeDuplicatePlaylists(list: Playlist[]): Playlist[] {
  const groups: Playlist[][] = [];
  for (const p of list) {
    const g = groups.find((grp) => grp.some((x) => isSamePlaylist(x, p)));
    if (g) g.push(p); else groups.push([p]);
  }
  return groups.map(mergeGroup);
}

let cleanupInFlight: Promise<Playlist[]> | null = null;
/** Clean existing duplicates in IndexedDB safely: merged rows are
    written back, only the duplicate rows are removed, every track
    survives in the union. Also backfills uid on legacy rows. */
export function cleanupPlaylists(): Promise<Playlist[]> {
  if (cleanupInFlight) return cleanupInFlight;
  cleanupInFlight = (async () => {
    const all = await db.playlists.toArray();
    const merged = mergeDuplicatePlaylists(all);
    const keepIds = new Set(merged.map((p) => p.id).filter((x) => x != null));
    const changed = merged.length !== all.length ||
      merged.some((p, i) => !all[i]?.uid || p.tracks.length !== (all.find((x) => x.id === p.id)?.tracks.length ?? -1));
    if (changed) {
      await db.transaction('rw', db.playlists, async () => {
        for (const p of all) if (p.id != null && !keepIds.has(p.id)) await db.playlists.delete(p.id);
        for (const p of merged) await db.playlists.put(p);
      });
    }
    return merged;
  })().finally(() => { cleanupInFlight = null; });
  return cleanupInFlight;
}

export async function listPlaylists(): Promise<Playlist[]> {
  const merged = await cleanupPlaylists();
  return [...merged].sort((a, b) =>
    (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

export interface CreateResult { playlist: Playlist; created: boolean }
/** Create without ever duplicating: an existing playlist with the
    same sourceKey, or the same name, is reused (tracks unioned). */
export async function createPlaylist(
  name: string, tracks: Track[] = [], opts?: { sourceKey?: string; cover?: string },
): Promise<CreateResult> {
  const clean = decode(name || '').trim();
  const existing = await listPlaylists();
  const hit = existing.find((p) =>
    (opts?.sourceKey && p.sourceKey === opts.sourceKey) ||
    normalizePlaylistName(p.name) === normalizePlaylistName(clean));
  if (hit) {
    const merged = { ...hit, tracks: dedupeTracks([...hit.tracks, ...tracks]),
      cover: hit.cover || opts?.cover, updatedAt: Date.now() };
    await db.playlists.put(merged);
    return { playlist: merged, created: false };
  }
  const playlist: Playlist = {
    uid: newPlaylistUid(), sourceKey: opts?.sourceKey, name: clean,
    createdAt: Date.now(), updatedAt: Date.now(),
    tracks: dedupeTracks(tracks), cover: opts?.cover,
    coverSource: opts?.cover ? 'custom' : undefined,
  };
  playlist.id = await db.playlists.add(playlist) as number;
  return { playlist, created: true };
}

/** Import (Spotify/Apple/file/TuneMyMusic/backup): re-importing the
    same list updates it in place instead of piling up copies. */
export const upsertImportedPlaylist = (name: string, tracks: Track[], sourceKey?: string) =>
  createPlaylist(name, tracks, { sourceKey });

export interface AddResult { playlist: Playlist; added: boolean }
/** Add a track re-reading the fresh row (the menu's copy goes stale),
    never duplicating the track itself. */
export async function addTrackToPlaylist(id: number, track: Track): Promise<AddResult> {
  let result: AddResult | null = null;
  await db.transaction('rw', db.playlists, async () => {
    const fresh = await db.playlists.get(id);
    if (!fresh) throw new Error('playlist-not-found');
    const tracks = dedupeTracks(fresh.tracks || []);
    if (tracks.some((t) => trackKey(t) === trackKey(track))) {
      result = { playlist: { ...fresh, tracks }, added: false };
      return;
    }
    const next = { ...fresh, uid: fresh.uid || newPlaylistUid(),
      tracks: [...tracks, track], updatedAt: Date.now() };
    await db.playlists.put(next);
    result = { playlist: next, added: true };
  });
  return result!;
}

export async function setPlaylistCover(id: number, cover: string | undefined, source?: 'custom' | 'track') {
  const fresh = await db.playlists.get(id);
  if (!fresh) return null;
  const next = { ...fresh, cover, coverSource: cover ? source : undefined, updatedAt: Date.now() };
  await db.playlists.put(next);
  return next;
}

/** Merge playlists coming from the account/backup into local ones.
    Remote local ids are meaningless on this device and are stripped;
    matching is uid -> sourceKey -> name+overlap -> (legacy rows with
    no uid) normalized name, so a pull can never duplicate. */
export async function mergeRemotePlaylists(remote: Playlist[]): Promise<Playlist[]> {
  const incoming = mergeDuplicatePlaylists(
    (remote || []).filter((p) => p && typeof p.name === 'string')
      .map((p) => ({ ...p, id: undefined, tracks: dedupeTracks(p.tracks || []) })));
  let local = await cleanupPlaylists();
  for (const p of incoming) {
    const hit = local.find((x) =>
      (p.uid && x.uid === p.uid) ||
      (p.sourceKey && x.sourceKey === p.sourceKey) ||
      isSamePlaylist(x, p) ||
      (!p.uid && normalizePlaylistName(x.name) === normalizePlaylistName(p.name)));
    if (hit) {
      const merged: Playlist = { ...hit,
        uid: hit.uid || p.uid || newPlaylistUid(),
        sourceKey: hit.sourceKey || p.sourceKey,
        cover: hit.cover || p.cover, coverSource: hit.cover ? hit.coverSource : p.coverSource,
        tracks: dedupeTracks([...hit.tracks, ...p.tracks]),
        updatedAt: Math.max(hit.updatedAt || 0, p.updatedAt || p.createdAt || 0) };
      await db.playlists.put(merged);
      local = local.map((x) => (x.id === hit.id ? merged : x));
    } else {
      const row: Playlist = { ...p, uid: p.uid || newPlaylistUid(),
        createdAt: p.createdAt || Date.now() };
      row.id = await db.playlists.add(row) as number;
      local = [...local, row];
    }
  }
  return cleanupPlaylists();
}

/** Up to 4 distinct official covers for the auto collage. */
export function playlistCoverArtworks(p: Playlist): string[] {
  const seen = new Set<string>(); const out: string[] = [];
  for (const t of p.tracks || []) {
    const c = stripYouTubeThumb(t.cover || '');
    if (!c || seen.has(c)) continue;
    seen.add(c); out.push(c);
    if (out.length === 4) break;
  }
  return out;
}
