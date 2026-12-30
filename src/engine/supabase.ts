// Supabase account + cloud sync (optional, local-first fallback).
//
// Security model:
// - Only the public anon/publishable key is ever used in the client.
//   The service_role key must NEVER be pasted here or shipped.
// - Every table is protected by Row Level Security (see supabase/schema.sql):
//   a user can read/write only their own rows; admins (profiles.role='admin')
//   can read all profiles/libraries and write app_config (announcement/flags).
// - What syncs, and only this: account profile (name/country/avatar),
//   taste profile, and library (playlists/favorites/history). Downloads and
//   audio files never leave the device.
// - Config: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY at build time, or the
//   same public values pasted in Settings (localStorage). Unconfigured =
//   fully local, exactly as before.

import { db } from '../db';
import { buildTaste } from './recommend';
import { cleanupPlaylists, mergeRemotePlaylists } from './playlists';
import { parseOAuthCallback, cleanCallbackUrl, decodeJwtPayload } from './oauth';
import { detectDevice, type DeviceType } from './device';
import { detectCountryByIp } from './profile';
import { isNativeApp } from '../native';
import { fetchWithTimeout } from './timeout';

export interface SupabaseConfig { url: string; anonKey: string }
export interface AccountProfile {
  id: string; email: string; name: string; country: string;
  avatarUrl: string; role: 'user' | 'admin'; banned?: boolean; banReason?: string;
  /** Country code from the visitor IP (never the IP itself). */
  ipCountry?: string; lastSeenAt?: string; lastPlatform?: string;
}
export interface AppConfig { announcement: string; flags: Record<string, boolean> }
interface Session { accessToken: string; refreshToken: string; expiresAt: number; userId: string; email: string; name?: string; avatarUrl?: string }

const CFG_KEY = 'mj-supabase-config';
const SESSION_KEY = 'mj-supabase-session';

// MJ Music's own Supabase project (public publishable key — safe in client,
// RLS protects every table; service_role is never shipped).
export const DEFAULT_SUPABASE_CONFIG: SupabaseConfig = {
  url: 'https://eahgoyorawuynpzlblhu.supabase.co',
  anonKey: 'sb_publishable_rFO3PycJHQmKkZ_f7e9HeA_EeR-z14-',
};

export function loadSupabaseConfig(): SupabaseConfig | null {
  const envUrl = (import.meta as { env?: Record<string, string> }).env?.VITE_SUPABASE_URL;
  const envKey = (import.meta as { env?: Record<string, string> }).env?.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envKey) return { url: envUrl.replace(/\/$/, ''), anonKey: envKey };
  try {
    const raw = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
    if (raw?.url && raw?.anonKey) return { url: String(raw.url).replace(/\/$/, ''), anonKey: String(raw.anonKey) };
  } catch { /* fall through to default */ }
  return DEFAULT_SUPABASE_CONFIG;
}
export function saveSupabaseConfig(cfg: SupabaseConfig | null) {
  if (cfg) localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  else localStorage.removeItem(CFG_KEY);
  window.dispatchEvent(new CustomEvent('mj-account'));
}
export const supabaseConfigured = () => !!loadSupabaseConfig();

function loadSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    return s?.accessToken ? s : null;
  } catch { return null; }
}
function saveSession(s: Session | null) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
  window.dispatchEvent(new CustomEvent('mj-account'));
}
export const currentSession = () => loadSession();

async function authFetch(path: string, body: unknown, method = 'POST', token?: string): Promise<Record<string, unknown>> {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  const res = await fetchWithTimeout(`${cfg.url}/auth/v1${path}`, {
    method,
    headers: { apikey: cfg.anonKey, 'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }, 15_000);
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) {
    const err = new Error(String(data.msg || data.message || data.error_description || res.status));
    (err as Error & { code?: string }).code = String(data.error_code || data.code || res.status);
    throw err;
  }
  return data;
}
export const authErrorCode = (e: unknown) =>
  String((e as { code?: string })?.code || (e instanceof Error ? e.message : ''));

function sessionFrom(data: Record<string, unknown>): Session {
  const user = (data.user || {}) as Record<string, unknown>;
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  return {
    accessToken: String(data.access_token || ''),
    refreshToken: String(data.refresh_token || ''),
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    userId: String(user.id || ''),
    email: String(user.email || ''),
    name: String(meta.full_name || meta.name || ''),
    avatarUrl: String(meta.avatar_url || meta.picture || ''),
  };
}

/** Classify a Supabase /signup response. Existing unconfirmed accounts
 *  return a user with empty identities and NO session — that still means
 *  "go to the code screen", never stay stranded on the form. */
export function signupOutcome(data: Record<string, unknown>): 'signed-in' | 'confirm-email' {
  return data.access_token ? 'signed-in' : 'confirm-email';
}
export async function signUp(email: string, password: string, name: string, country: string) {
  const data = await authFetch('/signup', {
    email: email.trim(), password, data: { name: name.trim().slice(0, 80), full_name: name.trim().slice(0, 80), country },
  });
  const outcome = signupOutcome(data);
  if (outcome === 'signed-in') saveSession(sessionFrom(data));
  return outcome;
}
/** Resend the SIGNUP confirmation code (correct endpoint; /otp creates a
 *  different magic-link token that signup verification rejects). */
export async function resendSignupCode(email: string) {
  if (!isValidEmail(email)) throw new Error('invalid-email');
  await authFetch('/resend', { type: 'signup', email: email.trim() });
  return 'code-sent' as const;
}
export const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
export const normalizeOtp = (v: string) => v.replace(/\D/g, '').slice(0, 8);
/** Email one-time code: sends a 6-digit code (Supabase Auth OTP). */
export async function sendEmailOtp(email: string, name = '', country = 'global') {
  if (!isValidEmail(email)) throw new Error('invalid-email');
  await authFetch('/otp', { email: email.trim(), create_user: true, data: { name, country } });
  return 'code-sent' as const;
}
export async function verifyEmailOtp(email: string, code: string) {
  const token = normalizeOtp(code);
  if (token.length < 6) throw new Error('invalid-code');
  // Signup codes verify as type 'signup'; OTP/magic codes as 'email'.
  // Trying only 'email' rejected every signup code — try both.
  let lastErr: unknown = null;
  for (const type of ['signup', 'email'] as const) {
    try {
      const data = await authFetch('/verify', { type, email: email.trim(), token });
      if (data.access_token) { saveSession(sessionFrom(data)); return 'signed-in' as const; }
    } catch (e) { lastErr = e; }
  }
  throw lastErr instanceof Error ? lastErr : new Error('invalid-code');
}
/* ---------- forgot password: reset code + new password ---------- */
export async function requestPasswordReset(email: string) {
  if (!isValidEmail(email)) throw new Error('invalid-email');
  await authFetch('/recover', { email: email.trim() });
  return 'code-sent' as const;
}
export async function resetPasswordWithCode(email: string, code: string, newPassword: string) {
  const token = normalizeOtp(code);
  if (token.length < 6) throw new Error('invalid-code');
  if (newPassword.length < 6) throw new Error('weak-password');
  const data = await authFetch('/verify', { type: 'recovery', email: email.trim(), token });
  if (!data.access_token) throw new Error('invalid-code');
  const session = sessionFrom(data);
  await authFetch('/user', { password: newPassword }, 'PUT', session.accessToken);
  saveSession(session);
  return 'signed-in' as const;
}
export async function signIn(email: string, password: string) {
  const data = await authFetch('/token?grant_type=password', { email, password });
  saveSession(sessionFrom(data));
  return 'signed-in' as const;
}
const VERIFIER_KEY = 'mj-oauth-verifier';
const AUTH_ERROR_KEY = 'mj-auth-error';
export const lastAuthError = () => { try { return sessionStorage.getItem(AUTH_ERROR_KEY) || ''; } catch { return ''; } };

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Google sign-in via PKCE: Supabase returns ?code=…, exchanged with the
 *  verifier kept on this device. Falls back to implicit hash flow only if
 *  WebCrypto is unavailable. */
export async function signInWithGoogle(): Promise<void> {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  try { sessionStorage.removeItem(AUTH_ERROR_KEY); } catch { /* ignore */ }
  const redirect = `${location.origin}${location.pathname}`;
  const params = new URLSearchParams({ provider: 'google', redirect_to: redirect });
  try {
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    localStorage.setItem(VERIFIER_KEY, verifier);
    params.set('code_challenge', base64Url(new Uint8Array(digest)));
    params.set('code_challenge_method', 's256');
  } catch { /* implicit fallback: tokens arrive in the hash */ }
  location.href = `${cfg.url}/auth/v1/authorize?${params.toString()}`;
}

export type OAuthResult = 'signed-in' | 'error' | 'none';

/** Handle the OAuth return: PKCE ?code= exchange, implicit #access_token,
 *  or an error. Saves the session and strips auth params from the URL. */
export async function captureOAuthRedirect(): Promise<OAuthResult> {
  const cb = parseOAuthCallback(location.href);
  if (!cb) return 'none';
  const clean = () => history.replaceState(null, '', cleanCallbackUrl(location.href));
  if (cb.kind === 'error') {
    try { sessionStorage.setItem(AUTH_ERROR_KEY, cb.error); } catch { /* ignore */ }
    clean();
    window.dispatchEvent(new CustomEvent('mj-account'));
    return 'error';
  }
  try {
    if (cb.kind === 'code') {
      const verifier = localStorage.getItem(VERIFIER_KEY) || '';
      if (!verifier) throw new Error('missing-verifier');
      const data = await authFetch('/token?grant_type=pkce', {
        auth_code: cb.code, code_verifier: verifier,
      });
      if (!data.access_token) throw new Error('exchange-failed');
      saveSession(sessionFrom(data));
    } else {
      const payload = decodeJwtPayload(cb.accessToken);
      saveSession({
        accessToken: cb.accessToken,
        refreshToken: cb.refreshToken,
        expiresAt: cb.expiresAt ?? Date.now() + cb.expiresIn * 1000,
        userId: String(payload.sub || ''),
        email: String(payload.email || ''),
      });
    }
    localStorage.removeItem(VERIFIER_KEY);
    // Deletion link opened on another device/browser has no local
    // intent: rebuild it from the fresh session. The server RPC still
    // verifies the real request row + fresh-session proof.
    try {
      if (new URL(location.href).searchParams.get('delete-account') === '1') {
        const sess = loadSession();
        const existing = deleteIntent();
        if (sess?.email && existing?.email.toLowerCase() !== sess.email.toLowerCase()) {
          const iat = sessionIssuedAt() || Date.now();
          localStorage.setItem(DELETE_INTENT_KEY, JSON.stringify({
            email: sess.email, requestedAt: iat - 1000, expiresAt: Date.now() + 30 * 60_000,
          }));
        }
      }
    } catch { /* gate simply stays hidden; RPC remains the guard */ }
    clean();
    window.dispatchEvent(new CustomEvent('mj-account'));
    return 'signed-in';
  } catch (e) {
    try { sessionStorage.setItem(AUTH_ERROR_KEY, e instanceof Error ? e.message : 'oauth-failed'); } catch { /* ignore */ }
    clean();
    window.dispatchEvent(new CustomEvent('mj-account'));
    return 'error';
  }
}
export async function signOut() {
  const cfg = loadSupabaseConfig(); const s = loadSession();
  if (cfg && s) {
    await fetchWithTimeout(`${cfg.url}/auth/v1/logout`, {
      method: 'POST',
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${s.accessToken}` },
    }, 8_000).catch(() => {});
  }
  // A newer sign-in during the logout round-trip must not be erased.
  if (!s || loadSession()?.accessToken === s.accessToken) saveSession(null);
}

/**
 * Single-flight: concurrent callers share ONE refresh promise.
 * Refresh tokens rotate — parallel refreshes with the same token
 * race, and the loser can invalidate the winner's session.
 */
export function singleFlight<T>(fn: () => Promise<T>): () => Promise<T> {
  let inflight: Promise<T> | null = null;
  return () => {
    if (!inflight) {
      inflight = fn().finally(() => { inflight = null; });
    }
    return inflight;
  };
}

let refreshInflight: Promise<Session> | null = null;
let refreshTokenInFlight = '';

function refreshSession(): Promise<Session> {
  const s = loadSession();
  if (!s?.refreshToken) return Promise.reject(new Error('signed-out'));
  if (refreshInflight && refreshTokenInFlight === s.refreshToken) return refreshInflight;
  const token = s.refreshToken;
  refreshTokenInFlight = token;
  const doRefresh = async (): Promise<Session> => {
    // Cross-tab: another tab may already have rotated this token
    // while we waited for the lock — use its session, never replay
    // the old refresh token (replay can invalidate the winner).
    const before = loadSession();
    if (before && before.refreshToken !== token) return before;
    if (!before) throw new Error('signed-out');
    const data = await authFetch('/token?grant_type=refresh_token', { refresh_token: token });
    const parsed = sessionFrom(data);
    const current = loadSession();
    if (!current || current.refreshToken !== token) {
      if (current) return current;
      throw new Error('signed-out');
    }
    const next = { ...current, ...parsed, userId: current.userId || parsed.userId, email: current.email || parsed.email };
    saveSession(next);
    return next;
  };
  refreshInflight = (async () => {
    const locks = (globalThis.navigator as Navigator & {
      locks?: { request: <T>(n: string, fn: () => Promise<T>) => Promise<T> };
    })?.locks;
    return locks ? locks.request('mj-supabase-refresh', doRefresh) : doRefresh();
  })().finally(() => {
    if (refreshTokenInFlight === token) { refreshInflight = null; refreshTokenInFlight = ''; }
  });
  return refreshInflight;
}

async function forceRefresh(): Promise<Session> {
  return refreshSession();
}
/** The one session owner: collab/other modules must get tokens here,
 *  never refresh on their own (a second refresher rotates the token
 *  out from under the persisted session). */
export async function freshAccessToken(): Promise<string> {
  return (await freshToken()).accessToken;
}
async function freshToken(): Promise<Session> {
  const s = loadSession();
  if (!s) throw new Error('signed-out');
  if (Date.now() < s.expiresAt - 60_000 || !s.refreshToken) return s;
  return refreshSession();
}

/** PostgREST call. RLS decides what this token may touch. */
async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  const s = await freshToken();
  const res = await fetchWithTimeout(`${cfg.url}/rest/v1${path}`, {
    ...init,
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${s.accessToken}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  }, 20_000);
  const data = await res.json().catch(() => null);
  if (res.status === 401 && loadSession()?.refreshToken && loadSession()?.userId === s.userId) {
    const next = await forceRefresh();
    if (next.userId !== s.userId) throw new Error('session-changed');
    const retry = await fetchWithTimeout(`${cfg.url}/rest/v1${path}`, {
      ...init,
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${next.accessToken}`,
        'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) },
    }, 20_000);
    const retryData = await retry.json().catch(() => null);
    if (!retry.ok) throw new Error(String((retryData as { message?: string })?.message || retry.status));
    return retryData as T;
  }
  if (!res.ok) throw new Error(String((data as { message?: string })?.message || res.status));
  return data as T;
}

/* ---------- profile ---------- */
interface ProfileRow { id: string; email: string; name: string; country: string; avatar_url: string; role: string; banned?: boolean; ban_reason?: string; ip_country?: string; last_seen_at?: string | null; last_platform?: string }
const toProfile = (r: ProfileRow): AccountProfile => ({
  id: r.id, email: r.email || '', name: r.name || '', country: r.country || 'global',
  avatarUrl: r.avatar_url || '', role: r.role === 'admin' ? 'admin' : 'user', banned: !!r.banned, banReason: r.ban_reason || '',
  ipCountry: r.ip_country || '', lastSeenAt: r.last_seen_at || '', lastPlatform: r.last_platform || '',
});

export async function fetchMyProfile(): Promise<AccountProfile | null> {
  const initial = loadSession();
  if (!initial) return null;
  let s: Session = initial;
  const cfg = loadSupabaseConfig();
  // Auth user is authoritative for id/email and Google name/photo. This
  // also repairs sessions saved before metadata was stored (avatar was
  // missing, so the UI fell back to initials) and expired-token sessions.
  if (cfg) {
    const getUser = async (token: string) => fetchWithTimeout(`${cfg.url}/auth/v1/user`, {
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}` },
    }, 12_000).catch(() => null);
    let res = await getUser(s.accessToken);
    if (res?.status === 401 && s.refreshToken) {
      s = await forceRefresh().catch(() => initial);
      res = await getUser(s.accessToken);
    }
    if (res?.ok) {
      const u = await res.json().catch(() => ({})) as Record<string, unknown>;
      const meta = (u.user_metadata || {}) as Record<string, unknown>;
      s = { ...s, userId: String(u.id || s.userId), email: String(u.email || s.email),
        name: String(meta.full_name || meta.name || s.name || ''),
        avatarUrl: String(meta.avatar_url || meta.picture || s.avatarUrl || '') };
      if (loadSession()?.userId === initial.userId) saveSession(s);
    }
  }
  if (!s?.userId) return null;
  const session = s;
  let rows = await rest<ProfileRow[]>(`/profiles?id=eq.${session.userId}&select=*`);
  if (!rows[0]) {
    // Trigger may have missed (older account): create own row (role=user
    // by RLS; admin role is only ever granted in the dashboard/SQL).
    rows = await rest<ProfileRow[]>('/profiles?on_conflict=id', {
      method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify({ id: session.userId, email: session.email, name: session.name || '', country: 'global', avatar_url: session.avatarUrl || '' }),
    }).catch(() => []);
  }
  if (!rows[0]) return null;
  const profile = toProfile(rows[0]);
  // Backfill Google photo/name into the profile row when empty, without
  // overwriting a photo the user uploaded themselves.
  const patch: { name?: string; avatarUrl?: string } = {};
  if (!profile.name && session.name) patch.name = session.name;
  if (!profile.avatarUrl && session.avatarUrl) patch.avatarUrl = session.avatarUrl;
  if (Object.keys(patch).length) {
    const updated = await updateMyProfile(patch).catch(() => null);
    if (updated) return { ...updated, role: profile.role, banned: profile.banned, banReason: profile.banReason };
    return { ...profile, name: patch.name || profile.name, avatarUrl: patch.avatarUrl || profile.avatarUrl };
  }
  return profile;
}
/** Lightweight ban check against the live profile row (never cached
 *  profile state). Returns null signed out / no row; throws on network
 *  or auth errors so callers keep the previous verdict. The banned user
 *  can still SELECT their own row (profiles_own), so this always sees
 *  an admin's ban even mid-session. */
export async function checkMyBan(): Promise<{ banned: boolean; reason: string } | null> {
  const s = loadSession();
  if (!s?.userId) return null;
  const rows = await rest<{ banned?: boolean; ban_reason?: string }[]>(
    `/profiles?id=eq.${encodeURIComponent(s.userId)}&select=banned,ban_reason`);
  if (!rows[0]) return null;
  return { banned: !!rows[0].banned, reason: rows[0].ban_reason || '' };
}
export async function updateMyProfile(patch: { name?: string; country?: string; avatarUrl?: string }) {
  const s = loadSession();
  if (!s) throw new Error('signed-out');
  const body: Record<string, string> = {};
  if (patch.name !== undefined) body.name = patch.name.trim().slice(0, 80);
  if (patch.country !== undefined) body.country = patch.country;
  if (patch.avatarUrl !== undefined) body.avatar_url = patch.avatarUrl;
  const rows = await rest<ProfileRow[]>(`/profiles?id=eq.${s.userId}`, {
    method: 'PATCH', body: JSON.stringify(body),
  });
  return rows[0] ? toProfile(rows[0]) : null;
}

/** Upload avatar to the public `avatars` bucket, own folder only (storage RLS). */
export async function uploadAvatar(file: File): Promise<string> {
  const cfg = loadSupabaseConfig(); const s = await freshToken();
  if (!cfg) throw new Error('not-configured');
  if (!file.type.startsWith('image/') || file.size > 2_000_000) throw new Error('avatar-too-big');
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const path = `${s.userId}/avatar.${ext}`;
  const res = await fetchWithTimeout(`${cfg.url}/storage/v1/object/avatars/${path}`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey, Authorization: `Bearer ${s.accessToken}`,
      'Content-Type': file.type, 'x-upsert': 'true',
    },
    body: file,
  }, 30_000);
  if (!res.ok) throw new Error(String(res.status));
  const url = `${cfg.url}/storage/v1/object/public/avatars/${path}?v=${Date.now()}`;
  await updateMyProfile({ avatarUrl: url });
  return url;
}

/* ---------- library + taste sync (only this, nothing else) ---------- */
/** Last remote `updated_at` this device has seen per account. If the
 *  server row is newer (another session/device pushed since), a push
 *  must merge-pull first instead of blindly overwriting it — the old
 *  last-write-wins upsert silently erased the other session's library. */
const SYNC_BASE_KEY = 'mj-library-sync-base';
function syncBase(userId: string): string {
  try { return JSON.parse(localStorage.getItem(SYNC_BASE_KEY) || '{}')[userId] || ''; }
  catch { return ''; }
}
function setSyncBase(userId: string, updatedAt: string) {
  try {
    const all = JSON.parse(localStorage.getItem(SYNC_BASE_KEY) || '{}');
    all[userId] = updatedAt;
    localStorage.setItem(SYNC_BASE_KEY, JSON.stringify(all));
  } catch { /* private mode: conflict check degrades to merge-pull */ }
}
export function librarySyncConflict(remoteUpdatedAt: string, base: string): boolean {
  if (!remoteUpdatedAt) return false;
  if (!base) return true; // never synced here: remote may hold another session's work
  return Date.parse(remoteUpdatedAt) > Date.parse(base);
}
const stripDataCover = (cover?: string) =>
  !cover || cover.startsWith('data:') || cover.startsWith('blob:') || cover.length > 2048 ? '' : cover;

export async function pushLibrary(merged = false): Promise<{ playlists: number; favorites: number; history: number }> {
  const s = loadSession();
  if (!s?.userId) throw new Error('signed-out');
  if (!merged) {
    const remote = await rest<{ updated_at: string }[]>(
      `/libraries?user_id=eq.${encodeURIComponent(s.userId)}&select=updated_at`).catch(() => []);
    if (loadSession()?.userId !== s.userId) throw new Error('session-changed');
    if (remote[0] && librarySyncConflict(remote[0].updated_at, syncBase(s.userId))) {
      await pullLibrary();
      if (loadSession()?.userId !== s.userId) throw new Error('session-changed');
      return pushLibrary(true);
    }
  }
  const [playlists, favorites, history, events] = await Promise.all([
    cleanupPlaylists(), db.favorites.toArray(),
    db.history.orderBy('at').reverse().limit(200).toArray(),
    db.events.orderBy('at').reverse().limit(300).toArray(),
  ]);
  const taste = buildTaste(events, history, favorites);
  // Local files stay on the device: sync only their metadata, never
  // the embedded cover data URL (it can be hundreds of KB per file).
  const stripLocal = <T extends { track?: { source?: string; cover?: string } }>(rows: T[]): T[] =>
    rows.map((r) => (r.track
      ? { ...r, track: { ...r.track, cover: r.track.source === 'local' ? '' : stripDataCover(r.track.cover) } } : r));
  const syncPlaylists = playlists.map((pl) => ({
    ...pl,
    cover: stripDataCover(pl.cover) || undefined,
    tracks: pl.tracks.map((tr) => ({ ...tr, cover: tr.source === 'local' ? '' : stripDataCover(tr.cover) })),
  }));
  if (loadSession()?.userId !== s.userId) throw new Error('session-changed');
  const stamp = new Date().toISOString();
  const written = await rest<{ user_id: string; updated_at?: string }[]>('/libraries?on_conflict=user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({
      user_id: s.userId,
      playlists: syncPlaylists, favorites: stripLocal(favorites), history: stripLocal(history),
      taste: {
        artists: taste.artists.slice(0, 30), languages: taste.languages,
        searches: taste.searches, strength: taste.strength,
      },
      updated_at: stamp,
    }),
  });
  if (!written?.[0]) throw new Error('library-not-saved');
  setSyncBase(s.userId, written[0].updated_at || stamp);
  clearLibraryPending();
  return { playlists: playlists.length, favorites: favorites.length, history: history.length };
}

export interface SyncStatus { state: 'idle' | 'syncing' | 'ok' | 'error'; at: number; error?: string }
export function syncStatus(): SyncStatus {
  try { return JSON.parse(localStorage.getItem('mj-sync-status') || '') as SyncStatus; }
  catch { return { state: 'idle', at: 0 }; }
}
function setSyncStatus(st: SyncStatus) {
  try { localStorage.setItem('mj-sync-status', JSON.stringify(st)); } catch { /* private mode */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mj-sync', { detail: st }));
}
/* Pending-upload flag: an import made as guest (or a failed upload)
   must not be forgotten. It survives reloads and is flushed on
   sign-in, startup and reconnect until a push actually lands. */
export const libraryPending = () => {
  try { return localStorage.getItem('mj-library-pending') === '1'; } catch { return false; }
};
export const markLibraryPending = () => {
  try { localStorage.setItem('mj-library-pending', '1'); } catch { /* private mode */ }
};
export const clearLibraryPending = () => {
  try { localStorage.removeItem('mj-library-pending'); } catch { /* private mode */ }
};
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight = false; let syncAgain = false;
/** Auto-upload the library to the account. Root cause of "never
 *  uploads": sync was only scheduled on playlist create/import/edit —
 *  favorites, menu adds, backup import and sign-in itself never
 *  triggered it, and failures were swallowed. Now every mutation and
 *  sign-in/startup schedules it, status is visible, errors retry. */
export function scheduleLibrarySync(delayMs = 1200) {
  markLibraryPending();
  if (!loadSession()?.userId) return; // guest: flushed after sign-in
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { void runLibrarySync(); }, delayMs);
}
export async function runLibrarySync(): Promise<boolean> {
  if (!loadSession()?.userId) return false;
  if (syncInFlight) { syncAgain = true; return false; }
  syncInFlight = true; setSyncStatus({ state: 'syncing', at: Date.now() });
  try {
    await pushLibrary();
    setSyncStatus({ state: 'ok', at: Date.now() });
    return true;
  } catch (e) {
    setSyncStatus({ state: 'error', at: Date.now(), error: e instanceof Error ? e.message : 'sync' });
    // One delayed retry (token refresh / network blip), then stop.
    // Session changes are not retryable: the new session syncs itself.
    const msg = e instanceof Error ? e.message : '';
    if (msg !== 'session-changed' && msg !== 'signed-out')
      setTimeout(() => { void runLibrarySync(); }, 8000);
    return false;
  } finally {
    syncInFlight = false;
    if (syncAgain) { syncAgain = false; scheduleLibrarySync(600); }
  }
}
export async function pullLibrary(): Promise<boolean> {
  const s = loadSession();
  if (!s) throw new Error('signed-out');
  const rows = await rest<{ playlists: unknown[]; favorites: { trackId: string }[]; history: { trackId: string }[]; updated_at?: string }[]>(
    `/libraries?user_id=eq.${encodeURIComponent(s.userId)}&select=playlists,favorites,history,updated_at`);
  const row = rows[0];
  if (!row) return false;
  if (loadSession()?.userId !== s.userId) throw new Error('session-changed');
  // Merge by stable uid/sourceKey/name+overlap, union by track id.
  // The old lookup used
  // db.playlists.where('name') — `name` is not an index, so it always
  // failed and every pull duplicated the whole library.
  await mergeRemotePlaylists((row.playlists || []) as never[]);
  await db.transaction('rw', db.favorites, db.history, async () => {
    for (const f of row.favorites || []) await db.favorites.put(f as never);
    for (const h of row.history || []) await db.history.put(h as never);
  });
  if (row.updated_at) setSyncBase(s.userId, row.updated_at);
  return true;
}

/* ---------- app config / announcement (public read, admin write) ---------- */
export async function fetchAppConfig(): Promise<AppConfig | null> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return null;
  try {
    const res = await fetchWithTimeout(`${cfg.url}/rest/v1/app_config?id=eq.1&select=announcement,flags`, {
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` },
    }, 10_000);
    if (!res.ok) return null;
    const rows = await res.json() as { announcement?: string; flags?: Record<string, boolean> }[];
    return rows[0] ? { announcement: rows[0].announcement || '', flags: rows[0].flags || {} } : null;
  } catch { return null; }
}

/* ---------- admin (RLS: role='admin' only) ---------- */
export interface AdminDevice {
  deviceType: DeviceType; model: string; os: string; browser: string; lastSeenAt: string;
  ipCountry: string; platform: string;
}
export interface AdminUser extends AccountProfile {
  createdAt: string; playlistCount: number; favoriteCount: number; historyCount: number; tasteStrength: number;
  devices: AdminDevice[];
  /** Most recent platform use across profile + devices. */
  lastUseAt: string;
}
export async function adminListUsers(): Promise<AdminUser[]> {
  const profiles = await rest<(ProfileRow & { created_at: string })[]>('/profiles?select=*&order=created_at.desc&limit=200');
  const libs = await rest<{ user_id: string; playlists: unknown[]; favorites: unknown[]; history: unknown[]; taste: { strength?: number } }[]>(
    '/libraries?select=user_id,playlists,favorites,history,taste&limit=200').catch(() => []);
  // Devices are Admin-only by RLS (user_devices_admin_read). If the
  // migration has not run yet this returns [] instead of breaking Admin.
  type DeviceRow = { user_id: string; device_type: DeviceType; model: string; os: string; browser: string; last_seen_at: string; ip_country?: string; platform?: string };
  const devices = await rest<DeviceRow[]>(
    '/user_devices?select=user_id,device_type,model,os,browser,last_seen_at,ip_country,platform&order=last_seen_at.desc&limit=500')
    .catch(() => rest<DeviceRow[]>('/user_devices?select=user_id,device_type,model,os,browser,last_seen_at&order=last_seen_at.desc&limit=500').catch(() => []));
  const byId = new Map(libs.map((l) => [l.user_id, l]));
  const devicesById = new Map<string, AdminDevice[]>();
  for (const d of devices) {
    const list = devicesById.get(d.user_id) || [];
    list.push({ deviceType: d.device_type, model: d.model || '', os: d.os || '', browser: d.browser || '', lastSeenAt: d.last_seen_at || '', ipCountry: d.ip_country || '', platform: d.platform || '' });
    devicesById.set(d.user_id, list);
  }
  return profiles.map((p) => {
    const lib = byId.get(p.id);
    const prof = toProfile(p);
    const devs = devicesById.get(p.id) || [];
    // IP country / last use: profile row first, newest device as fallback
    // (older rows recorded before the profile columns existed).
    const newest = devs[0];
    return {
      ...prof, createdAt: p.created_at || '',
      ipCountry: prof.ipCountry || newest?.ipCountry || '',
      lastPlatform: prof.lastPlatform || newest?.platform || '',
      lastUseAt: [prof.lastSeenAt || '', ...devs.map((d) => d.lastSeenAt)].sort().pop() || '',
      playlistCount: lib?.playlists?.length || 0,
      favoriteCount: lib?.favorites?.length || 0,
      historyCount: lib?.history?.length || 0,
      tasteStrength: Math.round(lib?.taste?.strength || 0),
      devices: devs,
    };
  });
}
export async function adminSetRole(userId: string, role: 'user' | 'admin') {
  const rows = await rest<ProfileRow[]>(`/profiles?id=eq.${encodeURIComponent(userId)}&select=id,role`,
    { method: 'PATCH', body: JSON.stringify({ role }) });
  // PostgREST returns 200 with [] when RLS filters the row out — a
  // silent no-op must surface as an error, never as success.
  if (!rows[0] || rows[0].role !== role) throw new Error('role-not-applied');
}
export async function adminSetBanned(userId: string, banned: boolean, reason = '') {
  const rows = await rest<(ProfileRow & { banned_at?: string | null })[]>(
    `/profiles?id=eq.${encodeURIComponent(userId)}&select=id,banned,ban_reason,banned_at`,
    { method: 'PATCH',
      body: JSON.stringify({ banned, ban_reason: banned ? reason.slice(0, 200) : '', banned_at: banned ? new Date().toISOString() : null }) });
  if (!rows[0] || !!rows[0].banned !== banned) throw new Error('ban-not-applied');
  return rows[0];
}
export async function adminSaveConfig(cfg: AppConfig) {
  await rest('/app_config?on_conflict=id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ id: 1, announcement: cfg.announcement.slice(0, 280), flags: cfg.flags, updated_at: new Date().toISOString() }),
  });
}

/* ---------- signed-in device (Admin-visible only) ---------- */
let lastDeviceRecordAt = 0;
let deviceRecordInFlight = false;
/** Record this browser as a signed-in device: type/model/OS/browser/
 *  last-seen. RLS: own-row insert/update, Admin-only select — users
 *  cannot read device rows back. Throttled; failures are silent (the
 *  table may not exist until the migration runs) and never block use. */
export function currentPlatform(): string {
  try {
    if (isNativeApp()) return 'Android app';
    if (window.matchMedia?.('(display-mode: standalone)').matches
      || (navigator as { standalone?: boolean }).standalone) return 'PWA';
  } catch { /* web */ }
  return 'Web';
}
export async function recordMyDevice(force = false): Promise<boolean> {
  const s = loadSession();
  if (!s?.userId || deviceRecordInFlight) return false;
  if (!force && Date.now() - lastDeviceRecordAt < 5 * 60_000) return false;
  deviceRecordInFlight = true;
  try {
    const [d, ipCountry] = await Promise.all([
      detectDevice(),
      detectCountryByIp().catch(() => ''),
    ]);
    const now = new Date().toISOString();
    const platform = currentPlatform();
    const base = {
      user_id: s.userId, device_id: d.deviceId, device_type: d.deviceType,
      model: d.model, os: d.os, browser: d.browser, last_seen_at: now,
    };
    const post = (body: Record<string, unknown>) => rest('/user_devices?on_conflict=user_id,device_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(body),
    });
    // New columns first; if the migration has not run yet, fall back to
    // the old payload instead of losing the device record entirely.
    await post({ ...base, ip_country: ipCountry || '', platform }).catch(() => post(base));
    // Mirror onto the profile so Admin sees IP country + last platform
    // use even before/without a device row. Silent if columns missing.
    await rest(`/profiles?id=eq.${encodeURIComponent(s.userId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ip_country: ipCountry || '', last_seen_at: now, last_platform: platform }),
    }).catch(() => null);
    lastDeviceRecordAt = Date.now();
    return true;
  } catch {
    return false;
  } finally {
    deviceRecordInFlight = false;
  }
}

/* ---------- secure account deletion ----------
   Two-step proof, no service_role anywhere near the client:
   1. requestAccountDeletion() creates a 30-minute request row (RPC)
      and asks Supabase Auth to email a single-use, expiring
      confirmation (magic) link to the account address. Works for
      email/password and Google accounts alike — the link goes to
      the account email either way.
   2. Clicking the link creates a FRESH session (JWT iat after the
      request). The app then shows the final confirm screen and
      deleteMyAccount() calls the security-definer RPC, which
      re-checks the fresh-session proof server-side before deleting
      the auth user (cascading profile/library/devices/collab) and
      the avatar files. A stolen old session cannot pass step 2. */
const DELETE_INTENT_KEY = 'mj-delete-account';
export interface DeleteIntent { email: string; requestedAt: number; expiresAt: number }
export function deleteIntent(): DeleteIntent | null {
  try {
    const v = JSON.parse(localStorage.getItem(DELETE_INTENT_KEY) || 'null') as DeleteIntent | null;
    if (!v?.email || !v.expiresAt || v.expiresAt < Date.now()) {
      if (v) localStorage.removeItem(DELETE_INTENT_KEY);
      return null;
    }
    return v;
  } catch { return null; }
}
export function clearDeleteIntent() {
  try { localStorage.removeItem(DELETE_INTENT_KEY); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent('mj-account'));
}
/** When this session was issued (JWT iat, ms) — the fresh-session proof. */
export function sessionIssuedAt(): number {
  const s = loadSession();
  if (!s) return 0;
  const iat = Number(decodeJwtPayload(s.accessToken).iat || 0);
  return iat > 0 ? iat * 1000 : 0;
}
/** True when the emailed confirmation link has been clicked: a live
 *  intent, the same account signed in, and a session issued after
 *  the request was made. */
export function deletionReadyToConfirm(): DeleteIntent | null {
  const intent = deleteIntent();
  const s = loadSession();
  if (!intent || !s?.userId) return null;
  if (s.email.toLowerCase() !== intent.email.toLowerCase()) return null;
  if (sessionIssuedAt() <= intent.requestedAt) return null;
  return intent;
}

export async function requestAccountDeletion(): Promise<DeleteIntent> {
  const s = loadSession();
  if (!s?.userId || !s.email) throw new Error('signed-out');
  // Server-side 30-minute window first (RPC, security definer).
  const expires = await rest<string>('/rpc/request_account_deletion', {
    method: 'POST', body: JSON.stringify({}),
  });
  const intent: DeleteIntent = {
    email: s.email,
    requestedAt: Date.now(),
    expiresAt: expires ? Date.parse(expires) : Date.now() + 30 * 60_000,
  };
  try { localStorage.setItem(DELETE_INTENT_KEY, JSON.stringify(intent)); } catch { /* private mode */ }
  // Email the single-use confirmation LINK. The Magic Link template
  // is link-only (docs/supabase-magic-link-deletion-template.html):
  // no code is shown or required. create_user:false — this must
  // never create an account, only confirm the existing one.
  // No PKCE here: the verifier would tie the link to this browser,
  // and email links are often opened on another device. Implicit
  // hash tokens work anywhere; the RPC fresh-session proof guards it.
  const redirect = `${location.origin}${location.pathname}?delete-account=1`;
  const body: Record<string, unknown> = {
    email: s.email, create_user: false,
    options: { email_redirect_to: redirect },
  };
  await authFetch('/otp', body);
  window.dispatchEvent(new CustomEvent('mj-account'));
  return intent;
}

export async function deleteMyAccount(): Promise<void> {
  if (!deletionReadyToConfirm()) throw new Error('deletion-confirmation-required');
  await rest('/rpc/delete_my_account', { method: 'POST', body: JSON.stringify({}) });
  // Account is gone server-side. Sign out locally and clear the
  // synced local copies so they cannot resurrect on a future sign-in.
  // Downloads and imported local files stay on the device (they were
  // never synced); preferences stay too.
  clearDeleteIntent();
  clearLibraryPending();
  saveSession(null);
  try {
    localStorage.removeItem('mj-profile');
    localStorage.removeItem('mj-sync-status');
    localStorage.removeItem('mj-collab-local-v1');
  } catch { /* private mode */ }
  await db.transaction('rw', db.playlists, db.favorites, db.history, db.events, async () => {
    await db.playlists.clear();
    await db.favorites.clear();
    await db.history.clear();
    await db.events.clear();
  }).catch(() => {});
  window.dispatchEvent(new CustomEvent('mj-account'));
}
