// Vercel serverless function: read a PUBLIC playlist/album/track link from
// Spotify, Deezer, Apple Music or YouTube (Music) and return
//   { name, items: [{ title, artist, album? }], source }
// The browser cannot do this itself (Spotify/Apple pages send no CORS
// headers), so the client calls GET /api/import?url=<link> same-origin.
//
// No login, no password, no API keys. Only known service hosts are read:
// the user-supplied URL is parsed for an id and every upstream URL is
// constructed here, so this is not an open proxy / SSRF hole.
//
// Verified live 2026-12-27:
//   Spotify embed page __NEXT_DATA__ entity.trackList (50 tracks playlist)
//   Deezer api.deezer.com/playlist/{id} (+ album/track)
//   Apple album/song via iTunes lookup; playlist via serialized-server-data
//     track-lockup ids -> batch iTunes lookup
//   YouTube playlist via Piped instances, then Invidious instances
//     (Piped currently returns empty relatedStreams; Invidious works)

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const MAX_ITEMS = 1000; // long YouTube playlists / mixes
const MAX_URL_CHARS = 2048;
const MAX_UPSTREAM_BYTES = 4 * 1024 * 1024; // embed/share pages; JSON is far smaller
const MAX_JSON_BYTES = 2 * 1024 * 1024;
// Best-effort per-IP rate limit (serverless instances are ephemeral,
// so this bounds abuse per warm instance; it is not a quota system).
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 30;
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
export const importLimits = { MAX_URL_CHARS, MAX_UPSTREAM_BYTES, MAX_JSON_BYTES, RATE_MAX, RATE_WINDOW_MS };

const clean = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

function toItem(title, artist, album, duration) {
  const t = clean(title);
  if (!t || /^\[(deleted|private) video\]$/i.test(t)) return null;
  const item = { title: t, artist: clean(artist) || 'Unknown artist' };
  const a = clean(album);
  if (a) item.album = a;
  const d = Number(duration);
  if (Number.isFinite(d) && d > 0) item.duration = Math.round(d);
  return item;
}

function finish(name, items, source) {
  const list = items.filter(Boolean).slice(0, MAX_ITEMS);
  if (!list.length) {
    const err = new Error(
      `No songs could be read from that ${source} link. It may be private — ` +
      'make it public, or export it as CSV/JSON and import the file instead.',
    );
    err.status = 422;
    throw err;
  }
  return { name: clean(name) || `${source} import`, items: list, source };
}

async function fetchText(url, ms = 12000, maxBytes = MAX_UPSTREAM_BYTES) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length')) || 0;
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

async function fetchJson(url, ms = 12000) {
  return JSON.parse(await fetchText(url, ms, MAX_JSON_BYTES));
}

/* ---------------- Spotify ---------------- */

function findEntity(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 14) return null;
  if (Array.isArray(node.trackList) && node.trackList.length) return node;
  if (node.type === 'track' && (node.title || node.name)) return node;
  for (const v of Object.values(node)) {
    const hit = findEntity(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

const spotifyArtist = (t) =>
  clean(t?.subtitle) ||
  (Array.isArray(t?.artists) ? t.artists.map((a) => a?.name).filter(Boolean).join(', ') : '') ||
  (Array.isArray(t?.authors) ? t.authors.map((a) => a?.name).filter(Boolean).join(', ') : '');

export async function importSpotify(kind, id) {
  const html = await fetchText(`https://open.spotify.com/embed/${kind}/${id}`);
  const nextData = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!nextData) throw new Error('Spotify page did not contain playlist data.');
  const parsed = JSON.parse(nextData);
  // Private playlists 404 on the public embed page (verified 2026-12-28
  // with a real user playlist): say so plainly instead of a generic error.
  if (parsed?.props?.pageProps?.status === 404) {
    const err = new Error(
      'This Spotify playlist is private, so no app can read it from the link. ' +
      'In Spotify open the playlist, tap … and choose "Make public", then paste the link again — ' +
      'or transfer it with your Spotify login at tunemymusic.com and import the share link here.',
    );
    err.status = 422;
    throw err;
  }
  const entity = findEntity(parsed);
  if (!entity) throw new Error('Spotify page did not contain playlist data.');
  if (Array.isArray(entity.trackList) && entity.trackList.length) {
    const album = kind === 'album' ? clean(entity.name || entity.title) : undefined;
    return finish(
      entity.name || entity.title || 'Spotify playlist',
      entity.trackList.map((t) => toItem(t?.title ?? t?.name, spotifyArtist(t), album)),
      'Spotify',
    );
  }
  // Single track embed: the entity itself is the song.
  return finish(entity.title || entity.name, [toItem(entity.title || entity.name, spotifyArtist(entity))], 'Spotify');
}

/* ---------------- Deezer ---------------- */

export async function importDeezer(kind, id) {
  if (kind === 'track') {
    const t = await fetchJson(`https://api.deezer.com/track/${id}`);
    if (t?.error) throw new Error('Deezer could not read that track.');
    return finish(t.title, [toItem(t.title, t.artist?.name, t.album?.title)], 'Deezer');
  }
  let next = `https://api.deezer.com/${kind}/${id}`;
  let name = kind === 'album' ? 'Deezer album' : 'Deezer playlist';
  let albumName;
  const items = [];
  while (next && items.length < MAX_ITEMS) {
    const json = await fetchJson(next);
    if (json?.error) {
      throw new Error('Deezer could not read that link (it may be private). Export it as CSV/JSON and import the file instead.');
    }
    if (json?.title) {
      name = json.title;
      if (kind === 'album') albumName = json.title;
    }
    const page = json?.tracks?.data ?? json?.data ?? [];
    for (const t of page) items.push(toItem(t?.title, t?.artist?.name, t?.album?.title || albumName));
    next = json?.tracks?.next ?? null;
  }
  return finish(name, items, 'Deezer');
}

/* ---------------- Apple Music ---------------- */

async function itunesLookup(ids, country, extra = '') {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).join(',');
    const json = await fetchJson(
      `https://itunes.apple.com/lookup?id=${chunk}&country=${country}${extra}`,
    );
    out.push(...(json?.results || []));
  }
  return out;
}

export async function importAppleAlbum(albumId, songId, country = 'us') {
  if (songId) {
    const [song] = await itunesLookup([songId], country);
    return finish(song?.trackName, [toItem(song?.trackName, song?.artistName, song?.collectionName)], 'Apple Music');
  }
  const results = await itunesLookup([albumId], country, '&entity=song&limit=200');
  const collection = results.find((r) => r.wrapperType === 'collection');
  const songs = results.filter((r) => r.wrapperType === 'track' && r.kind === 'song');
  return finish(
    collection?.collectionName || songs[0]?.collectionName || 'Apple Music album',
    songs.map((s) => toItem(s.trackName, s.artistName, s.collectionName)),
    'Apple Music',
  );
}

export async function importApplePlaylist(url, country = 'us') {
  // url is validated by the dispatcher to be music.apple.com/.../playlist/...
  const html = await fetchText(url);
  const name =
    clean(html.match(/<meta property="og:title" content="([^"]+)"/)?.[1])?.replace(/\s+on Apple Music$/i, '') ||
    clean(html.match(/<title>([^<]+)<\/title>/)?.[1]?.replace(/\s*[-–]\s*Playlist\s*[-–]\s*Apple Music\s*$/i, '')) ||
    'Apple Music playlist';
  const serialized = html.match(/<script[^>]+id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!serialized) throw new Error('Apple Music page did not contain playlist data.');
  const data = JSON.parse(serialized);
  // Track rows appear in playlist order as track-lockup nodes carrying the
  // song's storeAdamID; titles/artists are resolved cleanly via lookup.
  const ids = [];
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.id === 'string' && node.id.startsWith('track-lockup')) {
      const adamId = node.contentDescriptor?.identifiers?.storeAdamID || node.id.split(' - ').pop();
      if (adamId && /^\d+$/.test(String(adamId)) && !seen.has(String(adamId))) {
        seen.add(String(adamId));
        ids.push(String(adamId));
      }
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(data);
  if (!ids.length) throw new Error('Apple Music page did not contain playlist tracks.');
  const results = await itunesLookup(ids.slice(0, MAX_ITEMS), country);
  const byId = new Map(results.map((r) => [String(r.trackId), r]));
  const items = ids.map((id) => {
    const s = byId.get(id);
    return s ? toItem(s.trackName, s.artistName, s.collectionName) : null;
  });
  return finish(name, items, 'Apple Music');
}

/* ---------------- YouTube / YouTube Music ---------------- */

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://api.piped.yt',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.leptons.xyz',
  'https://piped-api.garudalinux.org',
  'https://api.piped.private.coffee',
  'https://pipedapi.ducks.party',
];
const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://invidious.jing.rocks',
  'https://iv.melmac.space',
  'https://invidious.privacyredirect.com',
];

const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function cleanVideoTitle(title, uploader, duration) {
  let t = clean(title)
    .replace(/\s*[\[(][^\])]*\b(official|oficial|video|audio|lyrics?|visualizer|hd|4k)\b[^\])]*[\])]\s*/gi, ' ')
    .replace(/\s*\|\s*official.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  let artist = clean(uploader).replace(/\s*-\s*Topic$/i, '').replace(/\s*VEVO$/i, '').trim();
  // "Artist - Title" uploads: split when the uploader is generic or matches.
  const dash = t.match(/^(.{2,60}?)\s+[-–—]\s+(.+)$/);
  if (dash && (!artist || /^(various|unknown)/i.test(artist) ||
      fold(dash[1]).includes(fold(artist)) || fold(artist).includes(fold(dash[1])))) {
    artist = dash[1].trim();
    t = dash[2].trim();
  }
  return toItem(t, artist, undefined, duration);
}

export async function importYouTubePlaylist(playlistId) {
  const errors = [];
  // Piped first, following nextpage tokens so long playlists (the
  // whole point for YouTube Music listeners) are not cut at page one.
  for (const base of PIPED_INSTANCES) {
    try {
      const items = [];
      let name = 'YouTube playlist';
      let nextpage = null;
      const seenTokens = new Set();
      for (let page = 0; page < 20 && items.length < MAX_ITEMS; page++) {
        const url = page === 0
          ? `${base}/playlists/${encodeURIComponent(playlistId)}`
          : `${base}/nextpage/playlists/${encodeURIComponent(playlistId)}?nextpage=${encodeURIComponent(nextpage)}`;
        const json = await fetchJson(url, 10000);
        if (page === 0 && json?.name) name = json.name;
        const streams = json?.relatedStreams || [];
        for (const v of streams) {
          const item = cleanVideoTitle(v.title, v.uploaderName, v.duration);
          if (item) items.push(item);
        }
        nextpage = json?.nextpage || null;
        if (!streams.length || !nextpage || seenTokens.has(nextpage)) break;
        seenTokens.add(nextpage);
      }
      if (items.length) return finish(name, items, 'YouTube');
      errors.push(`${base}: empty`);
    } catch (e) { errors.push(`${base}: ${e.message}`); }
  }
  // Invidious with continuation tokens, same idea.
  for (const base of INVIDIOUS_INSTANCES) {
    try {
      const items = [];
      let name = 'YouTube playlist';
      let continuation = null;
      const seenTokens = new Set();
      for (let page = 0; page < 20 && items.length < MAX_ITEMS; page++) {
        const url = `${base}/api/v1/playlists/${encodeURIComponent(playlistId)}` +
          (continuation ? `?continuation=${encodeURIComponent(continuation)}` : '');
        const json = await fetchJson(url, 10000);
        if (page === 0 && json?.title) name = json.title;
        const videos = json?.videos || [];
        for (const v of videos) {
          const item = cleanVideoTitle(v.title, v.author, v.lengthSeconds);
          if (item) items.push(item);
        }
        continuation = json?.continuation || null;
        if (!videos.length || !continuation || seenTokens.has(continuation)) break;
        seenTokens.add(continuation);
      }
      if (items.length) return finish(name, items, 'YouTube');
      errors.push(`${base}: empty`);
    } catch (e) { errors.push(`${base}: ${e.message}`); }
  }
  const err = new Error(
    'YouTube playlist could not be read right now (all public reader instances failed). ' +
    'Export it as CSV (e.g. via TuneMyMusic or Soundiiz) and import the file instead.',
  );
  err.status = 502;
  err.detail = errors.join('; ');
  throw err;
}

/** A single YouTube / YouTube Music video link (long mixes, rain
 *  recordings): read title + channel via oEmbed, then Piped/Invidious. */
export async function importYouTubeVideo(videoId) {
  try {
    const json = await fetchJson(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      8000,
    );
    const item = cleanVideoTitle(json?.title, json?.author_name);
    if (item) return finish(item.title, [item], 'YouTube');
  } catch { /* fall through to reader instances */ }
  for (const base of PIPED_INSTANCES) {
    try {
      const json = await fetchJson(`${base}/streams/${encodeURIComponent(videoId)}`, 8000);
      const item = cleanVideoTitle(json?.title, json?.uploader, json?.duration);
      if (item) return finish(item.title, [item], 'YouTube');
    } catch { /* next instance */ }
  }
  for (const base of INVIDIOUS_INSTANCES) {
    try {
      const json = await fetchJson(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, 8000);
      const item = cleanVideoTitle(json?.title, json?.author, json?.lengthSeconds);
      if (item) return finish(item.title, [item], 'YouTube');
    } catch { /* next instance */ }
  }
  const err = new Error(
    'That YouTube video could not be read right now. ' +
    'Download the recording and add it under Local Files instead.',
  );
  err.status = 502;
  throw err;
}

/* ---------------- TuneMyMusic share ---------------- */
// A public TuneMyMusic share page embeds its tracklist in the page payload
// (name/artist/album per song). Reading a public share link needs no
// account and no key — paste the link, get the songs.
export async function importTuneMyMusicShare(id) {
  const html = await fetchText(`https://www.tunemymusic.com/share/${id}`);
  const name = clean(html.match(/<meta property="og:title" content="([^"]+)"/)?.[1])
    ?.replace(/\s*\|\s*Tune My Music$/i, '') || 'TuneMyMusic playlist';
  const flat = html.replace(/\\"/g, '"').replace(/\\u0026/g, '&');
  const items = [];
  const seen = new Set();
  const re = /"name":"((?:[^"\\]|\\.){1,200})","album":"((?:[^"\\]|\\.){0,200})","image":"[^"]*","artist":"((?:[^"\\]|\\.){1,200})"/g;
  let m;
  while ((m = re.exec(flat)) && items.length < MAX_ITEMS) {
    const un = (x) => { try { return JSON.parse(`"${x}"`); } catch { return x; } };
    const item = toItem(un(m[1]), un(m[3]), un(m[2]));
    const key = item ? `${item.title}|${item.artist}`.toLowerCase() : '';
    if (item && !seen.has(key)) { seen.add(key); items.push(item); }
  }
  return finish(name, items, 'TuneMyMusic');
}

/* ---------------- dispatcher ---------------- */

export async function importFromUrl(rawUrl) {
  const raw = clean(rawUrl);
  if (!raw) { const e = new Error('Paste a playlist link first.'); e.status = 400; throw e; }
  if (raw.length > MAX_URL_CHARS) { const e = new Error('That link is too long.'); e.status = 414; throw e; }

  // spotify:playlist:ID / spotify:album:ID / spotify:track:ID URIs
  const uri = raw.match(/^spotify:(playlist|album|track):([A-Za-z0-9]{1,64})$/);
  if (uri) return importSpotify(uri[1], uri[2]);

  let url;
  try {
    url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
  } catch {
    const e = new Error('That does not look like a valid link.'); e.status = 400; throw e;
  }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const path = url.pathname;

  if (host === 'open.spotify.com' || host === 'play.spotify.com') {
    const m = path.match(/\/(?:intl-[a-z]{2}\/|embed\/)?(playlist|album|track)\/([A-Za-z0-9]{1,64})/);
    if (m) return importSpotify(m[1], m[2]);
  }
  if (host === 'deezer.com' || host.endsWith('.deezer.com')) {
    const m = path.match(/\/(?:[a-z]{2}\/)?(playlist|album|track)\/(\d{1,20})/);
    if (m) return importDeezer(m[1], m[2]);
  }
  if (host === 'music.apple.com' || host === 'itunes.apple.com') {
    const country = (path.match(/^\/([a-z]{2})\//)?.[1] || 'us').toLowerCase();
    if (/\/playlist\//.test(path) && /pl\.[A-Za-z0-9]+/.test(path)) {
      return importApplePlaylist(`https://music.apple.com${path}`, country);
    }
    const album = path.match(/\/album\/(?:[^/]+\/)?(\d+)/);
    if (album) return importAppleAlbum(album[1], url.searchParams.get('i'), country);
    const song = path.match(/\/song\/(?:[^/]+\/)?(\d+)/);
    if (song) return importAppleAlbum(null, song[1], country);
  }
  if (host === 'tunemymusic.com') {
    const m = path.match(/^\/share\/([A-Za-z0-9_-]{1,128})/);
    if (m) return importTuneMyMusicShare(m[1]);
  }
  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'm.youtube.com') {
    const list = url.searchParams.get('list');
    if (list && /^[A-Za-z0-9_-]{1,128}$/.test(list)) return importYouTubePlaylist(list);
    const v = url.searchParams.get('v') ||
      path.match(/^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{6,})/)?.[1];
    if (v) return importYouTubeVideo(v);
  }
  if (host === 'youtu.be') {
    const listId = url.searchParams.get('list');
    if (listId && /^[A-Za-z0-9_-]{1,128}$/.test(listId)) return importYouTubePlaylist(listId);
    const v = path.match(/^\/([A-Za-z0-9_-]{6,})/)?.[1];
    if (v) return importYouTubeVideo(v);
  }

  const e = new Error(
    'Unsupported link. Paste a public Spotify, Deezer, Apple Music, YouTube Music or TuneMyMusic share ' +
    'playlist/album link — or import an export file (CSV/JSON/XML) instead.',
  );
  e.status = 400;
  throw e;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const ip = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '')
    .split(',')[0].trim();
  const limit = rateLimit(ip);
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    return res.status(429).json({ error: 'Too many import requests. Wait a minute and try again.' });
  }
  const url = req.query?.url;
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Missing ?url= playlist link.' });
  }
  if (url.length > MAX_URL_CHARS) {
    return res.status(414).json({ error: 'That link is too long.' });
  }
  try {
    const result = await importFromUrl(url);
    return res.status(200).json(result);
  } catch (e) {
    return res.status(e.status || 502).json({ error: e.message || 'Import failed.' });
  }
}
