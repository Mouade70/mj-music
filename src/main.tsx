import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { audio, isIntendedPlaying } from './store';
import { applyUpdate, initPwa, setUpdateReady } from './pwa';
import './styles.css';
import './white-edge.css';
import './admin-info.css';
import { initNative, isNativeApp } from './native';
import { initLowData } from './engine/lowdata';
import { MAINTENANCE_MODE } from './maintenance';
import Maintenance from './Maintenance';
import { ErrorBoundary } from './components/ErrorBoundary';

if (!MAINTENANCE_MODE) {
  initLowData(); // html.mj-low-data / mj-lite before first React paint
  initPwa();
  initNative();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><ErrorBoundary>{MAINTENANCE_MODE ? <Maintenance /> : <App />}</ErrorBoundary></StrictMode>,
);
// Fade the instant shell once React has painted underneath it.
requestAnimationFrame(() => requestAnimationFrame(() => {
  const shell = document.getElementById('mj-shell');
  if (!shell) return;
  shell.style.opacity = '0';
  shell.style.pointerEvents = 'none';
  setTimeout(() => shell.remove(), 300);
}));

if ('serviceWorker' in navigator && !isNativeApp()) {
  let reloading = false;
  const reloadWhenSafe = () => {
    if (reloading) return;
    // Never reload mid-song: a service-worker update used to kill
    // background playback. Apply it when playback stops instead.
    if (isIntendedPlaying() && !audio.paused) {
      audio.addEventListener('pause', reloadWhenSafe, { once: true });
      audio.addEventListener('ended', reloadWhenSafe, { once: true });
      return;
    }
    reloading = true;
    window.location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', reloadWhenSafe);
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
      const offerUpdate = (worker: ServiceWorker) => {
        // Explicit tap = apply NOW (pause first): previously the
        // reload was deferred until the song paused, so the button
        // looked dead. controllerchange reloads; pwa.applyUpdate
        // also hard-reloads after 2.5s if no controllerchange fires
        // (already-active/redundant worker).
        setUpdateReady(() => {
          try { audio.pause(); } catch { /* noop */ }
          const target = reg.waiting || worker;
          target.postMessage({ type: 'SKIP_WAITING' });
          navigator.serviceWorker.addEventListener('controllerchange',
            () => window.location.reload(), { once: true });
        });
        // Nothing playing: apply quietly after a short grace period
        // so users are never stranded on an old build (the white
        // edge fix could not reach the phone this way).
        setTimeout(() => {
          if (!isIntendedPlaying() || audio.paused) applyUpdate();
        }, 4_000);
      };
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller)
            offerUpdate(worker);
        });
      });
      const check = () => { if (!isIntendedPlaying() || audio.paused) reg.update().catch(() => {}); };
      check();
      setInterval(check, 60_000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      window.addEventListener('focus', check);
      window.addEventListener('online', check);
    } catch { /* SW unsupported / dev */ }
  });
}
