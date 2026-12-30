// Invidious audio rung (web only): a public Invidious instance
// (AGPL open-source YouTube frontend) resolves a videoId to direct
// audio formats with `ipbypass`, playable in an <audio> element from
// the user's browser. Measured 2026-12-30: Piped's public APIs are
// effectively dead (12/13 down, survivor returns zero audio
// streams); exactly one Invidious instance answered with audio
// (yt.chocolatemoo53.com, CORS *, itag 251 ~140kbps). That is a
// single volunteer server — this is a last-resort rung with hard
// timeout + silent failure, never a primary engine, and stream URLs
// are never stored (they expire in ~6h).

const REGISTRY = 'https://api.invidious.io/instances.json';
const FALLBACK_INSTANCE = 'https://yt.chocolatemoo53.com';
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

let instancesCache: { at: number; list: string[] } | null = null;
let cooldownUntil = 0;

async function instances(): Promise<string[]> {
  if (instancesCache && Date.now() - instancesCache.at < 60 * 60_000)
    return instancesCache.list;
  let list: string[] = [];
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const res = await fetch(REGISTRY, { signal: ctrl.signal });
      if (res.ok) {
        const rows = await res.json() as Array<[string, { api?: boolean; cors?: boolean; uri?: string; type?: string }]>;
        list = rows
          .filter(([, v]) => v?.api && v?.cors && v?.type === 'https' && v?.uri)
          .map(([, v]) => String(v.uri).replace(/\/$/, ''));
      }
    } finally { clearTimeout(timer); }
  } catch { /* registry down: fallback below */ }
  if (!list.includes(FALLBACK_INSTANCE)) list.push(FALLBACK_INSTANCE);
  instancesCache = { at: Date.now(), list };
  return list;
}

interface InvFormat {
  itag?: string | number;
  bitrate?: string | number;
  type?: string;
  url?: string;
  audioQuality?: string;
}

/** Best audio-only stream URL for a videoId, or null. Quality caps
 *  mirror the YTM route (low-data picks the light tier). */
export async function invidiousAudioUrl(
  videoId: string, lowData = false,
): Promise<string | null> {
  if (!VIDEO_ID_RE.test(videoId) || Date.now() < cooldownUntil) return null;
  for (const base of (await instances()).slice(0, 3)) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      let json: { adaptiveFormats?: InvFormat[] };
      try {
        const res = await fetch(`${base}/api/v1/videos/${videoId}`, { signal: ctrl.signal });
        if (!res.ok) continue;
        json = await res.json();
      } finally { clearTimeout(timer); }
      const audio = (json.adaptiveFormats || []).filter((f) =>
        f.url && String(f.type || '').startsWith('audio/')
        && /^https:\/\/[^/]*\.googlevideo\.com\//.test(f.url));
      if (!audio.length) continue;
      const bitrate = (f: InvFormat) => Number(f.bitrate) || 0;
      const cap = lowData ? 80_000 : Infinity;
      const under = audio.filter((f) => bitrate(f) <= cap);
      const pool = under.length ? under : audio;
      pool.sort((a, b) => bitrate(b) - bitrate(a));
      return pool[0].url || null;
    } catch { /* next instance */ }
  }
  cooldownUntil = Date.now() + 10 * 60_000;
  return null;
}
