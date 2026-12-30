// Supabase account + cloud sync. An account is required: the app gate
// (App.tsx) renders only AuthGate until a session exists. Library data
// itself stays local-first and syncs to the signed-in account.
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
//   same public values pasted in Settings (localStorage), else the
//   built-in MJ Music project below.

import { db } from '../db';
import { buildTaste } from './recommend';
import { cleanupPlaylists, mergeRemotePlaylists } from './playlists';
import {
  parseOAuthCallback, cleanCallbackUrl, decodeJwtPayload,
  buildGoogleAuthorizeUrl, isNativeAuthCallback, NATIVE_AUTH_REDIRECT,
} from './oauth';
import { detectDevice, type DeviceType } from './device';
import { detectIpCountryCode } from './profile';
import { isNativeApp, openAuthTab } from '../native';
import { fetchWithTimeout, withTimeout, isTimeoutError } from './timeout';

export interface SupabaseConfig { url: string; anonKey: string }
export interface AccountProfile {
  id: string; email: string; name: string; country: string;
  avatarUrl: string; role: 'user' | 'admin'; banned?: boolean; banReason?: string;
  /** Country code from the visitor IP (never the IP itself). */
  ipCountry?: string; lastSeenAt?: string; lastPlatform?: string;
}
export interface AppConfig { announcement: string; flags: Record<string, boolean> }
interface Session { accessToken: string; refreshToken: string; expiresAt: number; userId: string; email: string; name?: string; avatarUrl?: string; country?: string }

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
  const next = s ? JSON.stringify(s) : null;
  let prev: string | null = null;
  try { prev = localStorage.getItem(SESSION_KEY); } catch { /* storage unavailable */ }
  if (next) localStorage.setItem(SESSION_KEY, next);
  else localStorage.removeItem(SESSION_KEY);
  // Dispatch ONLY on a real change. fetchMyProfile() re-saves the
  // (usually identical) session on every call; dispatching then made
  // every mj-account listener restart its refresh DURING the current
  // one — AccountPanel's race guard saw its own refresh as stale,
  // returned early, and Admin sat on "Loading…" forever while the
  // loop hammered /auth/v1/user + /profiles.
  if (prev !== next) window.dispatchEvent(new CustomEvent('mj-account'));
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
  // fetchWithTimeout bounds headers only; a hung body must not hang auth.
  const data = await withTimeout(res.json(), 15_000).catch(() => ({})) as Record<string, unknown>;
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
    country: String(meta.country || ''),
  };
}

/** Every successful auth entry (signup, code verify, sign-in, reset,
 *  Google return) ensures the profile row exists and records this
 *  device/IP-country/platform for Admin — in the background, never
 *  blocking the sign-in UI. Previously recording depended only on
 *  App's mount/focus listener racing profile creation, so new
 *  accounts routinely showed blank IP/device/last-use in Admin. */
function afterAuth() {
  void (async () => {
    await fetchMyProfile().catch(() => null);
    await recordMyDevice(true).catch(() => false);
  })();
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
  if (outcome === 'signed-in') { saveSession(sessionFrom(data)); afterAuth(); }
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
      if (data.access_token) { saveSession(sessionFrom(data)); afterAuth(); return 'signed-in' as const; }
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
  afterAuth();
  return 'signed-in' as const;
}
export async function signIn(email: string, password: string) {
  const data = await authFetch('/token?grant_type=password', { email, password });
  saveSession(sessionFrom(data));
  afterAuth();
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
 *  verifier kept on this device.
 *  - Web: full-page redirect back to this origin (implicit hash fallback
 *    only if WebCrypto is unavailable).
 *  - APK: Google blocks OAuth inside embedded WebViews, so the authorize
 *    URL opens in a Chrome Custom Tab (system browser fallback) with
 *    redirect_to=app.mjmusic.android://auth-callback; Android routes that
 *    deep link back into the app (manifest intent filter + Capacitor
 *    appUrlOpen/getLaunchUrl) and handleAuthCallbackUrl exchanges the
 *    code. PKCE is mandatory here — tokens must never travel in a deep
 *    link another app could claim. The redirect URL must be allow-listed
 *    in Supabase Auth → URL Configuration → Redirect URLs. */
export async function signInWithGoogle(): Promise<'native' | 'web'> {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  try { sessionStorage.removeItem(AUTH_ERROR_KEY); } catch { /* ignore */ }
  const native = isNativeApp();
  const redirect = native ? NATIVE_AUTH_REDIRECT : `${location.origin}${location.pathname}`;
  let verifier = '';
  let challenge = '';
  try {
    verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    challenge = base64Url(new Uint8Array(digest));
  } catch {
    if (native) throw new Error('auth-browser-unavailable');
    /* web implicit fallback: tokens arrive in the hash */
  }
  if (verifier) localStorage.setItem(VERIFIER_KEY, verifier);
  const url = buildGoogleAuthorizeUrl(cfg.url, redirect, challenge || undefined);
  if (native) {
    try {
      await openAuthTab(url);
    } catch (e) {
      // No Custom Tab could open: the stored verifier is useless now.
      if (verifier && localStorage.getItem(VERIFIER_KEY) === verifier)
        localStorage.removeItem(VERIFIER_KEY);
      throw e;
    }
    return 'native';
  }
  location.href = url;
  return 'web';
}

export type OAuthResult = 'signed-in' | 'error' | 'none';

/* A code can be delivered twice (getLaunchUrl + appUrlOpen on cold
   start, or a re-tap of the same link). Auth codes are single-use, so
   concurrent/duplicate deliveries share one exchange — a second
   exchange would fail and must not overwrite the success with an
   error. Failed exchanges are forgotten so a re-delivered link can
   retry after a network blip. */
const oauthExchanges = new Map<string, Promise<OAuthResult>>();

function recordAuthError(message: string) {
  try { sessionStorage.setItem(AUTH_ERROR_KEY, message); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('mj-account'));
}
export const clearLastAuthError = () => {
  try { sessionStorage.removeItem(AUTH_ERROR_KEY); } catch { /* ignore */ }
};

/** Shared OAuth return handling for the web redirect and the APK deep
 *  link. `clean` strips auth params from the visible URL (web only —
 *  a custom-scheme deep link is never the document URL). */
async function completeOAuthCallback(href: string, native: boolean, clean: () => void): Promise<OAuthResult> {
  const cb = parseOAuthCallback(href);
  if (!cb) return 'none';
  if (cb.kind === 'error') {
    clean();
    recordAuthError(cb.error);
    return 'error';
  }
  if (native && cb.kind !== 'code') {
    // Implicit tokens in a deep link are a session-fixation vector:
    // any app can fire our scheme. Native sign-in is PKCE-code only.
    recordAuthError('oauth-failed');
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
      // Only clear the verifier this exchange used — a newer sign-in
      // attempt may already have stored its own.
      if (localStorage.getItem(VERIFIER_KEY) === verifier)
        localStorage.removeItem(VERIFIER_KEY);
    } else {
      const payload = decodeJwtPayload(cb.accessToken);
      const meta = (payload.user_metadata || {}) as Record<string, unknown>;
      saveSession({
        accessToken: cb.accessToken,
        refreshToken: cb.refreshToken,
        expiresAt: cb.expiresAt ?? Date.now() + cb.expiresIn * 1000,
        userId: String(payload.sub || ''),
        email: String(payload.email || ''),
        name: String(meta.full_name || meta.name || ''),
        avatarUrl: String(meta.avatar_url || meta.picture || ''),
        country: String(meta.country || ''),
      });
      localStorage.removeItem(VERIFIER_KEY);
    }
    afterAuth();
    // Deletion link opened on another device/browser has no local
    // intent: rebuild it from the fresh session. The server RPC still
    // verifies the real request row + fresh-session proof.
    try {
      if (new URL(href).searchParams.get('delete-account') === '1') {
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
    /* Profile + library sync for the fresh session, whichever surface
       received the callback (AuthGate also pulls before closing; the
       merge is idempotent and runLibrarySync is single-flight). */
    void (async () => {
      await fetchMyProfile().catch(() => null);
      await pullLibrary().catch(() => false);
      await runLibrarySync().catch(() => false);
    })();
    return 'signed-in';
  } catch (e) {
    clean();
    recordAuthError(e instanceof Error ? e.message : 'oauth-failed');
    return 'error';
  }
}

function dedupedExchange(href: string, run: () => Promise<OAuthResult>): Promise<OAuthResult> {
  const cb = parseOAuthCallback(href);
  if (!cb || cb.kind !== 'code') return run();
  const existing = oauthExchanges.get(cb.code);
  if (existing) return existing;
  const promise = run().then((r) => {
    if (r !== 'signed-in') oauthExchanges.delete(cb.code);
    return r;
  });
  oauthExchanges.set(cb.code, promise);
  return promise;
}

/** Web OAuth return (full-page redirect): PKCE ?code= exchange,
 *  implicit #access_token, or an error. Saves the session and strips
 *  auth params from the URL. */
export async function captureOAuthRedirect(): Promise<OAuthResult> {
  if (!parseOAuthCallback(location.href)) return 'none';
  return dedupedExchange(location.href, () =>
    completeOAuthCallback(location.href, false,
      () => history.replaceState(null, '', cleanCallbackUrl(location.href))));
}

/** APK deep-link return (app.mjmusic.android://auth-callback?code=…),
 *  delivered by Capacitor appUrlOpen / getLaunchUrl. Anything that is
 *  not exactly our auth callback is ignored. */
export async function handleAuthCallbackUrl(href: string): Promise<OAuthResult> {
  if (!isNativeAuthCallback(href)) return 'none';
  return dedupedExchange(href, () => completeOAuthCallback(href, true, () => {}));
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
    if (!locks) return doRefresh();
    try {
      // A lock another tab/context never releases must not hang every
      // authenticated call (Admin included) forever.
      return await withTimeout(locks.request('mj-supabase-refresh', doRefresh), 8_000);
    } catch (e) {
      if (!isTimeoutError(e)) throw e;
      // doRefresh re-checks the stored token before replaying, so
      // running it unlocked (or the queued lock callback running it
      // later) cannot replay a rotated refresh token.
      return doRefresh();
    }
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

/** PostgREST error with code/status attached (message unchanged for
 *  localizeError). Callers need the code to tell a unique-conflict
 *  (23505/409) or a not-yet-migrated column (42703/PGRST204) apart
 *  from a real failure instead of swallowing all three alike. */
function restError(data: unknown, status: number): Error & { code?: string; status?: number } {
  const d = (data || {}) as { message?: string; code?: string };
  const err = new Error(String(d.message || status)) as Error & { code?: string; status?: number };
  err.code = String(d.code || status);
  err.status = status;
  return err;
}
export const restErrorCode = (e: unknown) => String((e as { code?: string })?.code || '');
const isConflict = (e: unknown) =>
  restErrorCode(e) === '23505' || (e as { status?: number })?.status === 409;
const isMissingColumn = (e: unknown) =>
  ['42703', 'PGRST204', 'PGRST200'].includes(restErrorCode(e))
  || /column .* does not exist|Could not find the .* column/i.test(e instanceof Error ? e.message : '');

/** PostgREST call. RLS decides what this token may touch.
 *  timeoutMs bounds headers AND body together (fetchWithTimeout alone
 *  stops at headers — a trickling body hung callers forever). Admin
 *  reads pass short deadlines so one slow query can't stall the page. */
async function rest<T>(path: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  const cfg = loadSupabaseConfig();
  if (!cfg) throw new Error('not-configured');
  const s = await freshToken();
  const call = async (token: string) => {
    const started = Date.now();
    const res = await fetchWithTimeout(`${cfg.url}/rest/v1${path}`, {
      ...init,
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(init.headers || {}),
      },
    }, timeoutMs);
    const data = await withTimeout(res.json(), Math.max(1, timeoutMs - (Date.now() - started)))
      .catch((e) => { if (isTimeoutError(e)) throw e; return null; });
    return { res, data };
  };
  const { res, data } = await call(s.accessToken);
  if (res.status === 401 && loadSession()?.refreshToken && loadSession()?.userId === s.userId) {
    const next = await forceRefresh();
    if (next.userId !== s.userId) throw new Error('session-changed');
    const retry = await call(next.accessToken);
    if (!retry.res.ok) throw restError(retry.data, retry.res.status);
    return retry.data as T;
  }
  if (!res.ok) throw restError(data, res.status);
  return data as T;
}

/* ---------- profile ---------- */
interface ProfileRow { id: string; email: string; name: string; country: string; avatar_url: string; role: string; banned?: boolean; ban_reason?: string; ip_country?: string; last_seen_at?: string | null; last_platform?: string }
const toProfile = (r: ProfileRow): AccountProfile => ({
  id: r.id, email: r.email || '', name: r.name || '', country: r.country || 'global',
  avatarUrl: r.avatar_url || '', role: r.role === 'admin' ? 'admin' : 'user', banned: !!r.banned, banReason: r.ban_reason || '',
  ipCountry: r.ip_country || '', lastSeenAt: r.last_seen_at || '', lastPlatform: r.last_platform || '',
});

/* Last known own profile (in-memory only). Lets Admin/Account paint
 * instantly on revisit while the live fetch runs behind it, instead
 * of a bare "Loading…" until every round-trip lands. Never used for
 * ban verdicts (checkMyBan always reads the live row). */
let profileCache: AccountProfile | null = null;
export function cachedMyProfile(): AccountProfile | null {
  const s = loadSession();
  return s && profileCache && profileCache.id === s.userId ? profileCache : null;
}

export async function fetchMyProfile(): Promise<AccountProfile | null> {
  const initial = loadSession();
  if (!initial) { profileCache = null; return null; }
  let s: Session = initial;
  const cfg = loadSupabaseConfig();
  // Profile row (role/banned — what Admin actually gates on) starts
  // NOW, in parallel with the auth-metadata repair below; they used
  // to run serially, so a slow /auth/v1/user delayed everything.
  const rowsEarly = initial.userId
    ? rest<ProfileRow[]>(`/profiles?id=eq.${initial.userId}&select=*`, {}, 10_000)
    : null;
  rowsEarly?.catch(() => { /* re-awaited below if still applicable */ });
  // Auth user is authoritative for id/email and Google name/photo. This
  // also repairs sessions saved before metadata was stored (avatar was
  // missing, so the UI fell back to initials) and expired-token sessions.
  // Repair-only, so it gets a short cap: the profile row decides role.
  if (cfg) {
    const getUser = async (token: string) => fetchWithTimeout(`${cfg.url}/auth/v1/user`, {
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}` },
    }, 6_000).catch(() => null);
    let res = await getUser(s.accessToken);
    if (res?.status === 401 && s.refreshToken) {
      s = await forceRefresh().catch(() => initial);
      res = await getUser(s.accessToken);
    }
    if (res?.ok) {
      const u = await withTimeout(res.json(), 6_000).catch(() => ({})) as Record<string, unknown>;
      const meta = (u.user_metadata || {}) as Record<string, unknown>;
      s = { ...s, userId: String(u.id || s.userId), email: String(u.email || s.email),
        name: String(meta.full_name || meta.name || s.name || ''),
        avatarUrl: String(meta.avatar_url || meta.picture || s.avatarUrl || ''),
        country: String(meta.country || s.country || '') };
      if (loadSession()?.userId === initial.userId) saveSession(s);
    }
  }
  if (!s?.userId) return null;
  const session = s;
  let rows = rowsEarly && session.userId === initial.userId
    ? await rowsEarly
    : await rest<ProfileRow[]>(`/profiles?id=eq.${session.userId}&select=*`, {}, 10_000);
  if (!rows[0]) {
    // Trigger may have missed (older account): create own row (role=user
    // by RLS; admin role is only ever granted in the dashboard/SQL).
    // Chosen country/name come from the signup metadata in the session,
    // not a hardcoded 'global' the admin then sees forever.
    rows = await rest<ProfileRow[]>('/profiles?on_conflict=id', {
      method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify({ id: session.userId, email: session.email, name: session.name || '', country: session.country || 'global', avatar_url: session.avatarUrl || '' }),
    }).catch(() => []);
    // ignore-duplicates returns [] when the trigger (or a parallel
    // fetchMyProfile) created the row first — that is success, not a
    // missing profile. Re-read instead of returning null (which left
    // new accounts invisible/glitchy until the next reload).
    if (!rows[0])
      rows = await rest<ProfileRow[]>(`/profiles?id=eq.${session.userId}&select=*`).catch(() => []);
  }
  if (!rows[0]) return null;
  const profile = toProfile(rows[0]);
  // Backfill Google photo/name + chosen country into the profile row
  // when empty, without overwriting values the user set themselves.
  const patch: { name?: string; avatarUrl?: string; country?: string } = {};
  if (!profile.name && session.name) patch.name = session.name;
  if (!profile.avatarUrl && session.avatarUrl) patch.avatarUrl = session.avatarUrl;
  if ((!profile.country || profile.country === 'global') && session.country && session.country !== 'global')
    patch.country = session.country;
  if (Object.keys(patch).length) {
    const updated = await updateMyProfile(patch).catch(() => null);
    profileCache = updated
      ? { ...updated, role: profile.role, banned: profile.banned, banReason: profile.banReason }
      : { ...profile, name: patch.name || profile.name, avatarUrl: patch.avatarUrl || profile.avatarUrl, country: patch.country || profile.country };
    return profileCache;
  }
  profileCache = profile;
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
/* Pending-upload flag: an import made while signed out (or a failed
   upload) must not be forgotten. It survives reloads and is flushed
   on sign-in, startup and reconnect until a push actually lands. */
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
  if (!loadSession()?.userId) return; // signed out: flushed after sign-in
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
    }, 6_000);
    if (!res.ok) return null;
    const rows = await withTimeout(res.json(), 6_000) as { announcement?: string; flags?: Record<string, boolean> }[];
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
interface LibraryCounts { playlistCount: number; favoriteCount: number; historyCount: number; tasteStrength: number }
export interface AdminListResult {
  users: AdminUser[];
  /** True when devices and/or library counts timed out or failed —
   *  the user list itself is real, those columns are just missing. */
  partial: boolean; devicesOk: boolean; countsOk: boolean; at: number;
}
/* Last admin list (in-memory only — other users' emails/devices are
 * never persisted to storage). Paints instantly on revisit. */
let adminCache: AdminListResult | null = null;
let adminCacheUser = '';
export function cachedAdminUsers(): AdminListResult | null {
  const s = loadSession();
  return s && adminCache && adminCacheUser === s.userId ? adminCache : null;
}
const isMissingFunction = (e: unknown) =>
  restErrorCode(e) === 'PGRST202' || (e as { status?: number })?.status === 404;

/** Admin user list with hard per-query deadlines and partial results.
 *  Profiles are the only blocking read (10s). Devices (6s) and
 *  library counts (6s) run in parallel and degrade to "partial"
 *  instead of stalling the page — previously all three were awaited
 *  at 20s each with catch-all fallbacks that retried a timed-out
 *  query a second time, so one slow query meant 40-80s of Loading.
 *  Pre-migration fallbacks now trigger ONLY on missing column /
 *  missing RPC, never on timeout or network failure. */
export async function adminListUsersDetailed(
  opts: { profilesMs?: number; devicesMs?: number; countsMs?: number } = {},
): Promise<AdminListResult> {
  const profilesMs = opts.profilesMs ?? 10_000;
  const devicesMs = opts.devicesMs ?? 6_000;
  const countsMs = opts.countsMs ?? 6_000;
  type DeviceRow = { user_id: string; device_type: DeviceType; model: string; os: string; browser: string; last_seen_at: string; ip_country?: string; platform?: string };
  type CountRow = { user_id: string; playlist_count: number; favorite_count: number; history_count: number; taste_strength: number };
  const [profiles, devices, rpc] = await Promise.all([
    rest<(ProfileRow & { created_at: string })[]>(
      '/profiles?select=id,email,name,country,avatar_url,role,banned,ban_reason,ip_country,last_seen_at,last_platform,created_at&order=created_at.desc&limit=200',
      {}, profilesMs)
      .catch((e) => {
        if (!isMissingColumn(e)) throw e;
        return rest<(ProfileRow & { created_at: string })[]>(
          '/profiles?select=id,email,name,country,avatar_url,role,banned,ban_reason,created_at&order=created_at.desc&limit=200',
          {}, profilesMs);
      }),
    // Devices are Admin-only by RLS (user_devices_admin_read).
    // Non-blocking: slow/failed devices = partial list, not a stall.
    rest<DeviceRow[]>(
      '/user_devices?select=user_id,device_type,model,os,browser,last_seen_at,ip_country,platform&order=last_seen_at.desc&limit=1000',
      {}, devicesMs)
      .catch(async (e): Promise<DeviceRow[] | null> => {
        if (!isMissingColumn(e)) return null;
        return rest<DeviceRow[]>(
          '/user_devices?select=user_id,device_type,model,os,browser,last_seen_at&order=last_seen_at.desc&limit=1000',
          {}, devicesMs).catch(() => null);
      }),
    // Library sizes WITHOUT downloading every user's full library
    // JSON: admin_library_counts() RPC (supabase/admin-data-flow.sql)
    // returns one tiny row per user.
    rest<CountRow[]>('/rpc/admin_library_counts', {
      method: 'POST', body: JSON.stringify({}),
    }, countsMs)
      .then((rows) => ({ rows, missing: false }))
      .catch((e) => ({ rows: null as CountRow[] | null, missing: isMissingFunction(e) })),
  ]);
  let counts = new Map<string, LibraryCounts>();
  let countsOk = true;
  if (rpc.rows) {
    counts = new Map(rpc.rows.map((r) => [r.user_id, {
      playlistCount: Number(r.playlist_count) || 0,
      favoriteCount: Number(r.favorite_count) || 0,
      historyCount: Number(r.history_count) || 0,
      tasteStrength: Math.round(Number(r.taste_strength) || 0),
    }]));
  } else if (rpc.missing && profiles.length) {
    // Migration not run yet: heavy fallback, scoped to listed ids and
    // capped — and ONLY here. On timeout/network we go partial
    // instead of piling a megabytes download onto a slow link.
    const ids = profiles.map((p) => p.id);
    const libs = await rest<{ user_id: string; playlists: unknown[]; favorites: unknown[]; history: unknown[]; taste: { strength?: number } }[]>(
      `/libraries?select=user_id,playlists,favorites,history,taste&user_id=in.(${ids.join(',')})`,
      {}, 8_000).catch(() => null);
    countsOk = libs !== null;
    if (libs) counts = new Map(libs.map((l) => [l.user_id, {
      playlistCount: l.playlists?.length || 0,
      favoriteCount: l.favorites?.length || 0,
      historyCount: l.history?.length || 0,
      tasteStrength: Math.round(l.taste?.strength || 0),
    }]));
  } else if (!rpc.missing) countsOk = false;
  const devicesOk = devices !== null;
  const devicesById = new Map<string, AdminDevice[]>();
  for (const d of devices || []) {
    const list = devicesById.get(d.user_id) || [];
    if (list.length >= 5) continue; // newest 5 per user is plenty for Admin
    list.push({ deviceType: d.device_type, model: d.model || '', os: d.os || '', browser: d.browser || '', lastSeenAt: d.last_seen_at || '', ipCountry: d.ip_country || '', platform: d.platform || '' });
    devicesById.set(d.user_id, list);
  }
  const seen = new Set<string>();
  const users = profiles.filter((p) => !seen.has(p.id) && seen.add(p.id)).map((p) => {
    const lib = counts.get(p.id);
    const prof = toProfile(p);
    const devs = devicesById.get(p.id) || [];
    // IP country / last use: profile row first, newest device as fallback
    // (older rows recorded before the profile columns existed).
    const newest = devs.find((d) => d.ipCountry) || devs[0];
    return {
      ...prof, createdAt: p.created_at || '',
      ipCountry: prof.ipCountry || newest?.ipCountry || '',
      lastPlatform: prof.lastPlatform || devs[0]?.platform || '',
      lastUseAt: [prof.lastSeenAt || '', ...devs.map((d) => d.lastSeenAt)].sort().pop() || '',
      playlistCount: lib?.playlistCount || 0,
      favoriteCount: lib?.favoriteCount || 0,
      historyCount: lib?.historyCount || 0,
      tasteStrength: lib?.tasteStrength || 0,
      devices: devs,
    };
  });
  const result: AdminListResult = {
    users, partial: !devicesOk || !countsOk, devicesOk, countsOk, at: Date.now(),
  };
  adminCache = result;
  adminCacheUser = loadSession()?.userId || '';
  return result;
}
export async function adminListUsers(): Promise<AdminUser[]> {
  return (await adminListUsersDetailed()).users;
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
/* Throttle is PER ACCOUNT: the old single global timestamp meant a
   new account signed in on the same browser within 5 minutes of the
   previous one was never recorded at all. */
const deviceRecordedAt = new Map<string, number>();
let deviceRecordInFlight: Promise<boolean> | null = null;
let deviceRecordUser = '';
/** Record this browser as a signed-in device: type/model/OS/browser/
 *  IP country/platform/last-seen. RLS: own-row insert/update,
 *  Admin-only select — users cannot read device rows back.
 *
 *  Why this used to silently record nothing for normal users:
 *  it wrote with an upsert (INSERT ... ON CONFLICT DO UPDATE), which
 *  under RLS also needs a SELECT policy on the table — and
 *  user_devices deliberately has none for non-admins, so every
 *  ordinary user's write was rejected and swallowed. It now does
 *  INSERT first and, on the unique conflict, a plain UPDATE of the
 *  own row: both are allowed by the existing own-row policies, no
 *  migration needed. Failures retry with backoff, an unknown IP
 *  country is omitted (never overwrites a stored code with '' or
 *  'global'), and the throttle timestamp is only set on success. */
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
  if (!s?.userId) return false;
  if (deviceRecordInFlight) {
    // Same account: share the running record (its profile mirror
    // creates the profile row if needed, so a forced caller loses
    // nothing). Another account must not be dropped: wait, then run.
    if (deviceRecordUser === s.userId) return deviceRecordInFlight;
    await deviceRecordInFlight.catch(() => false);
    return recordMyDevice(force);
  }
  if (!force && Date.now() - (deviceRecordedAt.get(s.userId) || 0) < 5 * 60_000) return true;
  deviceRecordUser = s.userId;
  deviceRecordInFlight = doRecordMyDevice(s.userId)
    .finally(() => { deviceRecordInFlight = null; deviceRecordUser = ''; });
  return deviceRecordInFlight;
}
async function doRecordMyDevice(userId: string): Promise<boolean> {
  const stillMe = () => loadSession()?.userId === userId;
  let detected: { d: Awaited<ReturnType<typeof detectDevice>>; ipCountry: string } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, attempt === 1 ? 1500 : 4000));
      if (!stillMe()) return false;
    }
    try {
      if (!detected) {
        const [d, raw] = await Promise.all([
          detectDevice(),
          detectIpCountryCode().catch(() => ''),
        ]);
        // ''/'global'/junk = unknown: omit the field entirely so a
        // stored real code is never overwritten with emptiness.
        const ipCountry = /^[a-z]{2}$/.test(raw) && raw !== 'global' ? raw : '';
        detected = { d, ipCountry };
      }
      if (!stillMe()) return false;
      const { d, ipCountry } = detected;
      const now = new Date().toISOString();
      const platform = currentPlatform();
      const extra = { ...(ipCountry ? { ip_country: ipCountry } : {}), platform };
      const insert = (body: Record<string, unknown>) => rest('/user_devices', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(body),
      });
      const update = (body: Record<string, unknown>) => rest(
        `/user_devices?user_id=eq.${encodeURIComponent(userId)}&device_id=eq.${encodeURIComponent(d.deviceId)}`,
        { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(body) });
      const base = {
        user_id: userId, device_id: d.deviceId, device_type: d.deviceType,
        model: d.model, os: d.os, browser: d.browser, last_seen_at: now,
      };
      const fields = {
        device_type: d.deviceType, model: d.model, os: d.os,
        browser: d.browser, last_seen_at: now,
      };
      let deviceOk = false;
      try {
        await insert({ ...base, ...extra });
        deviceOk = true;
      } catch (e) {
        if (isConflict(e)) {
          // Row exists: plain own-row UPDATE (allowed without SELECT).
          await update({ ...fields, ...extra })
            .catch(async (e2) => { if (isMissingColumn(e2)) await update(fields); else throw e2; });
          deviceOk = true;
        } else if (isMissingColumn(e)) {
          // ip_country/platform migration not run yet: record the rest.
          await insert(base).catch(async (e2) => {
            if (isConflict(e2)) await update(fields); else throw e2;
          });
          deviceOk = true;
        } else throw e;
      }
      // Mirror onto the profile so Admin sees IP country + last
      // platform use even without a device row. Verify a row actually
      // changed: PATCH on a not-yet-created profile returns [] with
      // 200, which used to count as success and throttle the retry.
      let profileOk = false;
      const mirror = () => rest<{ id: string }[]>(
        `/profiles?id=eq.${encodeURIComponent(userId)}&select=id`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...(ipCountry ? { ip_country: ipCountry } : {}),
            last_seen_at: now, last_platform: platform,
          }),
        });
      try {
        let rows = await mirror();
        if (!rows[0] && stillMe()) {
          await fetchMyProfile().catch(() => null); // creates the row
          rows = await mirror();
        }
        profileOk = !!rows[0];
      } catch (e) {
        // Columns not migrated yet: the device row above already
        // carries ip_country/platform and Admin falls back to it.
        if (!isMissingColumn(e) && !deviceOk) throw e;
      }
      if (deviceOk || profileOk) {
        deviceRecordedAt.set(userId, Date.now());
        return true;
      }
    } catch {
      if (!stillMe()) return false;
      // fall through to the next retry; throttle stays unset
    }
  }
  return false;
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
