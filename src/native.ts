import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';

/** True inside the Android APK (Capacitor), false on the web/PWA. */
export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

/**
 * Base for MJ Music's own serverless API. On the web it is same-origin;
 * inside the APK there is no server, so call the production deployment.
 */
export const apiBase = (): string =>
  isNativeApp() ? 'https://mj-music-zeta.vercel.app' : '';

/* Google sign-in must leave the WebView (Google blocks OAuth in
   embedded WebViews): the MjAuth native plugin (MainActivity.java)
   opens the Supabase authorize URL in a Chrome Custom Tab — falling
   back to the system browser — and Supabase redirects back into the
   app via app.mjmusic.android://auth-callback. */
interface MjAuthPlugin {
  open(options: { url: string }): Promise<{ opened: boolean; customTab?: boolean }>;
}
const MjAuth = registerPlugin<MjAuthPlugin>('MjAuth');

/** Open the OAuth authorize URL outside the WebView. Throws
 *  'auth-browser-unavailable' on an old APK shell without the plugin
 *  (e.g. a web-bundle OTA on a pre-plugin build) instead of stranding
 *  the user on Google's WebView block page. */
export async function openAuthTab(url: string): Promise<void> {
  if (!isNativeApp() || !Capacitor.isPluginAvailable('MjAuth'))
    throw new Error('auth-browser-unavailable');
  await MjAuth.open({ url });
}

let authCallbackStarted = false;

/** Route deep links into the auth handler: appUrlOpen for the warm
 *  return from the Custom Tab, getLaunchUrl for a cold start straight
 *  from the redirect. The handler itself validates the exact auth
 *  callback URL and dedupes a code delivered twice. No-op on web. */
export function initNativeAuthCallback(handler: (url: string) => void): void {
  if (authCallbackStarted || !isNativeApp()) return;
  authCallbackStarted = true;
  CapacitorApp.addListener('appUrlOpen', ({ url }) => {
    if (url) handler(url);
  }).catch(() => {});
  CapacitorApp.getLaunchUrl()
    .then((r) => { if (r?.url) handler(r.url); })
    .catch(() => {});
}

let started = false;

/** Native shell wiring: Android back button + status bar. No-op on web. */
export function initNative(): void {
  if (started || !isNativeApp()) return;
  started = true;
  document.documentElement.classList.add('native-app');
  // Route the hardware back button through the same history stack the
  // in-app navigation uses; exit only when there is nothing to pop.
  CapacitorApp.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack || window.history.length > 1) window.history.back();
    else CapacitorApp.exitApp();
  }).catch(() => {});
  StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  StatusBar.setBackgroundColor({ color: '#000000' }).catch(() => {});
}
