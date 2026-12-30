// Vercel serverless route: YouTube Music InnerTube (LastWave-inspired,
// clean-room — see docs/LASTWAVE_ENGINE.md). Same-origin only; every
// upstream URL is constructed here from validated ids, so this is not
// an open proxy / SSRF hole.
//
// HONEST LIMIT (measured 2026-12-30): from datacenter IPs (Vercel
// included) InnerTube usually answers LOGIN_REQUIRED / UNPLAYABLE
// "Sign in to confirm you're not a bot" for player and HTTP 403 for
// search, and sends no CORS headers for browser-direct calls. This
// route therefore returns a structured { ok:false, error:{code:
// 'bot_blocked'} } instead of pretending, and the web client falls
// through to the existing Saavn/Audius ladder. When the egress IP is
// not bot-blocked, the same code returns real search/radio/browse
// data and direct audio stream URLs.
//
// Actions (GET):
//   ?action=search&q=<query>&filter=songs|artists|albums|all
//   ?action=player&videoId=<11 chars>&quality=low|medium|high
//   ?action=next&videoId=<11 chars>            (radio queue)
//   ?action=browse&browseId=<id>               (artist / album page)
//   ?action=audio&videoId=<11 chars>&quality=low|high
//     Exact-video audio via public Invidious instances (iv-org/
//     invidious, AGPL-3.0; API used as a service, no code copied).
//     Their googlevideo URLs carry ipbypass, so unlike InnerTube
//     player URLs (IP-bound, GVS-walled from Vercel — measured
//     2026-12-30 with youtubei.js + bgutils-js PO token: 206 at
//     byte 0, 403 past 1 MiB) they play from the user's browser.
//     Cached at the CDN edge so repeat plays skip the ~3s resolve.

const MUSIC_ORIGIN = 'https://music.youtube.com';
const WEB_ORIGIN = 'https://www.youtube.com';
const MAX_QUERY_CHARS = 120;
const MAX_ID_CHARS = 128;
const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const BROWSE_ID_RE = /^[A-Za-z0-9_-]{2,128}$/;

// Best-effort per-IP rate limit (ephemeral instances; bounds abuse
// per warm instance, same approach as api/import.js).
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;
const rateBuckets = new Map();
export function rateLimit(ip, now = Date.now()) {
  const key = String(ip || 'unknown').slice(0, 64);
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start >= RATE_WINDOW_MS) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(key, bucket);
    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets) if (now - v.start >= RATE_WINDOW_MS) rateBuckets.delete(k);
    }
  }
  bucket.count++;
  return bucket.count <= RATE_MAX
    ? { ok: true, retryAfter: 0 }
    : { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.start + RATE_WINDOW_MS - now) / 1000)) };
}

// Public InnerTube client keys (the same constants every InnerTube
// client ships; not user credentials). Env overrides win so they can
// be rotated without a code change.
const envKey = (name, fallback) => process.env[name] || fallback;

// Playback client ladder, in order (LastWave ordering, then plain
// ANDROID/IOS last). Measured 2026-12-30: ANDROID/IOS answer OK with
// direct formats even where VISIONOS is bot-blocked, BUT their
// googlevideo URLs hit the GVS 1 MiB wall without a PO token
// (403 past ~1 MiB) — so every winning format is probe-validated
// past 1 MiB below before it is returned, and a walled URL is
// treated as bot_blocked, never handed to the player to die mid-song.
export const PLAYER_CLIENTS = [
  {
    id: 'VISIONOS_0_1', name: 'VISIONOS', version: '0.1', clientId: '101',
    apiKey: envKey('YTM_VISIONOS_KEY', 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc'),
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    osName: 'VISION_OS', osVersion: '1.3', deviceMake: 'Apple', deviceModel: 'RealityDevice14,1',
    platform: 'MOBILE', musicEndpoint: true,
  },
  {
    id: 'VISIONOS_1_02', name: 'VISIONOS', version: '1.02', clientId: '101',
    apiKey: envKey('YTM_VISIONOS_KEY', 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc'),
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    osName: 'visionOS', osVersion: '26.5.23O471', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1',
    musicEndpoint: true,
  },
  {
    id: 'ANDROID_VR', name: 'ANDROID_VR', version: '1.65.10', clientId: '28',
    apiKey: envKey('YTM_ANDROID_VR_KEY', 'AIzaSyD-p045F_WzU-vA_YgX20SCx4KAo'),
    userAgent: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    osName: 'Android', osVersion: '12L', deviceMake: 'Oculus', deviceModel: 'Quest 3',
    androidSdkVersion: 32, musicEndpoint: true,
  },
  {
    id: 'TVHTML5_SIMPLY', name: 'TVHTML5_SIMPLY', version: '1.0', clientId: '75',
    apiKey: envKey('YTM_TV_KEY', 'AIzaSyAO_FJ2SlqAz8GlBg1fA54p0wDE7Xk80mU'),
    userAgent: 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.30.1034943-gold (unlike Gecko), Unknown_TV_Unknown_0/Unknown (Unknown, Unknown)',
    musicEndpoint: true,
  },
  {
    id: 'IOS_PRODUCER', name: 'IOS_PRODUCER', version: '0.10', clientId: '92',
    apiKey: envKey('YTM_IOS_PRODUCER_KEY', 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc'),
    userAgent: 'com.google.ios.youtubeproducer/0.10 (iPhone16,2; U; CPU iOS 18_6_2 like Mac OS X;)',
    osName: 'iPhone', osVersion: '18.6.2.22G100', deviceMake: 'Apple', deviceModel: 'iPhone16,2',
    musicEndpoint: false, progressiveOnly: true,
  },
  {
    id: 'ANDROID', name: 'ANDROID', version: '20.10.38', clientId: '3',
    apiKey: envKey('YTM_ANDROID_KEY', 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w'),
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    osName: 'Android', osVersion: '14', androidSdkVersion: 34,
    musicEndpoint: false,
  },
  {
    id: 'IOS', name: 'IOS', version: '20.10.4', clientId: '5',
    apiKey: envKey('YTM_IOS_KEY', 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc'),
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_0 like Mac OS X;)',
    osName: 'iPhone', osVersion: '18.0', deviceMake: 'Apple', deviceModel: 'iPhone16,2',
    musicEndpoint: false,
  },
];

const WEB_REMIX = {
  id: 'WEB_REMIX', name: 'WEB_REMIX', version: '1.20260707.12.00', clientId: '67',
  apiKey: envKey('YTM_WEB_REMIX_KEY', 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30'),
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0',
  musicEndpoint: true,
};

// InnerTube search filter params (protobuf, base64) per shelf kind.
export const SEARCH_FILTERS = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==',
  artists: 'EgWKAQIgAWoKEAkQBRAKEAMQBA==',
  albums: 'EgWKAQIYAWoKEAkQBRAKEAMQBA==',
};

/* ---------------- health / cooldown (in-memory, per instance) ---------------- */

const CLIENT_COOLDOWN_MS = 5 * 60_000;
const clientCooldownUntil = new Map();
export function clientCooledDown(id, now = Date.now()) {
  return (clientCooldownUntil.get(id) || 0) > now;
}
export function coolDownClient(id, now = Date.now()) {
  clientCooldownUntil.set(id, now + CLIENT_COOLDOWN_MS);
}
export function resetClientHealth() { clientCooldownUntil.clear(); }

/* ---------------- visitor-data bootstrap ---------------- */

// One attempt to read visitorData / web client version+key from the
// public YTM page, cached. From a bot-blocked IP the page is a stub
// with none of these — that is expected and non-fatal.
let bootstrapCache = null; // { at, visitorData, webVersion, webKey }
const BOOTSTRAP_TTL_MS = 30 * 60_000;

export function parseBootstrap(html) {
  const grab = (re) => html.match(re)?.[1] || null;
  return {
    visitorData: grab(/"VISITOR_DATA"\s*:\s*"([^"]+)"/) || grab(/"visitorData"\s*:\s*"([^"]+)"/),
    webVersion: grab(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/),
    webKey: grab(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/),
  };
}

async function bootstrap(fetchImpl) {
  if (bootstrapCache && Date.now() - bootstrapCache.at < BOOTSTRAP_TTL_MS) return bootstrapCache;
  let parsed = { visitorData: null, webVersion: null, webKey: null };
  try {
    const html = await fetchText(fetchImpl, `${MUSIC_ORIGIN}/`, {
      headers: { 'User-Agent': WEB_REMIX.userAgent, 'Accept-Language': 'en-US,en;q=0.9' },
    }, 3500, 512 * 1024);
    parsed = parseBootstrap(html);
  } catch { /* stub/blocked page: defaults below */ }
  bootstrapCache = { at: Date.now(), ...parsed };
  return bootstrapCache;
}
export function resetBootstrap() { bootstrapCache = null; }

/* ---------------- upstream fetch helpers ---------------- */

async function fetchText(fetchImpl, url, init, ms, maxBytes) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetchImpl(url, { ...init, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const declared = Number(res.headers?.get?.('content-length')) || 0;
    if (declared > maxBytes) throw new Error('Upstream response too large.');
    if (!res.body?.getReader) {
      const text = await res.text();
      if (text.length > maxBytes) throw new Error('Upstream response too large.');
      return text;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('Upstream response too large.');
      }
      chunks.push(value);
    }
    const buf = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { buf.set(c, at); at += c.byteLength; }
    return new TextDecoder().decode(buf);
  } finally {
    clearTimeout(timer);
  }
}

function clientContext(client, visitorData) {
  const c = {
    clientName: client.name,
    clientVersion: client.version,
    hl: 'en',
    gl: 'US',
  };
  if (visitorData) c.visitorData = visitorData;
  if (client.osName) c.osName = client.osName;
  if (client.osVersion) c.osVersion = client.osVersion;
  if (client.deviceMake) c.deviceMake = client.deviceMake;
  if (client.deviceModel) c.deviceModel = client.deviceModel;
  if (client.platform) c.platform = client.platform;
  if (client.androidSdkVersion) c.androidSdkVersion = client.androidSdkVersion;
  return {
    client: c,
    user: { lockedSafetyMode: false },
    request: { useSsl: true },
  };
}

async function innertube(fetchImpl, client, endpoint, body, visitorData, ms = 8000) {
  const origin = client.musicEndpoint ? MUSIC_ORIGIN : WEB_ORIGIN;
  const url = `${origin}/youtubei/v1/${endpoint}?key=${encodeURIComponent(client.apiKey)}&prettyPrint=false`;
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': client.userAgent,
    'X-YouTube-Client-Name': client.clientId,
    'X-YouTube-Client-Version': client.version,
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (visitorData) headers['X-Goog-Visitor-Id'] = visitorData;
  if (client.name === 'WEB_REMIX') {
    headers.Origin = MUSIC_ORIGIN;
    headers.Referer = `${MUSIC_ORIGIN}/`;
  }
  const text = await fetchText(fetchImpl, url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ context: clientContext(client, visitorData), ...body }),
  }, ms, MAX_UPSTREAM_BYTES);
  return JSON.parse(text);
}

/* ---------------- classification ---------------- */

const BOT_RE = /not a bot|sign in to confirm|confirm you.?re not/i;

/** Classify a player response: ok | bot_blocked | unavailable | error. */
export function classifyPlayability(json) {
  const status = json?.playabilityStatus?.status || '';
  const reason = json?.playabilityStatus?.reason || '';
  if (status === 'OK') return 'ok';
  if (status === 'LOGIN_REQUIRED' || BOT_RE.test(reason)) return 'bot_blocked';
  if (status === 'UNPLAYABLE' || status === 'ERROR' || status === 'CONTENT_CHECK_REQUIRED'
    || status === 'AGE_VERIFICATION_REQUIRED' || status === 'LIVE_STREAM_OFFLINE')
    return 'unavailable';
  return 'error';
}

export function isBotBlockedHttp(status) {
  return status === 401 || status === 403;
}

/* ---------------- format picking ---------------- */

const AUDIO_ITAGS = new Set([139, 140, 141, 171, 249, 250, 251, 256, 258, 325, 328]);
const MUXED_ITAGS = new Set([18, 22]);
const QUALITY_CAPS = { low: 100_000, medium: 170_000, high: Infinity };

function streamHostOk(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:'
      && (u.hostname.endsWith('.googlevideo.com') || u.hostname.endsWith('.youtube.com'));
  } catch { return false; }
}

/**
 * Best direct audio format from a player response. Ciphered formats
 * (signatureCipher, no url) are skipped — no cipher solving here.
 * Muxed progressive formats are last resort only.
 */
export function pickAudioFormat(json, quality = 'high') {
  const cap = QUALITY_CAPS[quality] ?? Infinity;
  const adaptive = json?.streamingData?.adaptiveFormats || [];
  const progressive = json?.streamingData?.formats || [];
  const audio = adaptive.filter((f) => f?.url && streamHostOk(f.url)
    && (String(f.mimeType || '').startsWith('audio/') || AUDIO_ITAGS.has(f.itag)));
  const muxed = progressive.filter((f) => f?.url && streamHostOk(f.url)
    && (MUXED_ITAGS.has(f.itag) || String(f.mimeType || '').startsWith('video/mp4')));
  const pool = audio.length ? audio : muxed;
  if (!pool.length) return null;
  const bitrate = (f) => Number(f.bitrate || f.averageBitrate) || 0;
  const underCap = pool.filter((f) => bitrate(f) <= cap);
  const sorted = [...(underCap.length ? underCap : pool)]
    .sort((a, b) => bitrate(b) - bitrate(a));
  const f = sorted[0];
  let expiresAt = null;
  try {
    const expire = Number(new URL(f.url).searchParams.get('expire'));
    if (expire > 0) expiresAt = expire * 1000;
  } catch { /* keep null */ }
  if (!expiresAt && json?.streamingData?.expiresInSeconds)
    expiresAt = Date.now() + Number(json.streamingData.expiresInSeconds) * 1000;
  return {
    url: f.url,
    bitrate: bitrate(f) || null,
    mimeType: String(f.mimeType || '').split(';')[0] || null,
    itag: f.itag ?? null,
    duration: Number(json?.videoDetails?.lengthSeconds) || null,
    contentLength: Number(f.contentLength) || null,
    expiresAt,
    title: json?.videoDetails?.title || null,
    artist: (json?.videoDetails?.author || '').replace(/\s*-\s*Topic$/i, '') || null,
  };
}

/* ---------------- response parsing (search / next / browse) ---------------- */

const clean = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

function runsText(runs) {
  return clean((runs || []).map((r) => r?.text || '').join(''));
}

function parseDuration(text) {
  const m = clean(text).match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  return (Number(m[1]) || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function navIds(run) {
  const ep = run?.navigationEndpoint || {};
  return {
    videoId: ep.watchEndpoint?.videoId || null,
    browseId: ep.browseEndpoint?.browseId || null,
    pageType: ep.browseEndpoint?.browseEndpointContextSupportedConfigs
      ?.browseEndpointContextMusicConfig?.pageType || null,
  };
}

function hasExplicitBadge(node) {
  let found = false;
  walk(node, (n) => {
    if (n?.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE') found = true;
  }, 400);
  return found;
}

/** Bounded walk in document order (upstream JSON is untrusted-shaped;
 *  order matters — search/radio ranking is the order rows appear). */
function walk(node, fn, budget = 20000) {
  let seen = 0;
  const visit = (cur) => {
    if (!cur || typeof cur !== 'object' || seen >= budget) return;
    seen++;
    fn(cur);
    for (const v of Object.values(cur)) visit(v);
  };
  visit(node);
}

/**
 * One list-item renderer -> normalized item, or null. Byline runs are
 * "Artist • Album • 3:24" (songs) / "Artist • 2024" (albums) /
 * "Artist" (artists); navigation endpoints on the runs identify which
 * part is which. Thumbnails are deliberately NOT returned: MJ's rule
 * bans YouTube artwork in the UI — official iTunes/Deezer art or a
 * placeholder only, resolved client-side.
 */
export function parseListItem(renderer) {
  if (!renderer || typeof renderer !== 'object') return null;
  const flex = renderer.flexColumns || [];
  const titleRuns = flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
    || renderer.title?.runs || [];
  const title = runsText(titleRuns);
  if (!title) return null;
  const titleNav = titleRuns.map(navIds).find((n) => n.videoId || n.browseId) || {};
  const overlayVideoId = renderer.overlay?.musicItemThumbnailOverlayRenderer?.content
    ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId || null;
  const itemBrowseId = renderer.navigationEndpoint?.browseEndpoint?.browseId || null;
  const itemPageType = renderer.navigationEndpoint?.browseEndpoint
    ?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || null;

  const bylineRuns = flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
    || renderer.subtitle?.runs || [];
  const parts = [];
  let current = { text: '', browseId: null, pageType: null };
  for (const run of bylineRuns) {
    const text = run?.text || '';
    if (text.trim() === '•' || text.trim() === '·') {
      parts.push(current);
      current = { text: '', browseId: null, pageType: null };
      continue;
    }
    current.text += text;
    const nav = navIds(run);
    if (nav.browseId) { current.browseId = nav.browseId; current.pageType = nav.pageType; }
  }
  parts.push(current);
  const cleanParts = parts
    .map((p) => ({ ...p, text: clean(p.text) }))
    .filter((p) => p.text && !/^(song|album|single|ep|artist|video)$/i.test(p.text));

  let duration = 0;
  const fixed = renderer.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs;
  if (fixed) duration = parseDuration(runsText(fixed));
  const rest = [];
  for (const p of cleanParts) {
    const d = parseDuration(p.text);
    if (d && !duration) { duration = d; continue; }
    rest.push(p);
  }

  const videoId = titleNav.videoId || overlayVideoId
    || renderer.playlistItemData?.videoId || null;
  const browseId = titleNav.browseId || itemBrowseId;
  const pageType = titleNav.pageType || itemPageType || '';
  const artistPart = rest.find((p) => p.pageType === 'MUSIC_PAGE_TYPE_ARTIST')
    || (videoId || pageType === 'MUSIC_PAGE_TYPE_ALBUM' ? rest[0] : null);
  const albumPart = rest.find((p) => p.pageType === 'MUSIC_PAGE_TYPE_ALBUM')
    || (videoId ? rest.find((p) => p !== artistPart && !/^\d{4}$/.test(p.text)) : null);
  const year = rest.map((p) => p.text.match(/^\d{4}$/)?.[0]).find(Boolean) || null;

  let kind = null;
  if (videoId && VIDEO_ID_RE.test(videoId)) kind = 'song';
  else if (browseId && pageType === 'MUSIC_PAGE_TYPE_ARTIST') kind = 'artist';
  else if (browseId && pageType === 'MUSIC_PAGE_TYPE_ALBUM') kind = 'album';
  else if (browseId && /^UC[\w-]{20,}$/.test(browseId)) kind = 'artist';
  else if (browseId && /^MPRE[\w-]+$/.test(browseId)) kind = 'album';
  if (!kind) return null;

  return {
    kind,
    videoId: kind === 'song' ? videoId : null,
    browseId: kind === 'song' ? null : browseId,
    title,
    artist: kind === 'artist' ? title : clean(artistPart?.text) || null,
    artistBrowseId: artistPart?.browseId || null,
    album: clean(albumPart?.text) || null,
    albumBrowseId: albumPart?.browseId || null,
    duration: duration || 0,
    year,
    explicit: hasExplicitBadge(renderer) ? 'explicit' : 'unknown',
  };
}

function collectItems(json, limit = 40) {
  const items = [];
  const seen = new Set();
  walk(json, (node) => {
    if (items.length >= limit) return;
    const renderer = node.musicResponsiveListItemRenderer || node.musicTwoRowItemRenderer;
    if (!renderer) return;
    const item = parseListItem(renderer);
    if (!item) return;
    const key = `${item.kind}:${item.videoId || item.browseId}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  });
  return items;
}

export function parseSearchResponse(json) {
  const items = collectItems(json, 60);
  return {
    songs: items.filter((i) => i.kind === 'song'),
    artists: items.filter((i) => i.kind === 'artist'),
    albums: items.filter((i) => i.kind === 'album'),
  };
}

export function parseNextResponse(json) {
  const songs = [];
  const seen = new Set();
  walk(json, (node) => {
    const r = node.playlistPanelVideoRenderer;
    if (!r?.videoId || !VIDEO_ID_RE.test(r.videoId) || seen.has(r.videoId)) return;
    const title = runsText(r.title?.runs);
    if (!title) return;
    seen.add(r.videoId);
    const byline = r.longBylineText?.runs || r.shortBylineText?.runs || [];
    const artistRun = byline.find((run) => navIds(run).browseId) || byline[0];
    songs.push({
      kind: 'song',
      videoId: r.videoId,
      browseId: null,
      title,
      artist: clean(artistRun?.text) || null,
      artistBrowseId: artistRun ? navIds(artistRun).browseId : null,
      album: null,
      albumBrowseId: null,
      duration: parseDuration(runsText(r.lengthText?.runs)),
      year: null,
      explicit: hasExplicitBadge(r) ? 'explicit' : 'unknown',
    });
  });
  return { songs: songs.slice(0, 50) };
}

export function parseBrowseResponse(json) {
  let name = null;
  let description = null;
  // Header first (walking contents first exhausts any budget before
  // reaching it), microformat as fallback.
  const headerNode = json?.header || {};
  const header = headerNode.musicImmersiveHeaderRenderer || headerNode.musicVisualHeaderRenderer
    || headerNode.musicDetailHeaderRenderer || headerNode.musicResponsiveHeaderRenderer;
  if (header) {
    name = runsText(header.title?.runs) || null;
    description = runsText(header.description?.runs) || null;
  }
  if (!name) {
    const micro = json?.microformat?.microformatDataRenderer;
    name = clean(micro?.title) || null;
    description = description || clean(micro?.description) || null;
  }
  const items = collectItems(json, 80);
  return {
    name,
    description,
    songs: items.filter((i) => i.kind === 'song'),
    artists: items.filter((i) => i.kind === 'artist'),
    albums: items.filter((i) => i.kind === 'album'),
  };
}

/* ---------------- actions ---------------- */

function webRemixClient(boot) {
  return {
    ...WEB_REMIX,
    version: boot?.webVersion || WEB_REMIX.version,
    apiKey: process.env.YTM_WEB_REMIX_KEY || boot?.webKey || WEB_REMIX.apiKey,
  };
}

async function actionSearch(fetchImpl, query, filter) {
  const boot = await bootstrap(fetchImpl);
  const body = { query };
  if (filter && SEARCH_FILTERS[filter]) body.params = SEARCH_FILTERS[filter];
  let json;
  try {
    json = await innertube(fetchImpl, webRemixClient(boot), 'search', body, boot.visitorData, 8000);
  } catch (e) {
    if (isBotBlockedHttp(e.status)) return { ok: false, code: 'bot_blocked' };
    throw e;
  }
  return { ok: true, ...parseSearchResponse(json) };
}

/** True when the stream URL 403s past the GVS 1 MiB wall. Probes at
 *  ~75% of the file (or 2 MiB when size unknown); only a 403 counts
 *  as walled — transient probe failures never reject a good URL. */
export async function streamWalled(fetchImpl, format) {
  const at = format.contentLength > 2_097_152
    ? Math.floor(format.contentLength * 0.75) : 2_097_152;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const res = await fetchImpl(format.url, {
        headers: { Range: `bytes=${at}-${at + 1023}` }, signal: ctrl.signal,
      });
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      return res.status === 403;
    } finally { clearTimeout(timer); }
  } catch { return false; }
}

export async function resolvePlayer(fetchImpl, videoId, quality = 'high') {
  const boot = await bootstrap(fetchImpl);
  const attempts = [];
  let sawBotBlock = false;
  let sawUnavailable = false;
  const deadline = Date.now() + 16_000;
  for (const client of PLAYER_CLIENTS) {
    if (clientCooledDown(client.id)) {
      attempts.push({ client: client.id, result: 'cooldown' });
      sawBotBlock = true;
      continue;
    }
    if (Date.now() > deadline) break;
    try {
      const playerBody = {
        videoId,
        playbackContext: { contentPlaybackContext: { signatureTimestamp: 20000 } },
        racyCheckOk: true,
        contentCheckOk: true,
      };
      let json = await innertube(fetchImpl, client, 'player', playerBody, boot.visitorData, 5000);
      let verdict = classifyPlayability(json);
      // A visitorData minted on the (possibly flagged) server page can
      // poison an otherwise healthy client: one retry without it
      // before giving up on this client.
      if (verdict === 'bot_blocked' && boot.visitorData && Date.now() <= deadline) {
        json = await innertube(fetchImpl, client, 'player', playerBody, null, 5000);
        verdict = classifyPlayability(json);
      }
      if (verdict === 'ok') {
        const format = pickAudioFormat(json, quality);
        if (format && await streamWalled(fetchImpl, format)) {
          // GVS 1 MiB wall: URL answers at byte 0 but 403s past
          // ~1 MiB (no PO token). Reject it here instead of letting
          // the song die a minute in.
          attempts.push({ client: client.id, result: 'gvs_wall' });
          sawBotBlock = true; coolDownClient(client.id);
          continue;
        }
        if (format) {
          attempts.push({ client: client.id, result: 'ok' });
          return { ok: true, client: client.id, ...format, attempts };
        }
        attempts.push({ client: client.id, result: 'no_direct_format' });
        continue;
      }
      attempts.push({ client: client.id, result: verdict });
      if (verdict === 'bot_blocked') { sawBotBlock = true; coolDownClient(client.id); }
      if (verdict === 'unavailable') sawUnavailable = true;
    } catch (e) {
      const bot = isBotBlockedHttp(e.status);
      attempts.push({ client: client.id, result: bot ? 'bot_blocked' : 'error' });
      if (bot) { sawBotBlock = true; coolDownClient(client.id); }
    }
  }
  return {
    ok: false,
    code: sawBotBlock ? 'bot_blocked' : sawUnavailable ? 'unavailable' : 'upstream',
    attempts,
  };
}

async function actionNext(fetchImpl, videoId) {
  const boot = await bootstrap(fetchImpl);
  let json;
  try {
    json = await innertube(fetchImpl, webRemixClient(boot), 'next', {
      videoId,
      playlistId: `RDAMVM${videoId}`,
      isAudioOnly: true,
      tunerSettingValue: 'AUTOMIX_SETTING_NORMAL',
    }, boot.visitorData, 8000);
  } catch (e) {
    if (isBotBlockedHttp(e.status)) return { ok: false, code: 'bot_blocked' };
    throw e;
  }
  const { songs } = parseNextResponse(json);
  return { ok: true, songs: songs.filter((s) => s.videoId !== videoId) };
}

async function actionBrowse(fetchImpl, browseId) {
  const boot = await bootstrap(fetchImpl);
  let json;
  try {
    json = await innertube(fetchImpl, webRemixClient(boot), 'browse', { browseId },
      boot.visitorData, 8000);
  } catch (e) {
    if (isBotBlockedHttp(e.status)) return { ok: false, code: 'bot_blocked' };
    throw e;
  }
  return { ok: true, ...parseBrowseResponse(json) };
}


/* ---------------- exact-video audio (Invidious) ---------------- */

const INVIDIOUS_FALLBACK = 'https://yt.chocolatemoo53.com';
const audioCache = new Map(); // videoId+quality -> {at, result}
const AUDIO_CACHE_TTL = 25 * 60_000;

export function pickInvAudio(formats, lowData = false) {
  const audio = (formats || []).filter((f) => f?.url
    && String(f.type || '').startsWith('audio/')
    && /^https:\/\/([^/]*\.googlevideo\.com|yt\.chocolatemoo53\.com)\//.test(f.url));
  if (!audio.length) return null;
  const bitrate = (f) => Number(f.bitrate) || 0;
  const mp4a = audio.filter((f) => String(f.type).includes('mp4'));
  const pool0 = mp4a.length ? mp4a : audio;
  const under = pool0.filter((f) => bitrate(f) <= (lowData ? 80_000 : Infinity));
  const pool = under.length ? under : pool0;
  pool.sort((a, b) => bitrate(b) - bitrate(a));
  return pool[0];
}

async function invFromInstance(fetchImpl, base, videoId, lowData, signal) {
  for (let attempt = 0; attempt < 3; attempt++) {
  const res = await fetchImpl(`${base}/api/v1/videos/${videoId}?local=true`, {
    signal,
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' },
  });
  if (!res.ok) throw new Error(`invidious ${res.status}`);
  const json = await res.json();
  const format = pickInvAudio(json?.adaptiveFormats, lowData);
  if (format && Number(json?.lengthSeconds) > 0) return {
    ok: true, url: format.url, itag: String(format.itag || ''),
    title: String(json.title || ''), author: String(json.author || ''),
    instance: base,
  };
  }
  throw new Error('invidious degraded');
}

export async function resolveExactAudio(fetchImpl, videoId, quality = 'high') {
  const lowData = quality === 'low';
  const key = `${videoId}|${lowData ? 'low' : 'high'}`;
  const hit = audioCache.get(key);
  if (hit && Date.now() - hit.at < AUDIO_CACHE_TTL) return hit.result;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const racers = [invFromInstance(fetchImpl, INVIDIOUS_FALLBACK, videoId, lowData, ctrl.signal)];
    racers.push((async () => {
      const res = await fetchImpl('https://api.invidious.io/instances.json', { signal: ctrl.signal });
      if (!res.ok) throw new Error('registry');
      const rows = await res.json();
      const extra = (Array.isArray(rows) ? rows : [])
        .filter(([, v]) => v?.api && v?.cors && v?.type === 'https' && v?.uri)
        .map(([, v]) => String(v.uri).replace(/\/$/, ''))
        .filter((b) => b !== INVIDIOUS_FALLBACK).slice(0, 2);
      if (!extra.length) throw new Error('no extra instances');
      return Promise.any(extra.map((b) =>
        invFromInstance(fetchImpl, b, videoId, lowData, ctrl.signal)));
    })());
    const result = await Promise.any(racers);
    audioCache.set(key, { at: Date.now(), result });
    while (audioCache.size > 200) audioCache.delete(audioCache.keys().next().value);
    return result;
  } catch {
    return { ok: false, code: 'upstream' };
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}

/* ---------------- validation + handler ---------------- */

export function validateParams(query) {
  const action = String(query?.action || '');
  if (!['search', 'player', 'next', 'browse', 'audio'].includes(action))
    return { error: 'Unknown action.' };
  if (action === 'search') {
    const q = clean(String(query.q || ''));
    if (!q) return { error: 'Missing search query.' };
    if (q.length > MAX_QUERY_CHARS) return { error: 'Search query too long.' };
    const filter = String(query.filter || 'all');
    if (!['all', 'songs', 'artists', 'albums'].includes(filter))
      return { error: 'Unknown search filter.' };
    return { action, q, filter };
  }
  if (action === 'player' || action === 'next' || action === 'audio') {
    const videoId = String(query.videoId || '');
    if (!VIDEO_ID_RE.test(videoId)) return { error: 'Invalid videoId.' };
    const quality = String(query.quality || 'high');
    if (!['low', 'medium', 'high'].includes(quality)) return { error: 'Unknown quality.' };
    return { action, videoId, quality };
  }
  const browseId = String(query.browseId || '');
  if (browseId.length > MAX_ID_CHARS || !BROWSE_ID_RE.test(browseId))
    return { error: 'Invalid browseId.' };
  return { action, browseId };
}

export const ytmusicLimits = { MAX_QUERY_CHARS, MAX_UPSTREAM_BYTES, RATE_MAX, RATE_WINDOW_MS };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: { code: 'method', message: 'Method not allowed' } });
  }
  const ip = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '')
    .split(',')[0].trim();
  const limit = rateLimit(ip);
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    return res.status(429).json({
      ok: false,
      error: { code: 'rate_limited', message: 'Too many requests. Wait a minute and try again.', retryAfter: limit.retryAfter },
    });
  }
  const params = validateParams(req.query || {});
  if (params.error) {
    return res.status(400).json({ ok: false, error: { code: 'bad_request', message: params.error } });
  }
  try {
    let result;
    if (params.action === 'search') result = await actionSearch(fetch, params.q, params.filter);
    else if (params.action === 'player') result = await resolvePlayer(fetch, params.videoId, params.quality);
    else if (params.action === 'audio') result = await resolveExactAudio(fetch, params.videoId, params.quality);
    else if (params.action === 'next') result = await actionNext(fetch, params.videoId);
    else result = await actionBrowse(fetch, params.browseId);
    if (!result.ok) {
      // Bot-blocked / unavailable is an expected, structured outcome
      // (datacenter IPs), not a server error: 200 + code, so the
      // client falls through its ladder without console noise.
      return res.status(200).json({
        ok: false,
        action: params.action,
        error: {
          code: result.code || 'upstream',
          message: result.code === 'bot_blocked'
            ? 'YouTube Music is bot-blocking this server right now.'
            : 'YouTube Music could not serve this request right now.',
        },
        ...(result.attempts ? { attempts: result.attempts } : {}),
      });
    }
    if (params.action === 'audio')
      res.setHeader('Cache-Control', 'public, s-maxage=1500, stale-while-revalidate=600');
    return res.status(200).json({ action: params.action, ...result });
  } catch {
    return res.status(502).json({
      ok: false,
      action: params.action,
      error: { code: 'upstream', message: 'YouTube Music request failed.' },
    });
  }
}
