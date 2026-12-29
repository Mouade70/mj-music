// PWA runtime: install prompt, standalone detection, update prompt,
// app badge, notifications permission, background/periodic sync,
// share-target + file-handler launch params, persistent storage.
// Everything is feature-detected: unsupported browsers just skip it.

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredInstall: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => { try { fn(); } catch { /* noop */ } });

export const onPwaChange = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

export const isStandalone = (): boolean =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  window.matchMedia?.('(display-mode: window-controls-overlay)').matches ||
  window.matchMedia?.('(display-mode: fullscreen)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;

export const canInstall = () => !!deferredInstall && !isStandalone();

export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredInstall) return 'unavailable';
  const evt = deferredInstall;
  deferredInstall = null;
  emit();
  try {
    await evt.prompt();
    const choice = await evt.userChoice;
    if (choice.outcome === 'accepted') localStorage.setItem('mj-installed', '1');
    return choice.outcome;
  } catch { return 'dismissed'; }
}

export const wasInstalled = () =>
  isStandalone() || localStorage.getItem('mj-installed') === '1';

/* ---------- update prompt ---------- */
let updateReady = false;
let updateApplying = false;
let applyUpdateFn: (() => void) | null = null;
export const isUpdateReady = () => updateReady;
export const isUpdateApplying = () => updateApplying;
export function setUpdateReady(apply: () => void) {
  updateReady = true;
  applyUpdateFn = apply;
  emit();
}
export function applyUpdate() {
  if (updateApplying) return;
  updateApplying = true;
  emit();
  try { applyUpdateFn?.(); } catch { /* fall through to reload */ }
  // Hard fallback: if SKIP_WAITING produced no controllerchange
  // (worker already active/redundant, or message lost), reload
  // anyway so the button can never appear to do nothing.
  setTimeout(() => window.location.reload(), 2500);
}

/* ---------- badge ---------- */
export function setBadge(count: number) {
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (count > 0) void nav.setAppBadge?.(count);
    else void nav.clearAppBadge?.();
  } catch { /* unsupported */ }
}

/* ---------- notifications ---------- */
export const notificationPermission = (): NotificationPermission | 'unsupported' =>
  'Notification' in window ? Notification.permission : 'unsupported';

export async function requestNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    emit();
    return result;
  } catch { return Notification.permission; }
}

export async function showLocalNotification(title: string, body: string) {
  if (notificationPermission() !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (reg) {
      await reg.showNotification(title, {
        body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
        tag: 'mj-music', data: { url: '/' },
      });
      return;
    }
  } catch { /* fall through */ }
  try { new Notification(title, { body, icon: '/icons/icon-192.png' }); } catch { /* noop */ }
}

/* ---------- background / periodic sync ---------- */
export async function registerBackgroundSync(tag = 'mj-library-sync') {
  try {
    const reg = await navigator.serviceWorker?.ready as
      (ServiceWorkerRegistration & { sync?: { register: (t: string) => Promise<void> } }) | undefined;
    await reg?.sync?.register(tag);
  } catch { /* unsupported / no permission */ }
}

export async function registerPeriodicSync() {
  try {
    const reg = await navigator.serviceWorker?.ready as
      (ServiceWorkerRegistration & {
        periodicSync?: { register: (t: string, o: object) => Promise<void> };
      }) | undefined;
    await reg?.periodicSync?.register('mj-daily-refresh', { minInterval: 24 * 60 * 60 * 1000 });
  } catch { /* needs installed PWA + permission */ }
}

/* ---------- persistent storage (protect downloads/library) ---------- */
export async function requestPersistentStorage() {
  try { await navigator.storage?.persist?.(); } catch { /* noop */ }
}

/* ---------- share target / shortcuts / file handler params ---------- */
export interface LaunchIntent {
  tab?: 'listen' | 'browse' | 'radio' | 'library' | 'search' | 'downloads' | 'local' | 'import';
  search?: string;
  sharedUrl?: string;
  sharedText?: string;
}

export function consumeLaunchIntent(): LaunchIntent | null {
  try {
    const url = new URL(window.location.href);
    const p = url.searchParams;
    const intent: LaunchIntent = {};
    const tab = p.get('tab');
    if (tab && ['listen', 'browse', 'radio', 'library', 'search', 'downloads', 'local', 'import'].includes(tab))
      intent.tab = tab as LaunchIntent['tab'];
    const q = p.get('q');
    if (q) { intent.search = q; intent.tab = 'search'; }
    // Web Share Target (GET): title/text/url shared from another app.
    const sharedUrl = p.get('url') || '';
    const sharedText = [p.get('title') || '', p.get('text') || ''].join(' ').trim();
    const linkInText = sharedText.match(/https?:\/\/\S+/)?.[0] || '';
    if (sharedUrl || linkInText) { intent.sharedUrl = sharedUrl || linkInText; intent.tab = 'import'; }
    else if (sharedText) { intent.search = sharedText; intent.tab = 'search'; }
    if (!intent.tab && !intent.search && !intent.sharedUrl) return null;
    // Clean the URL so a reload does not re-trigger the intent.
    ['tab', 'q', 'url', 'text', 'title', 'source'].forEach((k) => p.delete(k));
    history.replaceState(null, '', url.pathname + (p.toString() ? `?${p}` : '') + url.hash);
    return intent;
  } catch { return null; }
}

/** File Handling API: audio files opened with the installed app. */
export function consumeLaunchedFiles(onFiles: (files: File[]) => void) {
  const w = window as Window & {
    launchQueue?: { setConsumer: (cb: (params: { files?: { getFile: () => Promise<File> }[] }) => void) => void };
  };
  try {
    w.launchQueue?.setConsumer(async (params) => {
      const handles = params.files || [];
      if (!handles.length) return;
      const files = await Promise.all(handles.map((h) => h.getFile().catch(() => null)));
      const ok = files.filter((f): f is File => !!f);
      if (ok.length) onFiles(ok);
    });
  } catch { /* unsupported */ }
}

/* ---------- init ---------- */
let started = false;
export function initPwa() {
  if (started) return;
  started = true;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    localStorage.setItem('mj-installed', '1');
    emit();
    void requestPersistentStorage();
    void registerPeriodicSync();
  });
  // Reflect standalone in CSS (hide browser-only hints, safe areas).
  const mark = () => document.documentElement.classList.toggle('is-standalone', isStandalone());
  mark();
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', mark);
  if (isStandalone()) {
    void requestPersistentStorage();
    void registerPeriodicSync();
  }
  // SW asks the page to sync (background sync fired while a client exists).
  navigator.serviceWorker?.addEventListener?.('message', (e) => {
    if ((e.data as { type?: string })?.type === 'mj-sync-request')
      window.dispatchEvent(new CustomEvent('mj-background-sync'));
  });
}
