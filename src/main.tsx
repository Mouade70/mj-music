import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { audio, isIntendedPlaying } from './store';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
);

if ('serviceWorker' in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    // Never reload mid-song: a service-worker update used to kill
    // background playback. Apply it when playback stops instead.
    const apply = () => {
      if (isIntendedPlaying() && !audio.paused) {
        audio.addEventListener('pause', apply, { once: true });
        audio.addEventListener('ended', apply, { once: true });
        return;
      }
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };
    apply();
  });
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', {scope: '/', updateViaCache: 'none'});
      const check = () => { if (!isIntendedPlaying() || audio.paused) reg.update().catch(() => {}); };
      check();
      setInterval(check, 60_000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      window.addEventListener('focus', check);
      window.addEventListener('online', check);
    } catch {}
  });
}
