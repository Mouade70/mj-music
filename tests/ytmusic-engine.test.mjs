import './ts-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const api = await import('../api/ytmusic.js');
const client = await import('../src/engine/ytmusic.ts');
const { dedupeAcrossSources } = await import('../src/engine/search.ts');
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/* ---------- server: client ladder ---------- */

test('player client ladder: LastWave order, ANDROID/IOS last (GVS 1MiB wall without PO token)', () => {
  assert.deepEqual(api.PLAYER_CLIENTS.map((c) => `${c.name} ${c.version}`), [
    'VISIONOS 0.1', 'VISIONOS 1.02', 'ANDROID_VR 1.65.10',
    'TVHTML5_SIMPLY 1.0', 'IOS_PRODUCER 0.10',
    'ANDROID 20.10.38', 'IOS 20.10.4',
  ]);
});

test('search filters exist for songs/artists/albums', () => {
  assert.ok(api.SEARCH_FILTERS.songs && api.SEARCH_FILTERS.artists && api.SEARCH_FILTERS.albums);
});

/* ---------- server: bot-block classification + cooldown ---------- */

test('classifyPlayability: bot block vs unavailable vs ok', () => {
  assert.equal(api.classifyPlayability({ playabilityStatus: { status: 'OK' } }), 'ok');
  assert.equal(api.classifyPlayability({
    playabilityStatus: { status: 'LOGIN_REQUIRED', reason: "Sign in to confirm you're not a bot" },
  }), 'bot_blocked');
  assert.equal(api.classifyPlayability({
    playabilityStatus: { status: 'UNPLAYABLE', reason: "Sign in to confirm you're not a bot" },
  }), 'bot_blocked');
  assert.equal(api.classifyPlayability({
    playabilityStatus: { status: 'UNPLAYABLE', reason: 'This video is private' },
  }), 'unavailable');
  assert.equal(api.isBotBlockedHttp(403), true);
  assert.equal(api.isBotBlockedHttp(500), false);
});

const jsonResponse = (obj, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  body: null,
  text: async () => (typeof obj === 'string' ? obj : JSON.stringify(obj)),
});

test('resolvePlayer: all clients bot-blocked -> structured bot_blocked + cooldown skips re-asking', async () => {
  api.resetClientHealth(); api.resetBootstrap();
  let playerCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('/youtubei/v1/player')) {
      playerCalls++;
      return jsonResponse({
        playabilityStatus: { status: 'LOGIN_REQUIRED', reason: "Sign in to confirm you're not a bot" },
      });
    }
    return jsonResponse('<html>stub</html>'); // bootstrap page, no visitor data
  };
  const first = await api.resolvePlayer(fetchImpl, 'dQw4w9WgXcQ');
  assert.equal(first.ok, false);
  assert.equal(first.code, 'bot_blocked');
  assert.equal(playerCalls, api.PLAYER_CLIENTS.length);
  const second = await api.resolvePlayer(fetchImpl, 'dQw4w9WgXcQ');
  assert.equal(second.ok, false);
  assert.equal(second.code, 'bot_blocked');
  assert.equal(playerCalls, api.PLAYER_CLIENTS.length, 'cooldown: no upstream calls repeated');
  assert.ok(second.attempts.every((a) => a.result === 'cooldown'));
  api.resetClientHealth();
});

test('resolvePlayer: first healthy client wins, ladder stops there', async () => {
  api.resetClientHealth(); api.resetBootstrap();
  const seen = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('/youtubei/v1/player')) {
      const body = JSON.parse(init.body);
      seen.push(`${body.context.client.clientName} ${body.context.client.clientVersion}`);
      if (seen.length < 3)
        return jsonResponse({ playabilityStatus: { status: 'UNPLAYABLE', reason: 'nope' } });
      return jsonResponse({
        playabilityStatus: { status: 'OK' },
        videoDetails: { lengthSeconds: '200', title: 'Hello', author: 'Adele - Topic' },
        streamingData: {
          expiresInSeconds: '3600',
          adaptiveFormats: [
            { itag: 249, mimeType: 'audio/webm; codecs="opus"', bitrate: 50000, url: 'https://rr1---x.googlevideo.com/videoplayback?expire=9999999999' },
            { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 160000, url: 'https://rr1---x.googlevideo.com/videoplayback?expire=9999999999' },
            { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 130000, signatureCipher: 's=abc' },
          ],
        },
      });
    }
    return jsonResponse('<html>stub</html>');
  };
  const r = await api.resolvePlayer(fetchImpl, 'YQHsXMglC9A');
  assert.equal(r.ok, true);
  assert.equal(r.client, 'ANDROID_VR');
  assert.equal(r.bitrate, 160000);
  assert.equal(r.artist, 'Adele');
  assert.deepEqual(seen, ['VISIONOS 0.1', 'VISIONOS 1.02', 'ANDROID_VR 1.65.10']);
  api.resetClientHealth();
});

test('pickAudioFormat: quality cap, ciphered skipped, foreign hosts rejected, muxed last', () => {
  const json = {
    videoDetails: { lengthSeconds: '100' },
    streamingData: {
      adaptiveFormats: [
        { itag: 251, mimeType: 'audio/webm', bitrate: 160000, url: 'https://a.googlevideo.com/v?expire=9999999999' },
        { itag: 249, mimeType: 'audio/webm', bitrate: 60000, url: 'https://a.googlevideo.com/v2?expire=9999999999' },
        { itag: 140, mimeType: 'audio/mp4', bitrate: 130000, url: 'https://evil.example.com/v' },
      ],
      formats: [
        { itag: 18, mimeType: 'video/mp4', bitrate: 500000, url: 'https://a.googlevideo.com/muxed' },
      ],
    },
  };
  assert.equal(api.pickAudioFormat(json, 'high').bitrate, 160000);
  assert.equal(api.pickAudioFormat(json, 'low').bitrate, 60000);
  const muxedOnly = { streamingData: { adaptiveFormats: [], formats: json.streamingData.formats } };
  assert.equal(api.pickAudioFormat(muxedOnly, 'high').itag, 18);
  assert.equal(api.pickAudioFormat({ streamingData: {} }, 'high'), null);
});

/* ---------- server: parsing fixtures ---------- */

const songRow = {
  musicResponsiveListItemRenderer: {
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [
        { text: 'Hello', navigationEndpoint: { watchEndpoint: { videoId: 'YQHsXMglC9A' } } },
      ] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [
        { text: 'Adele', navigationEndpoint: { browseEndpoint: {
          browseId: 'UCsRM0YB_dabtEPGPTKo-gcw',
          browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' } },
        } } },
        { text: ' • ' },
        { text: '25', navigationEndpoint: { browseEndpoint: {
          browseId: 'MPREb_testalbum',
          browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' } },
        } } },
        { text: ' • ' },
        { text: '4:56' },
      ] } } },
    ],
    thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/x.jpg' }] } } },
  },
};

test('parseSearchResponse: song row normalized, no YouTube thumbnail leaks', () => {
  const r = api.parseSearchResponse({ contents: [songRow] });
  assert.equal(r.songs.length, 1);
  assert.deepEqual(
    { ...r.songs[0] },
    {
      kind: 'song', videoId: 'YQHsXMglC9A', browseId: null, title: 'Hello',
      artist: 'Adele', artistBrowseId: 'UCsRM0YB_dabtEPGPTKo-gcw',
      album: '25', albumBrowseId: 'MPREb_testalbum', duration: 296,
      year: null, explicit: 'unknown',
    },
  );
  assert.ok(!JSON.stringify(r).includes('ytimg'));
});

test('parseNextResponse + parseBrowseResponse fixtures', () => {
  const next = api.parseNextResponse({ contents: [{ playlistPanelVideoRenderer: {
    videoId: 'abcdefghijk',
    title: { runs: [{ text: 'Someone Like You' }] },
    longBylineText: { runs: [{ text: 'Adele', navigationEndpoint: { browseEndpoint: { browseId: 'UCsRM0YB_dabtEPGPTKo-gcw' } } }] },
    lengthText: { runs: [{ text: '4:45' }] },
  } }] });
  assert.equal(next.songs[0].title, 'Someone Like You');
  assert.equal(next.songs[0].duration, 285);
  const browse = api.parseBrowseResponse({
    header: { musicImmersiveHeaderRenderer: { title: { runs: [{ text: 'Jul' }] } } },
    contents: [songRow],
  });
  assert.equal(browse.name, 'Jul');
  assert.equal(browse.songs.length, 1);
});

test('parseBootstrap extracts visitor data when present, nulls on stub', () => {
  const html = 'ytcfg.set({"VISITOR_DATA":"abc123","INNERTUBE_CLIENT_VERSION":"1.2.3","INNERTUBE_API_KEY":"key"});';
  assert.deepEqual(api.parseBootstrap(html),
    { visitorData: 'abc123', webVersion: '1.2.3', webKey: 'key' });
  assert.deepEqual(api.parseBootstrap('<html>stub</html>'),
    { visitorData: null, webVersion: null, webKey: null });
});

/* ---------- server: validation + rate limit ---------- */

test('validateParams: strict ids, query length, enums', () => {
  assert.ok(api.validateParams({ action: 'player', videoId: 'dQw4w9WgXcQ' }).videoId);
  assert.ok(api.validateParams({ action: 'player', videoId: 'short' }).error);
  assert.ok(api.validateParams({ action: 'player', videoId: 'dQw4w9WgXcQ/../etc' }).error);
  assert.ok(api.validateParams({ action: 'search', q: 'x'.repeat(121) }).error);
  assert.ok(api.validateParams({ action: 'search', q: 'adele', filter: 'bogus' }).error);
  assert.ok(api.validateParams({ action: 'browse', browseId: 'https://evil.example' }).error);
  assert.ok(api.validateParams({ action: 'proxy', url: 'https://example.com' }).error);
});

test('rateLimit bounds per IP and recovers after the window', () => {
  const ip = `test-${Date.now()}`;
  for (let i = 0; i < api.ytmusicLimits.RATE_MAX; i++)
    assert.equal(api.rateLimit(ip).ok, true);
  const blocked = api.rateLimit(ip);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfter >= 1);
  assert.equal(api.rateLimit(ip, Date.now() + api.ytmusicLimits.RATE_WINDOW_MS + 1).ok, true);
});

test('handler: bad request 400, wrong method 405, never an open proxy', async () => {
  const run = async (req) => {
    let code; let body;
    const res = { setHeader() {}, status(c) { code = c; return this; }, json(b) { body = b; return this; } };
    await api.default(req, res);
    return { code, body };
  };
  const bad = await run({ method: 'GET', headers: {}, query: { action: 'player', videoId: 'nope' } });
  assert.equal(bad.code, 400);
  assert.equal(bad.body.error.code, 'bad_request');
  const post = await run({ method: 'POST', headers: {}, query: {} });
  assert.equal(post.code, 405);
});

/* ---------- client: health cooldown ---------- */

test('client health: bot_blocked earns session cooldown, success clears', () => {
  client.resetYtMusicState();
  assert.equal(client.ytHealth().available, true);
  const now = Date.now();
  client.noteYtFailure('bot_blocked', 'catalog', now);
  const h = client.ytHealth('catalog', now + 1000);
  assert.equal(h.available, false);
  assert.equal(h.code, 'bot_blocked');
  assert.ok(h.retryInMs > client.YT_COOLDOWN_MS - 2000);
  assert.equal(client.ytHealth('catalog', now + client.YT_COOLDOWN_MS + 1).available, true);
  client.noteYtFailure('upstream', 'catalog', now);
  assert.equal(client.ytHealth('catalog', now + 31_000).available, true, 'transient failure: short cooldown');
  client.noteYtFailure('bot_blocked', 'catalog', now);
  client.noteYtSuccess('catalog');
  assert.equal(client.ytHealth('catalog', now).available, true);
  // Scopes are independent (live 2026-12-30: player bot-blocked from
  // Vercel while search/next/browse answer): a player block must not
  // disable catalogue search/radio.
  client.noteYtFailure('bot_blocked', 'player', now);
  assert.equal(client.ytHealth('player', now).available, false);
  assert.equal(client.ytHealth('catalog', now).available, true);
  client.resetYtMusicState();
});

test('client mapping: no cover, no badge claim, ids preserved', () => {
  const t = client.ytItemToTrack({
    kind: 'song', videoId: 'YQHsXMglC9A', browseId: null, title: 'Hello',
    artist: 'Adele', artistBrowseId: 'UCx', album: '25', albumBrowseId: 'MPREb_y',
    duration: 296, year: null, explicit: 'unknown',
  });
  assert.equal(t.source, 'ytmusic');
  assert.equal(t.cover, '');
  assert.equal(t.verified, undefined);
  assert.equal(t.ytVideoId, 'YQHsXMglC9A');
  const a = client.ytItemToArtist({ kind: 'artist', browseId: 'UCx', title: 'Jul' });
  assert.ok(a.id.startsWith('ytartist:UCx:'));
});

/* ---------- integration: dedupe keeps both playback routes ---------- */

test('dedupeAcrossSources: YTM winner keeps Saavn streams, Saavn winner keeps videoId', () => {
  const saavn = {
    id: 'saavn:1', source: 'saavn', sourceId: '1', title: 'Hello', artist: 'Adele',
    cover: 'https://c.saavncdn.com/x.jpg', duration: 296, explicit: 'unknown',
    streams: { '320kbps': 'https://saavn.example/320' },
  };
  const ytm = {
    id: 'ytmusic:YQHsXMglC9A', source: 'ytmusic', sourceId: 'YQHsXMglC9A',
    ytVideoId: 'YQHsXMglC9A', title: 'Hello', artist: 'Adele', album: '25',
    cover: '', duration: 296, explicit: 'unknown',
  };
  const [merged] = dedupeAcrossSources([saavn, ytm]);
  assert.equal(merged.ytVideoId, 'YQHsXMglC9A');
  assert.equal(merged.streams['320kbps'], 'https://saavn.example/320');
  assert.equal(merged.cover, 'https://c.saavncdn.com/x.jpg');
});

/* ---------- integration: fallback order in store/search ---------- */

test('playback: exact video first, direct copy last resort, unavailable last', () => {
  const store = read('src/store.ts');
  const ytFirst = store.indexOf('pushCand(ytUrl)');
  const ladder = store.indexOf('cappedCandidates(track, get().quality).slice(0, 2).forEach(pushCand)');
  const unavailable = store.lastIndexOf("error: 'unavailable'");
  assert.ok(ytFirst > 0 && ladder > 0, 'ladder present for non-exact tracks');
  assert.match(store, /exactVideoId && invUrl/);
  assert.ok(unavailable > ladder, 'unavailable only after ladder');
  assert.match(store, /matchYtVideo\(track\)/);
  assert.match(store, /ytRadio\(t, 24\)/);
  assert.match(store, /ytRadio\(track, 20\)/);
  // Downloads/local keep priority: YTM only when no blob resolved.
  assert.match(store, /ytMatchEligible = track\.source !== 'local' && !blobUrl/);
});

test('search merges YTM and keeps registry/artwork pipeline; browse falls back', () => {
  const search = read('src/engine/search.ts');
  assert.match(search, /searchYtMusic\(q, 'all'\)/);
  assert.match(search, /\.\.\.ytm\.tracks/);
  const saavn = read('src/engine/saavn.ts');
  assert.match(saavn, /id\.startsWith\('ytartist:'\)/);
  assert.match(saavn, /getOfficialArtistPage\(name\)/);
  assert.match(saavn, /id\.startsWith\('ytalbum:'\)/);
});

test('design polish present, reduced-motion + lite respected, no purple', () => {
  const css = read('src/styles.css');
  const block = css.slice(css.indexOf('LastWave-inspired kinetic polish'));
  assert.match(block, /np-ambient-drift/);
  assert.match(block, /prefers-reduced-motion:reduce/);
  assert.match(block, /html\.mj-lite \.np-bg/);
  assert.doesNotMatch(block, /purple|#8b5cf6|#a855f7/i);
});

test('docs credit LastWave and state the bot-block honestly', () => {
  assert.match(read('docs/CREDITS.md'), /LastWave/);
  const doc = read('docs/LASTWAVE_ENGINE.md');
  assert.match(doc, /bot-block/i);
  assert.match(doc, /VISIONOS 0\.1/);
  assert.match(doc, /web only/i);
});
