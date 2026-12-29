// Collaborative / shared playlists.
//
// Cloud path (signed in + online): Supabase tables in supabase/collab.sql
// (shared_playlists / shared_playlist_members / shared_playlist_tracks,
// invite-code join RPC, RLS on every table). Only track metadata is
// shared — title/artist/album/cover/duration + source id. Stream URLs
// are stripped before anything leaves the device and re-resolved at
// play time, exactly like a local playlist.
//
// Local fallback (offline or not signed in): the same shape kept in
// localStorage on this device, with its own invite code. A local list
// is only visible on this device until its owner recreates/joins it
// while signed in — the UI labels it as on-device, never as synced.

import type { Track } from '../types';
import { currentSession, freshAccessToken, loadSupabaseConfig } from './supabase';
import { fetchWithTimeout } from './timeout';

export type SharedRole = 'owner' | 'editor' | 'local';
export interface SharedPlaylist {
  id: string;
  name: string;
  inviteCode: string;
  role: SharedRole;
  source: 'cloud' | 'local';
  memberCount: number;
  createdAt: number;
  tracks: Track[];
}

/* ---------- invite codes + track hygiene (pure, unit-tested) ---------- */

// No 0/O/1/I/L: codes get read aloud and typed by hand.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeInviteCode(rand: () => number = defaultRand): string {
  let out = '';
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length) % CODE_ALPHABET.length];
  return out;
}
function defaultRand(): number {
  try {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] / 2 ** 32;
  } catch { return Math.random(); }
}
export const normalizeInviteCode = (v: string) =>
  v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
export const isInviteCode = (v: string) => /^[A-Z0-9]{6,12}$/.test(normalizeInviteCode(v));

/** What may leave the device for a shared track: metadata only. */
export function sanitizeTrackForShare(tr: Track): Track {
  // Base64/blob covers (local files, custom uploads) must never leave
  // the device: they bloat the shared row/local store by hundreds of
  // KB per track and leak embedded artwork. Only bounded http(s)
  // cover URLs are shared; receivers re-resolve official artwork.
  const cover = tr.cover && /^https?:\/\//i.test(tr.cover) && tr.cover.length <= 2048
    ? tr.cover : '';
  return {
    id: tr.id, source: tr.source, sourceId: tr.sourceId,
    title: (tr.title || '').slice(0, 300), artist: (tr.artist || '').slice(0, 300),
    album: tr.album?.slice(0, 300), albumId: tr.albumId,
    artistId: tr.artistId, cover, duration: tr.duration,
    year: tr.year, language: tr.language, explicit: tr.explicit,
  };
}
export const dedupeTracks = (tracks: Track[]): Track[] => {
  const seen = new Set<string>();
  return tracks.filter((tr) => tr?.id && !seen.has(tr.id) && seen.add(tr.id));
};

/* ---------- local fallback store ---------- */

const LOCAL_KEY = 'mj-collab-local-v1';

export function loadLocalShared(): SharedPlaylist[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((p) => p && typeof p.id === 'string' && Array.isArray(p.tracks))
      .map((p) => ({ ...p, source: 'local' as const, role: 'local' as const,
        memberCount: 1, tracks: dedupeTracks(p.tracks.map(sanitizeTrackForShare)) }));
  } catch { return []; }
}
function saveLocalShared(list: SharedPlaylist[]) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(list)); } catch { /* full/blocked: keep in-memory result */ }
  return list;
}
const localId = () => `local:${Date.now().toString(36)}${Math.floor(defaultRand() * 1e6).toString(36)}`;

function createLocal(name: string, tracks: Track[]): SharedPlaylist {
  const pl: SharedPlaylist = {
    id: localId(), name: name.trim().slice(0, 80) || 'Shared',
    inviteCode: makeInviteCode(), role: 'local', source: 'local',
    memberCount: 1, createdAt: Date.now(),
    tracks: dedupeTracks(tracks.map(sanitizeTrackForShare)),
  };
  saveLocalShared([pl, ...loadLocalShared()]);
  return pl;
}
function mutateLocal(id: string, fn: (p: SharedPlaylist) => SharedPlaylist | null): SharedPlaylist[] {
  const next = loadLocalShared()
    .map((p) => (p.id === id ? fn(p) : p))
    .filter((p): p is SharedPlaylist => !!p);
  return saveLocalShared(next);
}

/* ---------- Supabase REST (anon key + user JWT; RLS decides) ---------- */

export const collabOnline = () =>
  typeof navigator === 'undefined' || navigator.onLine !== false;
export const collabSignedIn = () => !!currentSession()?.userId;
const cloudAvailable = () => collabSignedIn() && collabOnline() && !!loadSupabaseConfig();

async function accessToken(): Promise<string> {
  // supabase.ts owns the session and its single-flight, cross-tab
  // locked refresh. Collab used to refresh on its own and cache the
  // token forever: that rotated the refresh token out from under the
  // persisted session (breaking the other session) and then kept
  // sending an expired token for a possibly different user.
  return freshAccessToken();
}

async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  const me = currentSession()?.userId;
  const token = await accessToken();
  if (currentSession()?.userId !== me) throw new Error('session-changed');
  const res = await fetchWithTimeout(`${cfg.url}/rest/v1${path}`, {
    ...init,
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  }, 20_000);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = String((data as { message?: string })?.message || res.status);
    // Tables not created yet (collab.sql not run) reads as a plain 404 /
    // "relation does not exist" — surface it distinctly for the UI.
    if (res.status === 404 || /does not exist|schema cache/i.test(msg)) {
      throw new Error('collab-not-set-up');
    }
    throw new Error(msg);
  }
  return data as T;
}

interface PlaylistRow {
  id: string; owner_id: string; name: string; invite_code: string;
  created_at: string;
}
interface MemberRow { playlist_id: string; user_id: string; role: string }
interface TrackRow {
  playlist_id: string; track_id: string; source: string; source_id: string;
  title: string; artist: string; album: string; cover: string; duration: number;
}
const rowToTrack = (r: TrackRow): Track => ({
  id: r.track_id,
  source: r.source === 'audius' ? 'audius' : 'saavn',
  sourceId: r.source_id || r.track_id.split(':').slice(1).join(':'),
  title: r.title, artist: r.artist, album: r.album || undefined,
  cover: r.cover || '', duration: r.duration || 0,
});
const trackToRow = (playlistId: string, userId: string, tr: Track) => {
  const clean = sanitizeTrackForShare(tr);
  return {
    playlist_id: playlistId, track_id: clean.id, source: clean.source,
    source_id: clean.sourceId, title: clean.title.slice(0, 300),
    artist: clean.artist.slice(0, 300), album: (clean.album || '').slice(0, 300),
    cover: clean.cover || '', duration: Math.max(0, Math.round(clean.duration || 0)),
    added_by: userId,
  };
};
const inList = (ids: string[]) => `(${ids.map((id) => `"${id}"`).join(',')})`;

async function listCloud(): Promise<SharedPlaylist[]> {
  const me = currentSession()!.userId;
  const mine = await rest<MemberRow[]>(
    `/shared_playlist_members?user_id=eq.${me}&select=playlist_id,role`);
  if (!mine.length) return [];
  const ids = mine.map((m) => m.playlist_id);
  const [playlists, members, tracks] = await Promise.all([
    rest<PlaylistRow[]>(`/shared_playlists?id=in.${inList(ids)}&select=*&order=created_at.desc`),
    rest<MemberRow[]>(`/shared_playlist_members?playlist_id=in.${inList(ids)}&select=playlist_id,user_id,role`),
    rest<TrackRow[]>(`/shared_playlist_tracks?playlist_id=in.${inList(ids)}&select=*&order=added_at.asc`),
  ]);
  const roleOf = new Map(mine.map((m) => [m.playlist_id, m.role]));
  return playlists.map((p) => ({
    id: p.id, name: p.name, inviteCode: p.invite_code,
    role: (roleOf.get(p.id) === 'owner' || p.owner_id === me ? 'owner' : 'editor') as SharedRole,
    source: 'cloud' as const,
    memberCount: members.filter((m) => m.playlist_id === p.id).length,
    createdAt: Date.parse(p.created_at) || Date.now(),
    tracks: dedupeTracks(tracks.filter((t) => t.playlist_id === p.id).map(rowToTrack)),
  }));
}

/* ---------- public API (cloud when possible, local fallback) ---------- */

export interface SharedListResult { playlists: SharedPlaylist[]; mode: 'cloud' | 'local' }

export async function listSharedPlaylists(): Promise<SharedListResult> {
  if (!cloudAvailable()) return { playlists: loadLocalShared(), mode: 'local' };
  // Signed in but the cloud read failed (e.g. collab.sql not run yet):
  // show the on-device lists rather than an empty screen, mode stays
  // honest via the thrown error the caller may surface. We rethrow only
  // when there is nothing local to show.
  try {
    const cloud = await listCloud();
    return { playlists: [...cloud, ...loadLocalShared()], mode: 'cloud' };
  } catch (e) {
    const local = loadLocalShared();
    if (local.length) return { playlists: local, mode: 'local' };
    throw e;
  }
}

export async function createSharedPlaylist(
  name: string, tracks: Track[] = [],
): Promise<SharedPlaylist> {
  const cleanName = name.trim().slice(0, 80);
  if (!cleanName) throw new Error('name-required');
  if (!cloudAvailable()) return createLocal(cleanName, tracks);
  const me = currentSession()!.userId;
  // Invite-code collision is a unique-violation: retry with a fresh code.
  let row: PlaylistRow | undefined;
  for (let attempt = 0; attempt < 3 && !row; attempt++) {
    try {
      [row] = await rest<PlaylistRow[]>('/shared_playlists', {
        method: 'POST',
        body: JSON.stringify({ owner_id: me, name: cleanName, invite_code: makeInviteCode() }),
      });
    } catch (e) {
      if (attempt === 2 || !/duplicate|unique/i.test(String(e))) throw e;
    }
  }
  if (!row) throw new Error('create-failed');
  await rest('/shared_playlist_members', {
    method: 'POST',
    body: JSON.stringify({ playlist_id: row.id, user_id: me, role: 'owner' }),
  });
  const clean = dedupeTracks(tracks.map(sanitizeTrackForShare));
  if (clean.length) await addCloudTracks(row.id, clean);
  return {
    id: row.id, name: row.name, inviteCode: row.invite_code, role: 'owner',
    source: 'cloud', memberCount: 1,
    createdAt: Date.parse(row.created_at) || Date.now(), tracks: clean,
  };
}

export async function joinSharedPlaylist(code: string): Promise<SharedPlaylist> {
  const clean = normalizeInviteCode(code);
  if (!isInviteCode(clean)) throw new Error('invite-invalid');
  if (!cloudAvailable()) {
    const found = loadLocalShared().find((p) => p.inviteCode === clean);
    if (!found) throw new Error('invite-needs-signin');
    return found;
  }
  const row = await rest<PlaylistRow>('/rpc/join_shared_playlist', {
    method: 'POST', body: JSON.stringify({ code: clean }),
  });
  const all = await listCloud();
  return all.find((p) => p.id === row.id) || {
    id: row.id, name: row.name, inviteCode: row.invite_code, role: 'editor',
    source: 'cloud', memberCount: 1,
    createdAt: Date.parse(row.created_at) || Date.now(), tracks: [],
  };
}

async function addCloudTracks(playlistId: string, tracks: Track[]) {
  const me = currentSession()!.userId;
  await rest('/shared_playlist_tracks?on_conflict=playlist_id,track_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(tracks.map((tr) => trackToRow(playlistId, me, tr))),
  });
}

export async function addToSharedPlaylist(
  pl: SharedPlaylist, tracks: Track[],
): Promise<SharedPlaylist> {
  const fresh = dedupeTracks(tracks.map(sanitizeTrackForShare))
    .filter((tr) => !pl.tracks.some((x) => x.id === tr.id));
  if (!fresh.length) return pl;
  if (pl.source === 'local' || !cloudAvailable()) {
    const next = { ...pl, tracks: [...pl.tracks, ...fresh] };
    if (pl.source === 'local') mutateLocal(pl.id, () => next);
    return next;
  }
  await addCloudTracks(pl.id, fresh);
  return { ...pl, tracks: [...pl.tracks, ...fresh] };
}

export async function removeFromSharedPlaylist(
  pl: SharedPlaylist, trackId: string,
): Promise<SharedPlaylist> {
  const next = { ...pl, tracks: pl.tracks.filter((tr) => tr.id !== trackId) };
  if (pl.source === 'local' || !cloudAvailable()) {
    if (pl.source === 'local') mutateLocal(pl.id, () => next);
    return next;
  }
  await rest(
    `/shared_playlist_tracks?playlist_id=eq.${pl.id}&track_id=eq.${encodeURIComponent(trackId)}`,
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
  return next;
}

/** Owner deletes the list for everyone; an editor leaves it. */
export async function deleteOrLeaveSharedPlaylist(pl: SharedPlaylist): Promise<void> {
  if (pl.source === 'local' || !cloudAvailable()) {
    if (pl.source === 'local') mutateLocal(pl.id, () => null);
    return;
  }
  if (pl.role === 'owner') {
    await rest(`/shared_playlists?id=eq.${pl.id}`,
      { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  } else {
    const me = currentSession()!.userId;
    await rest(
      `/shared_playlist_members?playlist_id=eq.${pl.id}&user_id=eq.${me}`,
      { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    );
  }
}
