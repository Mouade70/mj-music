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

export interface SupabaseConfig { url: string; anonKey: string }
export interface AccountProfile {
  id: string; email: string; name: string; country: string;
  avatarUrl: string; role: 'user' | 'admin';
}
export interface AppConfig { announcement: string; flags: Record<string, boolean> }
interface Session { accessToken: string; refreshToken: string; expiresAt: number; userId: string; email: string }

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

async function authFetch(path: string, body: unknown): Promise<Record<string, unknown>> {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  const res = await fetch(`${cfg.url}/auth/v1${path}`, {
    method: 'POST',
    headers: { apikey: cfg.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(data.msg || data.message || data.error_description || res.status));
  return data;
}

function sessionFrom(data: Record<string, unknown>): Session {
  const user = (data.user || {}) as Record<string, unknown>;
  return {
    accessToken: String(data.access_token || ''),
    refreshToken: String(data.refresh_token || ''),
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    userId: String(user.id || ''),
    email: String(user.email || ''),
  };
}

export async function signUp(email: string, password: string, name: string, country: string) {
  const data = await authFetch('/signup', {
    email, password, data: { name, country },
  });
  // With email confirmation on, signup returns no session yet.
  if (data.access_token) { saveSession(sessionFrom(data)); return 'signed-in' as const; }
  return 'confirm-email' as const;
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
  const data = await authFetch('/verify', { type: 'email', email: email.trim(), token });
  if (!data.access_token) throw new Error('invalid-code');
  saveSession(sessionFrom(data));
  return 'signed-in' as const;
}
export async function signIn(email: string, password: string) {
  const data = await authFetch('/token?grant_type=password', { email, password });
  saveSession(sessionFrom(data));
  return 'signed-in' as const;
}
export function signInWithGoogle() {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  const redirect = `${location.origin}${location.pathname}`;
  location.href = `${cfg.url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirect)}`;
}
/** Pick up OAuth tokens from the redirect hash (#access_token=…). */
export function captureOAuthRedirect(): boolean {
  if (!location.hash.includes('access_token=')) return false;
  const p = new URLSearchParams(location.hash.slice(1));
  const accessToken = p.get('access_token') || '';
  if (!accessToken) return false;
  // Decode the JWT payload for sub/email (display only; RLS verifies server-side).
  let userId = '', email = '';
  try {
    const payload = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    userId = payload.sub || ''; email = payload.email || '';
  } catch { /* server will reject a bad token anyway */ }
  saveSession({
    accessToken,
    refreshToken: p.get('refresh_token') || '',
    expiresAt: Date.now() + Number(p.get('expires_in') || 3600) * 1000,
    userId, email,
  });
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}
export async function signOut() {
  const cfg = loadSupabaseConfig(); const s = loadSession();
  if (cfg && s) {
    await fetch(`${cfg.url}/auth/v1/logout`, {
      method: 'POST',
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${s.accessToken}` },
    }).catch(() => {});
  }
  saveSession(null);
}

async function freshToken(): Promise<Session> {
  const s = loadSession();
  if (!s) throw new Error('signed-out');
  if (Date.now() < s.expiresAt - 60_000 || !s.refreshToken) return s;
  const data = await authFetch('/token?grant_type=refresh_token', { refresh_token: s.refreshToken });
  const next = { ...sessionFrom(data), userId: s.userId, email: s.email };
  saveSession(next);
  return next;
}

/** PostgREST call. RLS decides what this token may touch. */
async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  const s = await freshToken();
  const res = await fetch(`${cfg.url}/rest/v1${path}`, {
    ...init,
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${s.accessToken}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(String((data as { message?: string })?.message || res.status));
  return data as T;
}

/* ---------- profile ---------- */
interface ProfileRow { id: string; email: string; name: string; country: string; avatar_url: string; role: string }
const toProfile = (r: ProfileRow): AccountProfile => ({
  id: r.id, email: r.email || '', name: r.name || '', country: r.country || 'global',
  avatarUrl: r.avatar_url || '', role: r.role === 'admin' ? 'admin' : 'user',
});

export async function fetchMyProfile(): Promise<AccountProfile | null> {
  const s = loadSession();
  if (!s) return null;
  const rows = await rest<ProfileRow[]>(`/profiles?id=eq.${s.userId}&select=*`);
  return rows[0] ? toProfile(rows[0]) : null;
}
export async function updateMyProfile(patch: { name?: string; country?: string; avatarUrl?: string }) {
  const s = loadSession();
  if (!s) throw new Error('signed-out');
  const body: Record<string, string> = {};
  if (patch.name !== undefined) body.name = patch.name.slice(0, 40);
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
  const res = await fetch(`${cfg.url}/storage/v1/object/avatars/${path}`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey, Authorization: `Bearer ${s.accessToken}`,
      'Content-Type': file.type, 'x-upsert': 'true',
    },
    body: file,
  });
  if (!res.ok) throw new Error(String(res.status));
  const url = `${cfg.url}/storage/v1/object/public/avatars/${path}?v=${Date.now()}`;
  await updateMyProfile({ avatarUrl: url });
  return url;
}

/* ---------- library + taste sync (only this, nothing else) ---------- */
export async function pushLibrary(): Promise<{ playlists: number; favorites: number; history: number }> {
  const s = loadSession();
  if (!s) throw new Error('signed-out');
  const [playlists, favorites, history, events] = await Promise.all([
    db.playlists.toArray(), db.favorites.toArray(),
    db.history.orderBy('at').reverse().limit(200).toArray(),
    db.events.orderBy('at').reverse().limit(300).toArray(),
  ]);
  const taste = buildTaste(events, history, favorites);
  await rest('/libraries?on_conflict=user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      user_id: s.userId,
      playlists, favorites, history,
      taste: {
        artists: taste.artists.slice(0, 30), languages: taste.languages,
        searches: taste.searches, strength: taste.strength,
      },
      updated_at: new Date().toISOString(),
    }),
  });
  return { playlists: playlists.length, favorites: favorites.length, history: history.length };
}

export async function pullLibrary(): Promise<boolean> {
  const s = loadSession();
  if (!s) throw new Error('signed-out');
  const rows = await rest<{ playlists: unknown[]; favorites: { trackId: string }[]; history: { trackId: string }[] }[]>(
    `/libraries?user_id=eq.${s.userId}&select=playlists,favorites,history`);
  const row = rows[0];
  if (!row) return false;
  await db.transaction('rw', db.playlists, db.favorites, db.history, async () => {
    for (const p of (row.playlists || []) as { name: string; createdAt?: number; tracks?: unknown[] }[]) {
      const existing = await db.playlists.where('name').equals(p.name).first().catch(() => undefined);
      if (!existing) await db.playlists.add({ name: p.name, createdAt: p.createdAt || Date.now(), tracks: (p.tracks || []) as never[] });
    }
    for (const f of row.favorites || []) await db.favorites.put(f as never);
    for (const h of row.history || []) await db.history.put(h as never);
  });
  return true;
}

/* ---------- app config / announcement (public read, admin write) ---------- */
export async function fetchAppConfig(): Promise<AppConfig | null> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/rest/v1/app_config?id=eq.1&select=announcement,flags`, {
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` },
    });
    if (!res.ok) return null;
    const rows = await res.json() as { announcement?: string; flags?: Record<string, boolean> }[];
    return rows[0] ? { announcement: rows[0].announcement || '', flags: rows[0].flags || {} } : null;
  } catch { return null; }
}

/* ---------- admin (RLS: role='admin' only) ---------- */
export interface AdminUser extends AccountProfile {
  createdAt: string; playlistCount: number; favoriteCount: number; historyCount: number; tasteStrength: number;
}
export async function adminListUsers(): Promise<AdminUser[]> {
  const profiles = await rest<(ProfileRow & { created_at: string })[]>('/profiles?select=*&order=created_at.desc&limit=200');
  const libs = await rest<{ user_id: string; playlists: unknown[]; favorites: unknown[]; history: unknown[]; taste: { strength?: number } }[]>(
    '/libraries?select=user_id,playlists,favorites,history,taste&limit=200').catch(() => []);
  const byId = new Map(libs.map((l) => [l.user_id, l]));
  return profiles.map((p) => {
    const lib = byId.get(p.id);
    return {
      ...toProfile(p), createdAt: p.created_at || '',
      playlistCount: lib?.playlists?.length || 0,
      favoriteCount: lib?.favorites?.length || 0,
      historyCount: lib?.history?.length || 0,
      tasteStrength: Math.round(lib?.taste?.strength || 0),
    };
  });
}
export async function adminSetRole(userId: string, role: 'user' | 'admin') {
  await rest(`/profiles?id=eq.${userId}`, { method: 'PATCH', body: JSON.stringify({ role }) });
}
export async function adminSaveConfig(cfg: AppConfig) {
  await rest('/app_config?on_conflict=id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ id: 1, announcement: cfg.announcement.slice(0, 280), flags: cfg.flags, updated_at: new Date().toISOString() }),
  });
}
