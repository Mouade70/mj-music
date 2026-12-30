import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '../native';

/** OTA updates for the Android APK: check GitHub Releases, download the
 *  newer APK inside the app (resumable, SHA-256 verified when the
 *  release publishes a digest), then install it through a
 *  PackageInstaller session — silent when Android permits a
 *  self-update, otherwise the one system confirmation prompt.
 *  Web/PWA keeps its service-worker update flow; this is native-only. */

export const OTA_REPO = 'Mouade70/mj-music';
export const OTA_LATEST_URL = `https://api.github.com/repos/${OTA_REPO}/releases/latest`;
/** Re-check cadence while the app stays open. */
export const OTA_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Minimum gap between foreground-triggered checks. */
export const OTA_FOREGROUND_MIN_GAP_MS = 60 * 60 * 1000;

export interface OtaRelease {
  version: string;        // e.g. "4.4.0"
  tag: string;            // e.g. "v4.4.0"
  apkUrl: string;
  apkName: string;
  size: number;
  /** Lowercase hex SHA-256 of the APK, when the release publishes one. */
  sha256?: string;
  notes: string;
  htmlUrl: string;
}

export function parseVersion(v: string): number[] {
  return String(v || '').replace(/^v/i, '').split(/[.\-+]/)
    .map((p) => parseInt(p, 10)).filter((n) => Number.isFinite(n));
}

/** >0 when a is newer than b, <0 when older, 0 when equal. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a); const pb = parseVersion(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

const HEX64 = /^[0-9a-f]{64}$/i;
const cleanDigest = (v: unknown): string | undefined => {
  const s = String(v || '').trim().replace(/^sha-?256[:=]\s*/i, '');
  return HEX64.test(s) ? s.toLowerCase() : undefined;
};

/**
 * Find the APK's SHA-256 in a release. Sources, in order:
 *  1. the GitHub asset `digest` field ("sha256:<hex>"),
 *  2. release notes in sha256sum format ("<hex>  file.apk" or
 *     "SHA256 (file.apk) = <hex>"),
 *  3. a labelled digest in the notes ("SHA-256: <hex>").
 * A bare hex string with no label/filename is never trusted — notes
 * can contain other hashes (commits, other assets).
 */
export function extractSha256(
  notes: string, apkName: string, assetDigest?: unknown,
): string | undefined {
  const fromAsset = cleanDigest(assetDigest);
  if (fromAsset) return fromAsset;
  const body = String(notes || '');
  if (!body) return undefined;
  const name = apkName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`([0-9a-f]{64})\\s+\\*?${name}\\b`, 'i'),
    new RegExp(`sha-?256\\s*\\(\\s*${name}\\s*\\)\\s*=\\s*([0-9a-f]{64})`, 'i'),
    new RegExp(`${name}[^\\n0-9a-f]{0,40}([0-9a-f]{64})`, 'i'),
    /sha-?256[\s*`]*[:=][\s*`]*([0-9a-f]{64})/i,
  ];
  for (const re of patterns) {
    const hit = cleanDigest(body.match(re)?.[1]);
    if (hit) return hit;
  }
  return undefined;
}

/** Pick the installable APK asset from a GitHub release payload. */
export function releaseFromGithub(json: any): OtaRelease | null {
  if (!json || json.draft || json.prerelease) return null;
  const tag = String(json.tag_name || '');
  const version = tag.replace(/^v/i, '');
  if (!parseVersion(version).length) return null;
  const assets = Array.isArray(json.assets) ? json.assets : [];
  const apk = assets.find((a: any) =>
    /\.apk$/i.test(String(a?.name || '')) &&
    /^https:\/\/(github\.com|objects\.githubusercontent\.com)\//.test(String(a?.browser_download_url || '')));
  if (!apk) return null;
  const notes = String(json.body || '').slice(0, 8000);
  return {
    version, tag,
    apkUrl: String(apk.browser_download_url),
    apkName: String(apk.name),
    size: Number(apk.size) || 0,
    sha256: extractSha256(notes, String(apk.name), apk.digest),
    notes: notes.slice(0, 2000),
    htmlUrl: String(json.html_url || ''),
  };
}

/* ---------- auto-download setting (native only, default on) ---------- */
const AUTO_KEY = 'mj-ota-auto';
export function getOtaAutoDownload(): boolean {
  try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch { return true; }
}
export function setOtaAutoDownload(on: boolean): void {
  try { localStorage.setItem(AUTO_KEY, on ? '1' : '0'); } catch { /* private mode */ }
  try { window.dispatchEvent(new CustomEvent('mj-ota-auto', { detail: on })); } catch { /* noop */ }
}

/* ---------- check throttling ---------- */
const LAST_CHECK_KEY = 'mj-ota-last-check';
export function otaCheckDue(now = Date.now(), minGapMs = OTA_FOREGROUND_MIN_GAP_MS): boolean {
  try {
    const last = Number(localStorage.getItem(LAST_CHECK_KEY)) || 0;
    return now - last >= minGapMs;
  } catch { return true; }
}
function markOtaChecked(now = Date.now()): void {
  try { localStorage.setItem(LAST_CHECK_KEY, String(now)); } catch { /* noop */ }
}

export type OtaPhase = 'downloading' | 'verifying' | 'installing';
export interface OtaProgress { percent: number; downloaded: number; total: number; phase: OtaPhase }
export type OtaInstallStatus =
  | 'installing'
  | 'needs-permission'
  | 'needs-confirmation'
  | 'installed'
  | 'failed';

interface MjUpdatePlugin {
  getInfo(): Promise<{ versionName: string; versionCode: number; canInstall: boolean }>;
  downloadAndInstall(opts: {
    url: string; fileName: string; sha256?: string; size?: number; auto?: boolean;
  }): Promise<{ status: OtaInstallStatus }>;
  addListener(event: 'progress', cb: (p: OtaProgress) => void): Promise<{ remove: () => void }>;
  addListener(event: 'installStatus', cb: (p: { status: OtaInstallStatus; message?: string }) => void):
    Promise<{ remove: () => void }>;
}
const plugin = registerPlugin<MjUpdatePlugin>('MjUpdate');

export const otaAvailable = (): boolean => isNativeApp();

export async function currentAppVersion(): Promise<string> {
  try { return (await plugin.getInfo()).versionName || '0.0.0'; }
  catch { return '0.0.0'; }
}

/** Latest GitHub release when it is newer than the installed APK. */
export async function checkForOtaUpdate(fetchFn: typeof fetch = fetch): Promise<OtaRelease | null> {
  if (!otaAvailable()) return null;
  const [current, res] = await Promise.all([
    currentAppVersion(),
    fetchFn(OTA_LATEST_URL, { headers: { Accept: 'application/vnd.github+json' } }),
  ]);
  markOtaChecked();
  if (!res.ok) return null;
  const rel = releaseFromGithub(await res.json());
  if (!rel) return null;
  return compareVersions(rel.version, current) > 0 ? rel : null;
}

/**
 * Download (resuming any partial file), verify SHA-256/size/package,
 * then commit a PackageInstaller session. `auto` suppresses opening
 * the unknown-apps settings page: an unattended download must never
 * yank the user into Settings — the banner button does that on tap.
 */
export async function downloadAndInstallOta(
  rel: OtaRelease,
  onProgress?: (p: OtaProgress) => void,
  opts: { auto?: boolean } = {},
): Promise<OtaInstallStatus> {
  const handle = onProgress
    ? await plugin.addListener('progress', (p) => onProgress({
        percent: Math.max(0, Math.min(100, p.percent || 0)),
        downloaded: p.downloaded || 0,
        total: p.total || rel.size || 0,
        phase: p.phase || 'downloading',
      }))
    : null;
  try {
    const r = await plugin.downloadAndInstall({
      url: rel.apkUrl, fileName: rel.apkName,
      sha256: rel.sha256, size: rel.size || undefined,
      auto: !!opts.auto,
    });
    return r.status;
  } finally { handle?.remove(); }
}

/** Final install outcome from the PackageInstaller session receiver. */
export async function onOtaInstallStatus(
  cb: (status: OtaInstallStatus, message?: string) => void,
): Promise<() => void> {
  if (!otaAvailable()) return () => {};
  const handle = await plugin.addListener('installStatus', (p) => cb(p.status, p.message));
  return () => handle.remove();
}
