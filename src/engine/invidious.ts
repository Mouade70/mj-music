// Invidious audio rung (web only): a public Invidious instance
// (AGPL open-source YouTube frontend) resolves a videoId to direct
// audio formats with `ipbypass`, playable in an <audio> element from
// the user's browser. Measured 2026-12-30: Piped's public APIs are
// effectively dead; one Invidious instance answers with audio
// (yt.chocolatemoo53.com, CORS *). That is a single volunteer
// server — a last-resort rung with a hard overall budget and silent
// failure, never a primary engine, and stream URLs are never
// stored (they expire in ~6h).
//
// Start-latency fix (2026-12-30, Adele stuck at 0:00): instances
// are raced in PARALLEL (the known fallback starts immediately,
// the registry no longer blocks it) under one 5s budget instead of
// registry(4s) + up to 3 instances x 6s sequentially. Format pick
// prefers AAC/mp4a over Opus/WebM: measured first-byte on
// googlevideo is seconds either way, and mp4a starts reliably in
// every mobile browser (Opus-in-WebM is the flaky one on phones).

const REGISTRY = 'https://api.invidious.io/instances.json';
const FALLBACK_INSTANCE = 'https://yt.chocolatemoo53.com';
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const INVIDIOUS_BUDGET_MS = 7000;

let instancesCache: { at: number; list: string[] } | null = null;
let cooldownUntil = 0;

/* Verified-candidate cache (Nuclear-inspired stream resolution:
   a candidate that proved playable is remembered, so replay and
   queue-next start without paying the ~3s resolve again).
   googlevideo URLs expire in ~6h; cache 30 min and evict on any
   playback failure (store calls evictInvidiousAudio). */
const URL_CACHE_KEY = 'mj-inv-urls-v1';
const URL_CACHE_TTL = 30 * 60_000;
type UrlCache = Record<string, { url: string; at: number }>;
function readUrlCache(): UrlCache {
  try { return JSON.parse(localStorage.getItem(URL_CACHE_KEY) || '{}') as UrlCache; }
  catch { return {}; }
}
function writeUrlCache(c: UrlCache) {
  try {
    const entries = Object.entries(c)
      .filter(([, v]) => Date.now() - v.at < URL_CACHE_TTL).slice(-40);
    localStorage.setItem(URL_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* storage full/blocked: cache is best-effort */ }
}
export function evictInvidiousAudio(videoId: string | null | undefined) {
  if (!videoId) return;
  const c = readUrlCache();
  if (c[videoId]) { delete c[videoId]; writeUrlCache(c); }
}

async function registryInstances(signal: AbortSignal): Promise<string[]> {
  if (instancesCache && Date.now() - instancesCache.at < 60 * 60_000)
    return instancesCache.list;
  const res = await fetch(REGISTRY, { signal });
  if (!res.ok) return [];
  const rows = await res.json() as Array<[string, { api?: boolean; cors?: boolean; uri?: string; type?: string }]>;
  const list = rows
    .filter(([, v]) => v?.api && v?.cors && v?.type === 'https' && v?.uri)
    .map(([, v]) => String(v.uri).replace(/\/$/, ''));
  instancesCache = { at: Date.now(), list };
  return list;
}

export interface InvFormat {
  itag?: string | number;
  bitrate?: string | number;
  type?: string;
  url?: string;
  audioQuality?: string;
}

/** Pick the audio format that STARTS most reliably: AAC/mp4a first
 *  (itag 140 ~128kbps, 139 ~48kbps low-data), Opus only if no mp4a.
 *  Within a codec, highest bitrate under the low-data cap. */
export function pickInvidiousAudio(
  formats: InvFormat[] | undefined, lowData = false,
): string | null {
  const audio = (formats || []).filter((f) =>
    f.url && String(f.type || '').startsWith('audio/')
    && /^https:\/\/([^/]*\.googlevideo\.com|yt\.chocolatemoo53\.com)\//.test(f.url));
  if (!audio.length) return null;
  const bitrate = (f: InvFormat) => Number(f.bitrate) || 0;
  const cap = lowData ? 80_000 : Infinity;
  const mp4a = audio.filter((f) => String(f.type).includes('mp4'));
  const pool0 = mp4a.length ? mp4a : audio;
  const under = pool0.filter((f) => bitrate(f) <= cap);
  const pool = under.length ? under : pool0;
  pool.sort((a, b) => bitrate(b) - bitrate(a));
  return pool[0].url || null;
}

async function fromInstance(
  base: string, videoId: string, lowData: boolean, signal: AbortSignal,
): Promise<string> {
  // local=true: stream proxied by the instance (CORS *, seekable
  // past 2 MiB measured). Degraded 200s happen (~2/9: right title,
  // lengthSeconds 0, zero formats) — validate and retry, never
  // trust a bare 200.
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${base}/api/v1/videos/${videoId}?local=true`, { signal });
    if (!res.ok) throw new Error(`invidious ${res.status}`);
    const json = await res.json() as {
      adaptiveFormats?: InvFormat[]; lengthSeconds?: number;
    };
    const url = pickInvidiousAudio(json.adaptiveFormats, lowData);
    if (url && Number(json.lengthSeconds) > 0) return url;
  }
  throw new Error('invidious degraded');
}

/** Best audio-only stream URL for a videoId, or null. All candidate
 *  instances race in parallel under one hard budget; first success
 *  wins and the rest are aborted. */
export async function invidiousAudioUrl(
  videoId: string, lowData = false,
): Promise<string | null> {
  if (!VIDEO_ID_RE.test(videoId)) return null;
  const cached = readUrlCache()[videoId];
  if (cached && Date.now() - cached.at < URL_CACHE_TTL) return cached.url;
  if (Date.now() < cooldownUntil) return null;
  // Same-origin resolver races the direct instance: CDN-cached
  // after the first play of a song (any user) it wins instantly;
  // if the server egress is refused by the instance, the direct
  // user-IP request is already in flight — no added latency.
  const sameOrigin = (async (): Promise<string> => {
    const ctrl0 = new AbortController();
    const t0 = setTimeout(() => ctrl0.abort(), 4500);
    try {
      const res = await fetch(
        `/api/ytmusic?action=audio&videoId=${videoId}&quality=${lowData ? 'low' : 'high'}`,
        { signal: ctrl0.signal, headers: { Accept: 'application/json' } });
      const json = await res.json().catch(() => null) as { ok?: boolean; url?: string } | null;
      if (json?.ok && json.url && /^https:\/\/([^/]*\.googlevideo\.com|yt\.chocolatemoo53\.com)\//.test(json.url))
        return json.url;
      throw new Error('same-origin audio unavailable');
    } finally { clearTimeout(t0); }
  })();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), INVIDIOUS_BUDGET_MS);
  try {
    // Fallback instance starts NOW; registry instances join the race
    // when/if the registry answers inside the same budget.
    const racers: Array<Promise<string>> = [
      sameOrigin,
      fromInstance(FALLBACK_INSTANCE, videoId, lowData, ctrl.signal),
      registryInstances(ctrl.signal).then((list) => {
        const extra = list.filter((b) => b !== FALLBACK_INSTANCE).slice(0, 2);
        if (!extra.length) throw new Error('no extra instances');
        return Promise.any(extra.map((b) =>
          fromInstance(b, videoId, lowData, ctrl.signal)));
      }),
    ];
    const url = await Promise.any(racers);
    const c = readUrlCache(); c[videoId] = { url, at: Date.now() }; writeUrlCache(c);
    return url;
  } catch {
    // No cooldown: one slow resolve (Tchikita 7.3s) must not poison
    // the next tracks. Failure is silent and embed is behind it.
    return null;
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}
