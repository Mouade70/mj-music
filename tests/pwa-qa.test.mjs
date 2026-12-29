import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('manifest is a real installable app manifest', () => {
  const cfg = read('vite.config.ts');
  for (const needle of [
    "display: 'standalone'", 'window-controls-overlay', 'share_target',
    'file_handlers', 'launch_handler', 'shortcuts',
    'maskable', "start_url: '/?source=pwa'", 'manifest-v5.webmanifest',
  ]) assert.ok(cfg.includes(needle), needle);
});

test('custom SW: offline shell, sync, notifications, no mid-song kill', () => {
  const sw = read('src/sw.ts');
  for (const needle of [
    "req.mode === 'navigate'", '/index.html', "addEventListener('sync'",
    "addEventListener('periodicsync'", "addEventListener('notificationclick'",
    "addEventListener('push'", 'SKIP_WAITING', 'navigationPreload',
  ]) assert.ok(sw.includes(needle), needle);
  // install must not skipWaiting unconditionally
  const install = sw.slice(sw.indexOf("addEventListener('install'"), sw.indexOf("addEventListener('activate'"));
  assert.ok(!install.includes('skipWaiting()'), 'install waits for page');
});

test('pwa runtime: install, badge, notifications, share/file launch', () => {
  const pwa = read('src/pwa.ts');
  for (const needle of [
    'beforeinstallprompt', 'appinstalled', 'setAppBadge',
    'requestPermission', 'registerBackgroundSync', 'periodicSync',
    'consumeLaunchIntent', 'launchQueue', 'isStandalone', 'persist',
  ]) assert.ok(pwa.includes(needle), needle);
});

test('index.html standalone meta + splash', () => {
  const html = read('index.html');
  for (const needle of [
    'mobile-web-app-capable', 'apple-mobile-web-app-capable',
    'black-translucent', 'apple-touch-startup-image', 'viewport-fit=cover',
  ]) assert.ok(html.includes(needle), needle);
});

test('overflow + motion layer present, reduced motion respected', () => {
  const css = read('src/styles.css');
  for (const needle of [
    'overflow-x:clip', '.chip{max-width:min(100%,340px)',
    'page-transition', 'prefers-reduced-motion', '.pwa-banner',
    'window-controls-overlay', 'is-standalone',
  ]) assert.ok(css.includes(needle), needle);
});

test('install/update UI wired in App', () => {
  const app = read('src/App.tsx');
  for (const needle of ['canInstall()', 'promptInstall()', 'isUpdateReady()', 'applyUpdate', 'consumeLaunchIntent()'])
    assert.ok(app.includes(needle), needle);
});
