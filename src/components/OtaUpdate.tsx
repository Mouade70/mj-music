import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import type { Strings } from '../i18n';
import {
  OTA_CHECK_INTERVAL_MS, checkForOtaUpdate, downloadAndInstallOta,
  getOtaAutoDownload, onOtaInstallStatus, otaAvailable, otaCheckDue,
  type OtaPhase, type OtaRelease,
} from '../engine/ota';

/** In-app OTA banner (Android APK only). Auto-checks GitHub Releases
 *  shortly after launch, every 6h while open, and on foreground
 *  (throttled). With auto-download on (Settings → About, default on)
 *  a newer release downloads, verifies and installs by itself —
 *  Android shows its one confirmation prompt when a silent
 *  self-update is not permitted. With it off, the banner offers the
 *  update and dismissing snoozes that version for a day. */
type Stage = 'idle' | OtaPhase | 'needs-permission' | 'failed';

export function OtaUpdateBanner({ t }: { t: Strings }) {
  const [rel, setRel] = useState<OtaRelease | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [percent, setPercent] = useState(0);
  const [bytes, setBytes] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const busy = useRef(false);
  const autoTried = useRef<string>('');
  const relRef = useRef<OtaRelease | null>(null);
  useEffect(() => { relRef.current = rel; }, [rel]);

  const install = useCallback(async (r: OtaRelease, auto: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setStage('downloading'); setPercent(0);
    setBytes({ done: 0, total: r.size || 0 });
    try {
      const status = await downloadAndInstallOta(r, (p) => {
        setPercent(p.percent);
        setBytes({ done: p.downloaded, total: p.total });
        setStage(p.phase);
      }, { auto });
      if (status === 'needs-permission') setStage('needs-permission');
      else if (status === 'failed') setStage('failed');
      else { setPercent(100); setStage('installing'); }
    } catch {
      setStage('failed');
    } finally {
      busy.current = false;
    }
  }, []);

  const check = useCallback(async () => {
    if (!otaAvailable() || busy.current) return;
    let r: OtaRelease | null = null;
    try { r = await checkForOtaUpdate(); } catch { return; }
    if (!r) return;
    const auto = getOtaAutoDownload();
    if (!auto) {
      try {
        const snooze = JSON.parse(localStorage.getItem('mj-ota-snooze') || '{}');
        if (snooze.version === r.version && Date.now() - (snooze.at || 0) < 86400000) return;
      } catch { /* show it */ }
    }
    setRel(r);
    if (auto && autoTried.current !== r.version) {
      autoTried.current = r.version;
      void install(r, true);
    }
  }, [install]);

  useEffect(() => {
    if (!otaAvailable()) return;
    const timer = setTimeout(() => void check(), 4000); // never compete with first paint / first song
    const interval = setInterval(() => void check(), OTA_CHECK_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && otaCheckDue()) void check();
    };
    const onAutoSetting = (e: Event) => {
      // Turning auto-download on with an update already showing starts it.
      if ((e as CustomEvent<boolean>).detail && relRef.current && !busy.current) {
        autoTried.current = relRef.current.version;
        void install(relRef.current, true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('mj-ota-auto', onAutoSetting);
    let offStatus: (() => void) | undefined;
    void onOtaInstallStatus((status) => {
      if (status === 'installed') setRel(null);
      else if (status === 'failed') setStage('failed');
      else if (status === 'needs-confirmation') setStage('installing');
    }).then((off) => { offStatus = off; }).catch(() => {});
    return () => {
      clearTimeout(timer); clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('mj-ota-auto', onAutoSetting);
      offStatus?.();
    };
  }, [check, install]);

  if (!rel) return null;
  const working = stage === 'downloading' || stage === 'verifying' || stage === 'installing';
  const dismiss = () => {
    try { localStorage.setItem('mj-ota-snooze', JSON.stringify({ version: rel.version, at: Date.now() })); } catch {}
    setRel(null); setStage('idle');
  };
  const mb = (n: number) => (n / 1048576).toFixed(1);
  const small = stage === 'failed' ? t.updateFailed
    : working && bytes.total > 0 ? `${percent}% · ${mb(bytes.done)} / ${mb(bytes.total)} MB`
    : working ? `${percent}%`
    : rel.size > 0 ? `${mb(rel.size)} MB` : rel.apkName;
  return (
    <div className="pwa-banner ota-banner" role="status">
      <span className="pwa-banner-text">
        <strong>{t.updateAvailable} · v{rel.version}</strong>
        <small>{small}</small>
        {working && (
          <span className="ota-progress" role="progressbar" aria-valuemin={0}
            aria-valuemax={100} aria-valuenow={percent} aria-label={t.updateAvailable}>
            <span style={{ width: `${percent}%` }} />
          </span>
        )}
      </span>
      <button type="button" className="btn btn-primary pwa-banner-btn" disabled={working}
        onClick={() => void install(rel, false)}>
        {working ? `${percent}%` : t.updateNow}
      </button>
      {!working && (
        <button type="button" className="icon-btn pwa-banner-x" aria-label={t.later} onClick={dismiss}>
          <Icon name="x" size={16} />
        </button>
      )}
    </div>
  );
}
