import { registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { isNativeApp } from '../native';
import type { LaunchIntent } from '../pwa';

/** Android-exclusive entry points: launcher app shortcuts
 *  (Search / Library / Downloads, res/xml/shortcuts.xml) and the
 *  system share target (SEND text/plain). MainActivity captures the
 *  intent natively; this drains it on launch and on every resume
 *  (singleTask: a shortcut tapped while running arrives via
 *  onNewIntent, then the app-state change fires here). */

interface MjNativePlugin {
  /** Consume-once: returns {} when nothing is pending. */
  getLaunchIntent(): Promise<{ tab?: string; text?: string }>;
}
const plugin = registerPlugin<MjNativePlugin>('MjNative');

const TABS = ['listen', 'browse', 'radio', 'library', 'search', 'downloads', 'local', 'import'] as const;

/** Pure mapping from the native payload to the app's launch intent.
 *  Shared text with a link goes to playlist import (same as the PWA
 *  share target); plain shared text becomes a search. */
export function nativeIntentToLaunch(raw: { tab?: string; text?: string } | null | undefined): LaunchIntent | null {
  if (!raw) return null;
  const text = String(raw.text || '').trim().slice(0, 2000);
  if (text) {
    const link = text.match(/https?:\/\/\S+/)?.[0];
    if (link) return { tab: 'import', sharedUrl: link, sharedText: text };
    return { tab: 'search', search: text };
  }
  const tab = String(raw.tab || '');
  if ((TABS as readonly string[]).includes(tab)) return { tab: tab as LaunchIntent['tab'] };
  return null;
}

export async function consumeNativeIntent(): Promise<LaunchIntent | null> {
  if (!isNativeApp()) return null;
  try { return nativeIntentToLaunch(await plugin.getLaunchIntent()); }
  catch { return null; }
}

/** Drain now + on resume/foreground. Returns an unsubscribe fn. */
export function startNativeIntents(handler: (intent: LaunchIntent) => void): () => void {
  if (!isNativeApp()) return () => {};
  let alive = true;
  const drain = () => {
    void consumeNativeIntent().then((intent) => {
      if (alive && intent) handler(intent);
    });
  };
  drain();
  const stateHandle = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive) drain();
  }).catch(() => null);
  const onVisible = () => { if (document.visibilityState === 'visible') drain(); };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    alive = false;
    document.removeEventListener('visibilitychange', onVisible);
    void stateHandle.then((h) => h?.remove()).catch(() => {});
  };
}
