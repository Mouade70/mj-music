// Provider abstraction (Spotube-style separation, clean-room): every
// external source declares what it can do, and playback/search/recommend
// code talks to capabilities, not to one hard-wired backend. The current
// engine stays the default; new sources plug in as fallbacks.
//
//   playback   — full-song streams (Saavn primary, Audius fallback)
//   catalogue  — official metadata/artwork verification (iTunes, Deezer)
//   graph      — recommendation graphs (ListenBrainz, Deezer, Last.fm)
//   lyrics     — LRCLIB
// Health checks are cheap, cached, and never block the UI: they exist so
// a dead instance is visible (Admin/diagnostics) instead of silent.

import { INSTANCES } from './saavn';

export type ProviderKind = 'playback' | 'catalogue' | 'graph' | 'lyrics';

export interface Provider {
  id: string;
  kind: ProviderKind;
  /** Higher = tried earlier within its kind. */
  priority: number;
  /** Health probe URL (GET, expect 2xx JSON-ish). */
  probe: string;
}

export interface ProviderHealth {
  id: string;
  kind: ProviderKind;
  ok: boolean;
  ms: number;
  detail?: string;
}

export const PROVIDERS: Provider[] = [
  ...INSTANCES.map((base, i): Provider => ({
    id: `saavn:${new URL(base).host}`,
    kind: 'playback',
    priority: 100 - i,
    probe: `${base}/api/search/songs?query=test&page=0&limit=1`,
  })),
  { id: 'audius', kind: 'playback', priority: 50, probe: 'https://api.audius.co/v1/tracks/search?query=test&app_name=MJMusic' },
  { id: 'itunes', kind: 'catalogue', priority: 90, probe: 'https://itunes.apple.com/search?term=test&media=music&entity=song&limit=1' },
  { id: 'listenbrainz', kind: 'graph', priority: 90, probe: 'https://api.listenbrainz.org/1/stats/sitewide/recordings?range=week&count=1' },
  { id: 'lrclib', kind: 'lyrics', priority: 90, probe: 'https://lrclib.net/api/search?track_name=test&artist_name=test' },
];

export function providersOfKind(kind: ProviderKind): Provider[] {
  return PROVIDERS.filter((p) => p.kind === kind).sort((a, b) => b.priority - a.priority);
}

let healthCache: { at: number; value: ProviderHealth[] } | null = null;
const HEALTH_TTL = 5 * 60_000;

async function probeOne(p: Provider): Promise<ProviderHealth> {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(p.probe, { signal: ctrl.signal });
    // Drain a little so the connection can close cleanly; body unused.
    await res.text().catch(() => '');
    return { id: p.id, kind: p.kind, ok: res.ok, ms: Date.now() - started, detail: res.ok ? undefined : `HTTP ${res.status}` };
  } catch (e) {
    return { id: p.id, kind: p.kind, ok: false, ms: Date.now() - started, detail: e instanceof Error ? e.message : 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

/** Probe every provider (parallel, 5-min cache). Never throws. */
export async function providerHealth(force = false): Promise<ProviderHealth[]> {
  if (!force && healthCache && Date.now() - healthCache.at < HEALTH_TTL) return healthCache.value;
  const value = await Promise.all(PROVIDERS.map(probeOne));
  healthCache = { at: Date.now(), value };
  return value;
}

/** True when at least one playback provider answers. */
export async function playbackAvailable(): Promise<boolean> {
  const health = await providerHealth();
  return health.some((h) => h.kind === 'playback' && h.ok);
}
