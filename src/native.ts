import { Capacitor } from '@capacitor/core';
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
