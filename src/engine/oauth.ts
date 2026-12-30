// Pure OAuth callback parsing (implicit hash + PKCE code + errors).
// Kept dependency-free so it can be unit-tested with mocked callback URLs.

export type OAuthCallback =
  | { kind: 'session'; accessToken: string; refreshToken: string; expiresIn: number; expiresAt: number | null }
  | { kind: 'code'; code: string }
  | { kind: 'error'; error: string }
  | null;

/** Deep link the Android APK registers for the Google sign-in return.
 *  This exact URL must also be in Supabase Auth → URL Configuration →
 *  Redirect URLs, or Supabase falls back to the Site URL and the code
 *  never reaches the app. */
export const NATIVE_AUTH_REDIRECT = 'https://mj-music-zeta.vercel.app/auth-return.html';
export const NATIVE_AUTH_DEEP_LINK = 'app.mjmusic.android://auth-callback';

/** True only for the APK's own auth deep link (exact scheme/host/path,
 *  no userinfo/port) — other appUrlOpen URLs are not auth callbacks. */
export function isNativeAuthCallback(href: string): boolean {
  let url: URL;
  try { url = new URL(href); } catch { return false; }
  if (url.username || url.password || url.port) return false;
  if (url.protocol === 'app.mjmusic.android:')
    return url.hostname === 'auth-callback'
      && (url.pathname === '' || url.pathname === '/');
  // Verified App Link return (https) — Android opens the app directly;
  // the web bounce page forwards here via the custom scheme otherwise.
  return url.protocol === 'https:'
    && url.hostname === 'mj-music-zeta.vercel.app'
    && url.pathname === '/auth-return.html';
}

/** Supabase authorize URL for Google. PKCE challenge included when the
 *  caller could create one (always on native; web keeps its implicit
 *  fallback for browsers without WebCrypto). */
export function buildGoogleAuthorizeUrl(
  supabaseUrl: string, redirectTo: string, codeChallenge?: string,
): string {
  const params = new URLSearchParams({ provider: 'google', redirect_to: redirectTo });
  if (codeChallenge) {
    params.set('code_challenge', codeChallenge);
    params.set('code_challenge_method', 's256');
  }
  return `${supabaseUrl.replace(/\/$/, '')}/auth/v1/authorize?${params.toString()}`;
}

const AUTH_PARAMS = [
  'access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type',
  'provider_token', 'provider_refresh_token', 'code', 'state',
  'error', 'error_code', 'error_description', 'delete-account',
];

export function parseOAuthCallback(href: string): OAuthCallback {
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const query = url.searchParams;
  const get = (k: string) => hash.get(k) || query.get(k) || '';

  const error = get('error_description') || get('error');
  if (error) return { kind: 'error', error: decodeURIComponent(error.replace(/\+/g, ' ')) };

  const accessToken = get('access_token');
  if (accessToken) {
    const expiresAtRaw = Number(get('expires_at') || 0);
    return {
      kind: 'session',
      accessToken,
      refreshToken: get('refresh_token'),
      expiresIn: Number(get('expires_in') || 3600),
      expiresAt: expiresAtRaw > 0 ? expiresAtRaw * 1000 : null,
    };
  }
  const code = get('code');
  if (code) return { kind: 'code', code };
  return null;
}

/** URL with every auth param stripped (tokens must not linger in history). */
export function cleanCallbackUrl(href: string): string {
  const url = new URL(href);
  for (const k of AUTH_PARAMS) url.searchParams.delete(k);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  for (const k of AUTH_PARAMS) hash.delete(k);
  const rest = hash.toString();
  url.hash = rest ? `#${rest}` : '';
  return url.pathname + url.search + url.hash;
}

export function decodeJwtPayload(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1] || '';
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch { return {}; }
}
