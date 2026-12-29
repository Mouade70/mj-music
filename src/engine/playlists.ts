import { db, type Playlist } from '../db';
import { decode, type Track } from '../types';
import { stripYouTubeThumb } from './artwork';
import { canonicalTrackKey } from './text';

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

export const trackKey = (t: Track) =>
  t.id || (t.isrc ? `isrc:${t.isrc.toLowerCase()}` : canonicalTrackKey(t.title, t.artist));

export function dedupeTracks(tracks: Track[] = []): Track[] {
  const seen = new Set<string>(); const out: Track[] = [];
  for (const t of tracks) {
    if (!t || !t.title) continue;
    const k = trackKey(t);
    if (seen.has(k)) continue;
    // Same recording re-imported from another source / script
    // (Arabic vs Latin spelling): identical canonical title+artist
    // and compatible duration is one song, not two playlist rows.
    const canon = canonicalTrackKey(t.title, t.artist);
    const dup = out.some((o) => canonicalTrackKey(o.title, o.artist) === canon
      && (!o.duration || !t.duration || Math.abs(o.duration - t.duration) <= 20)
      && !/\blive\b/i.test(o.title) === !/\blive\b/i.test(t.title));
    if (dup) continue;
    seen.add(k); out.push(t);
  }
  return out;
}

export const newPlaylistUid = () =>
  (globalThis.crypto?.randomUUID?.() ||
    `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/** Are these two rows the same playlist (not just the same name)?
    Identity first: equal uid/sourceKey always merges, but two rows
    carrying *different* uids or sourceKeys are provably distinct
    playlists (a deliberate copy, or two imports) and never merge —
    even with the same name and identical songs. Without identity,
    the same normalized name merges only when the track sets prove
    it: both non-empty and overlapping by at least half of the
    smaller list (a subset is the extreme case) — the signature of
    a duplicate import or sync copies that diverged. The name alone
    is never enough: same-name playlists with disjoint (or empty)
    track sets stay separate. The one exception is legacy sync
    copies with no uid: same name + same createdAt is copy evidence
    even when one side is still empty. */
export function isSamePlaylist(a: Playlist, b: Playlist): boolean {
  if (a.uid && b.uid) return a.uid === b.uid;
  if (a.sourceKey && b.sourceKey) return a.sourceKey === b.sourceKey;
  if (normalizePlaylistName(a.name) !== normalizePlaylistName(b.name)) return false;
  const ka = new Set(dedupeTracks(a.tracks).map(trackKey));
  const kb = new Set(dedupeTracks(b.tracks).map(trackKey));
  if (!ka.size || !kb.size)
    return !a.uid && !b.uid && !!a.createdAt && a.createdAt === b.createdAt;
  let overlap = 0;
  for (const k of ka) if (kb.has(k)) overlap++;
  return overlap >= Math.min(ka.size, kb.size) / 2;
}

/** Find the existing row a create/import refers to, if any.
    A duplicate import matches by sourceKey (even if every song
    changed upstream) or by name + track overlap; a same-name
    playlist with different songs is a different playlist. */
export function findPlaylistMatch(
  existing: Playlist[],
  candidate: { name: string; tracks?: Track[]; uid?: string; sourceKey?: string; createdAt?: number },
): Playlist | undefined {
  const probe = {
    uid: candidate.uid, sourceKey: candidate.sourceKey, name: candidate.name,
    createdAt: candidate.createdAt || 0, tracks: candidate.tracks || [],
  } as Playlist;
  return existing.find((p) =>
    (candidate.uid && p.uid === candidate.uid) ||
    (candidate.sourceKey && p.sourceKey === candidate.sourceKey) ||
    isSamePlaylist(p, probe));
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

/** Merge duplicate playlists, union of tracks, earliest row wins.
    A row joins a group only by matching the group's anchor (its
    first row), never any member: transitive matching would let a
    "bridge" copy that overlaps two disjoint same-name playlists
    merge all three into one. */
export function mergeDuplicatePlaylists(list: Playlist[]): Playlist[] {
  const groups: Playlist[][] = [];
  for (const p of list) {
    const g = groups.find((grp) => isSamePlaylist(grp[0], p));
    if (g) g.push(p); else groups.push([p]);
  }
  return groups.map(mergeGroup);
}

/** Stable fingerprint of a playlist row: every field, tracks in
    order with their full metadata, cover and timestamps. Key order
    in objects is normalised; array order is significant. */
export function playlistFingerprint(p: Playlist): string {
  const stable = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([, x]) => x !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, x]) => [k, stable(x)]));
    return v;
  };
  return JSON.stringify(stable(p));
}

/** Did cleanup actually change anything? Compares the full contents
    of every kept row (tracks, order, cover, metadata) against the
    stored row with the same id — not just row/track counts, which
    miss same-count edits like a swapped song, a reorder, or a new
    cover produced by the merge. */
export function playlistsChanged(before: Playlist[], after: Playlist[]): boolean {
  if (before.length !== after.length) return true;
  const byId = new Map(before.filter((p) => p.id != null).map((p) => [p.id, p]));
  return after.some((p) => {
    const old = p.id != null ? byId.get(p.id) : undefined;
    return !old || playlistFingerprint(old) !== playlistFingerprint(p);
  });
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
    const changed = playlistsChanged(all, merged);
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
/** Create without duplicating a duplicate import, but never merge
    by name alone: reuse happens only on sourceKey identity or on
    name + track-overlap evidence (see findPlaylistMatch). A new
    playlist that merely shares a name with an existing one — empty
    or with different songs — is created as its own playlist. */
export async function createPlaylist(
  name: string, tracks: Track[] = [], opts?: { sourceKey?: string; cover?: string },
): Promise<CreateResult> {
  const clean = decode(name || '').trim();
  const existing = await listPlaylists();
  const hit = findPlaylistMatch(existing, { name: clean, tracks, sourceKey: opts?.sourceKey });
  if (hit) {
    const merged = { ...hit, tracks: dedupeTracks([...hit.tracks, ...tracks]),
      sourceKey: hit.sourceKey || opts?.sourceKey,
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
    matching is uid -> sourceKey -> name+track-overlap (legacy rows
    also match on name+createdAt copy evidence), never name alone,
    so a pull neither duplicates nor swallows a distinct same-name
    playlist. */
export async function mergeRemotePlaylists(remote: Playlist[]): Promise<Playlist[]> {
  const incoming = mergeDuplicatePlaylists(
    (remote || []).filter((p) => p && typeof p.name === 'string')
      .map((p) => ({ ...p, id: undefined, tracks: dedupeTracks(p.tracks || []) })));
  let local = await cleanupPlaylists();
  for (const p of incoming) {
    const hit = findPlaylistMatch(local, p);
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
