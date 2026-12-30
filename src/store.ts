import { create } from 'zustand';
import type { Track, Quality } from './types';
import { streamFor, streamCandidates, suggestions, resolveSong, searchSongsRaw, matchScore } from './engine/saavn';
import { norm, primaryArtist } from './engine/text';
import { audiusMatch } from './engine/audius';
import { addHistory, logEvent } from './db';
import { objectUrlFor } from './engine/downloads';
// Local-file engine (metadata parsers + FLAC) loads only when a
// local track actually plays, not on app open.
const localObjectUrlFor = (trackId: string, fresh = false, forceTranscode = false) =>
  import('./engine/local').then((m) => m.localObjectUrlFor(trackId, fresh, forceTranscode));
import { RequestGuard } from './engine/cache';
import { enrichArtwork, sizedArt, stripYouTubeThumb } from './engine/artwork';
import {
  effectiveQuality as cappedQuality, getLowDataState, isLowDataActive,
  notePlaybackStall, setLowDataMode as setLowDataModePref, subscribeLowData,
  type LowDataMode,
} from './engine/lowdata';
import { nativePlayer, nativePlayerAvailable } from './engine/nativePlayer';
// YTM/Invidious are playback fallbacks, not first paint: load their
// chunks only when a track actually needs them (was ~35KB preloaded
// on every open, including in the APK where YTM matching is skipped
// for native playback).
type YtModule = typeof import('./engine/ytmusic');
type InvModule = typeof import('./engine/invidious');
let ytMod: YtModule | null = null;
let invMod: InvModule | null = null;
const loadYt = (): Promise<YtModule> =>
  ytMod ? Promise.resolve(ytMod) : import('./engine/ytmusic').then((m) => (ytMod = m));
const loadInv = (): Promise<InvModule> =>
  invMod ? Promise.resolve(invMod) : import('./engine/invidious').then((m) => (invMod = m));
const matchYtVideo = (t: Track) => loadYt().then((m) => m.matchYtVideo(t));
const ytRadio = (t: Track, n: number) => loadYt().then((m) => m.ytRadio(t, n));
const invidiousAudioUrl = (id: string, low: boolean) =>
  loadInv().then((m) => m.invidiousAudioUrl(id, low));
// Evict only if the module (and its cache) was ever loaded.
const evictInvidiousAudio = (id: string | null) => { invMod?.evictInvidiousAudio(id); };
import {
  setYtEmbedEvents, ytEmbedPlay, ytEmbedPause, ytEmbedResume,
  ytEmbedSeek, ytEmbedStop, ytEmbedTime,
} from './engine/ytEmbed';

export type Repeat = 'off' | 'all' | 'one';
interface PlayerState {
  queue: Track[]; index: number; playing: boolean; loading: boolean;
  position: number; duration: number; shuffle: boolean; repeat: Repeat;
  quality: Quality; error: string | null; radio: boolean;
  /** Official YouTube embed is the active playback surface (last
   *  ladder rung; plays from the user's IP). App renders the visible
   *  embed player while this is set. */
  embedVideoId: string | null;
  /** Low-data: mode is the user's Auto/On/Off choice, active is the
   *  resolved state, effectiveQuality is quality capped at 96kbps
   *  while active (the saved preference itself is never rewritten). */
  lowDataMode: LowDataMode; lowDataActive: boolean; effectiveQuality: Quality;
  setLowDataMode: (m: LowDataMode) => void;
  playTracks: (tracks: Track[], start?: number, shuffle?: boolean) => void;
  playTrack: (t: Track, context?: Track[]) => void;
  play: () => void; pause: () => void;
  toggle: () => void; next: (auto?: boolean) => void; prev: () => void;
  seek: (s: number) => void; setShuffle: (v: boolean) => void; cycleRepeat: () => void; setRepeat: (r: Repeat) => void;
  setQuality: (q: Quality) => void; enqueueNext: (t: Track) => void;
  jumpTo: (i: number) => void; startRadio: (t: Track) => Promise<void>;
  clearError: () => void; eq: string; setEq: (v: string) => void;
  /** Advanced EQ (Vivi-style simple + advanced): 5 custom band gains, dB. */
  eqCustom: number[]; setEqBand: (i: number, db: number) => void;
}
export const audio = new Audio();
audio.preload = 'auto';
audio.setAttribute('playsinline', '');
// Keep the element in the DOM: detached media elements are throttled /
// paused by some mobile browsers when the app leaves the foreground.
if (typeof document !== 'undefined') {
  audio.style.display = 'none';
  (document.body || document.documentElement).appendChild(audio);
}
/** User intent: true from play until an explicit pause/stop. A pause
 *  the user did not ask for (browser backgrounding, interruption,
 *  network stall) is resumed on return/reconnect instead of leaving
 *  the app silently stopped. Lock-screen/headset pause goes through
 *  pause() below, so intent is honoured there too. */
let intendedPlaying = false;
export const isIntendedPlaying = () => intendedPlaying;
let order: number[] = []; // shuffled play order of queue indices
let failures = 0;

// MM001 playback race control. Every loadAndPlay (and every pause) takes a
// new generation; async continuations must still own the current generation
// before committing src/state/history, so rapid switching lets the latest
// request win and stale resolves can never resurrect an earlier track.
const playbackGuard = new RequestGuard();
// Same idea for radio queue mutations (startRadio suggestions / top-ups):
// replacing the queue invalidates pending radio work for the old queue.
const radioGuard = new RequestGuard();
// What audio.src currently holds, and which generation committed it. Media
// element events from a superseded src must not mutate current state.
let committedToken = 0;
let committedTrackId: string | null = null;
let committedSrc = '';
/** True only while loadAndPlay's candidate ladder is running. The
 *  media error handler ignores errors then (ladder owns recovery)
 *  but must act on errors after playback started — `loading` alone
 *  cannot tell them apart because `waiting` also sets it, so a
 *  stream dying mid-song was ignored forever. */
let loadInFlightCount = 0;
const loadInFlight = () => loadInFlightCount > 0;
/** Native ExoPlayer service active (Android APK, http streams). */
let nativeActive = false;
/** Tracks whose native stream already failed once: web ladder only. */
const nativeFailedIds = new Set<string>();
let nativePoll: ReturnType<typeof setInterval> | null = null;
const eqGains = () => {
  const st = usePlayer.getState();
  return st.eq === 'custom' ? st.eqCustom : (EQ_PRESETS[st.eq] || EQ_PRESETS.flat);
};
const isCommitted = () =>
  committedToken !== 0 && playbackGuard.isCurrent(committedToken);

const current = (s: PlayerState) => s.queue[s.index];

/* Low-data stream selection. streamCandidates(track, '96kbps') alone
   does NOT cap anything: its ladder falls back to 160/320, and
   streamFor returns 160 when a track has no 96 variant. While
   low-data is active, pick only <=96kbps variants (96 -> 48 -> 12);
   the single exception is a track with no <=96 variant at all, where
   the lowest available stream beats an unplayable song. Audius has
   one stream of unknown bitrate and stays a last-resort fallback. */
function cappedStreamFor(track: Track, quality: Quality): string | undefined {
  if (!isLowDataActive() || track.source === 'audius' || track.source === 'local')
    return streamFor(track, cappedQuality(quality));
  const s = track.streams || {};
  return s['96kbps'] || s['48kbps'] || s['12kbps'] || streamFor(track, '96kbps');
}
function cappedCandidates(track: Track, quality: Quality): string[] {
  if (!isLowDataActive() || track.source === 'audius' || track.source === 'local')
    return streamCandidates(track, cappedQuality(quality));
  const s = track.streams || {};
  const light = ['96kbps', '48kbps', '12kbps'].map((q) => s[q]).filter(Boolean) as string[];
  if (light.length) return [...new Set(light)];
  const lowest = streamFor(track, '96kbps');
  return lowest ? [lowest] : [];
}

/** audio.play() with one recovery attempt. First failure modes on
    phones: EQ AudioContext still suspended (silent playback),
    a stale blob URL, or crossOrigin='anonymous' left on the element
    from an earlier EQ session refusing a blob: source. Recovery:
    resume the graph, mint a fresh object URL for local files, drop
    crossOrigin for blob sources, reload, play again. */
async function playWithRetry(track: Track, url: string, req: number): Promise<void> {
  const resumeEq = async () => {
    if (eqCtx && eqCtx.state === 'suspended')
      await Promise.race([
        eqCtx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 800)),
      ]);
  };
  await resumeEq();
  const playOrTimeout = () => new Promise<void>((resolve, reject) => {
    // Fast-fail on the element's error event instead of waiting out
    // the timeout on a dead stream; the timeout only bounds stalls.
    // googlevideo first-byte is slow (~4s measured) but a candidate
    // that has not STARTED in 8s is dead for this phone — move the
    // ladder on (next copy / official embed) instead of sitting at
    // 0:00 with a pause icon (Adele, 2026-12-30).
    const timer = setTimeout(() => { cleanup(); reject(new Error('stream-timeout')); }, 6000);
    const onError = () => { cleanup(); reject(new Error('stream-error')); };
    const cleanup = () => { clearTimeout(timer); audio.removeEventListener('error', onError); };
    audio.addEventListener('error', onError);
    audio.play().then(() => {
      // play() can resolve while the element is still starved at
      // 0:00 (slow googlevideo redirect chain). Require real
      // progress within 3.5s, else treat as a stall and fall
      // through to the next rung instead of fake-playing silence.
      const startAt = audio.currentTime;
      const deadline = Date.now() + 2500;
      const check = () => {
        if (!playbackGuard.isCurrent(req)) { cleanup(); resolve(); return; }
        if (audio.currentTime > startAt + 0.05 || audio.ended) { cleanup(); resolve(); return; }
        if (Date.now() > deadline) { cleanup(); reject(new Error('stream-stall')); return; }
        setTimeout(check, 250);
      };
      check();
    }, (e) => { cleanup(); reject(e); });
  });
  try {
    await playOrTimeout();
    return;
  } catch (first) {
    if (!playbackGuard.isCurrent(req)) throw first;
    // Network stream failed/timed out: retrying the SAME url for
    // another 12s is how "some songs don't work" felt — hand over to
    // the candidate ladder (lighter quality / alternate copy) now.
    // Only blob/local sources get an in-place recovery attempt.
    if (!url.startsWith('blob:')) throw first;
    await resumeEq();
    if (url.startsWith('blob:')) {
      audio.removeAttribute('crossorigin');
      // MEDIA_ERR_SRC_NOT_SUPPORTED (4) on a local file = the phone
      // cannot decode the format (FLAC on Galaxy S10e): force the
      // WASM transcode instead of retrying the same bytes.
      const fresh = track.source === 'local'
        ? await localObjectUrlFor(track.id, true, audio.error?.code === 4).catch(() => null) : null;
      audio.src = fresh || url;
      committedSrc = audio.src;
      audio.load();
    }
    await playOrTimeout();
  }
}

let nativeListenerStarted = false;
function startNativeSync(get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  if (!nativeListenerStarted) {
    nativeListenerStarted = true;
    void nativePlayer.addListener('state', (st) => {
      if (!nativeActive) return;
      const cur = usePlayer.getState();
      if (st.type === 'transition' && st.mediaId) {
        const i = cur.queue.findIndex((t) => t.id === st.mediaId);
        if (i >= 0 && i !== cur.index) {
          committedTrackId = st.mediaId;
          usePlayer.setState({ index: i, position: 0, duration: cur.queue[i].duration || 0 });
          addHistory(cur.queue[i]); logEvent('play', cur.queue[i]);
          if (cur.radio && cur.queue.length - i < 4)
            void topUpRadio(() => usePlayer.getState(), (p) => usePlayer.setState(p));
        }
      } else if (st.type === 'ended') {
        intendedPlaying = false;
        usePlayer.setState({ playing: false, loading: false });
        if (cur.radio) cur.next(true);
      } else if (st.type === 'error') {
        // Native queue carries ONE url per track (no candidate
        // ladder): a dead stream there must fall back to the web
        // ladder for the same song, not skip it as "unavailable".
        const failed = cur.queue[cur.index];
        if (failed && !nativeFailedIds.has(failed.id)) {
          nativeFailedIds.add(failed.id);
          nativeActive = false;
          void nativePlayer.stop().catch(() => {});
          void loadAndPlay(() => usePlayer.getState(), (p) => usePlayer.setState(p));
        } else {
          failures++;
          if (failures <= 2 && cur.queue.length > 1) void nativePlayer.next().catch(() => cur.next(true));
          else usePlayer.setState({ playing: false, loading: false, error: 'unavailable' });
        }
      } else {
        usePlayer.setState({ playing: !!st.playing, loading: !!st.loading,
          ...(st.duration ? { duration: st.duration } : {}) });
      }
    }).catch(() => {});
  }
  if (nativePoll) clearInterval(nativePoll);
  nativePoll = setInterval(() => {
    if (!nativeActive) { if (nativePoll) clearInterval(nativePoll); nativePoll = null; return; }
    void nativePlayer.getState().then((st) => {
      if (!nativeActive) return;
      set({ position: st.position || 0, playing: !!st.playing, loading: !!st.loading,
        ...(st.duration ? { duration: st.duration } : {}) });
    }).catch(() => {});
  }, 500);
  void get;
}
let embedPoll: ReturnType<typeof setInterval> | null = null;
function stopEmbed(set: (p: Partial<PlayerState>) => void) {
  if (embedPoll) { clearInterval(embedPoll); embedPoll = null; }
  ytEmbedStop();
  if (usePlayer.getState().embedVideoId) set({ embedVideoId: null });
}
/** Last ladder rung: official YouTube embed (user-IP playback).
 *  Returns true when the embed took over; embed-disabled videos
 *  surface through onError and mark the track unavailable. */
async function startEmbed(
  get: () => PlayerState, set: (p: Partial<PlayerState>) => void,
  track: Track, videoId: string, req: number,
): Promise<boolean> {
  const stale = () => !playbackGuard.isCurrent(req);
  setYtEmbedEvents({
    onState: (st) => {
      if (stale() || current(get())?.id !== track.id) return;
      if (st === 'playing') {
        intendedPlaying = true;
        set({ playing: true, loading: false, error: null });
        setMediaPlaybackState('playing');
      } else if (st === 'paused') {
        if (intendedPlaying) set({ playing: false });
      } else if (st === 'buffering') set({ loading: true });
      else if (st === 'ended') {
        if (get().repeat === 'one') { ytEmbedSeek(0); ytEmbedResume(); }
        else get().next(true);
      }
    },
    onError: () => {
      if (stale() || current(get())?.id !== track.id) return;
      stopEmbed(set);
      intendedPlaying = false;
      set({ playing: false, loading: false, error: 'unavailable' });
      setMediaPlaybackState('none');
    },
  });
  try {
    audio.pause();
    set({ embedVideoId: videoId, loading: true, error: null });
    await ytEmbedPlay(videoId);
    if (stale()) { stopEmbed(set); return false; }
    committedToken = req; committedTrackId = track.id; committedSrc = '';
    addHistory(track); logEvent('play', track);
    updateMediaSession(track);
    failures = 0;
    if (embedPoll) clearInterval(embedPoll);
    embedPoll = setInterval(() => {
      if (!get().embedVideoId) { if (embedPoll) clearInterval(embedPoll); embedPoll = null; return; }
      const t = ytEmbedTime();
      set({ position: t.position, ...(t.duration ? { duration: t.duration } : {}) });
    }, 250);
    return true;
  } catch {
    if (!stale()) stopEmbed(set);
    return false;
  }
}
async function loadAndPlay(get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  loadInFlightCount++;
  try { await loadAndPlayInner(get, set); }
  finally { loadInFlightCount--; }
}
async function loadAndPlayInner(get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  const req = playbackGuard.next();
  const s = get(); const track = current(s);
  if (!track) return;
  intendedPlaying = true;
  stopEmbed(set);
  const stale = () => !playbackGuard.isCurrent(req);
  set({ loading: true, error: null, position: 0, duration: track.duration || 0,
    ...(track.loop ? { repeat: 'one' as Repeat } : {}) });
  // Unlock audio synchronously, still inside the tap's call stack:
  // building/resuming the EQ graph after the IndexedDB awaits below
  // can miss the user-activation window on Android, leaving the
  // context suspended — the element then "plays" in silence.
  if (get().eq !== 'flat' || eqCtx) ensureGraph({ srcAboutToChange: true });
  // Local tracks resolve straight from their own table; opening the
  // downloads DB first only adds latency inside the gesture window.
  let url: string | null | undefined = track.source === 'local'
    ? await localObjectUrlFor(track.id).catch(() => null)
    : await objectUrlFor(track.id).catch(() => null)
      || await localObjectUrlFor(track.id).catch(() => null);
  if (stale()) return;
  // Quality is read at resolve time, not captured at request time, so a
  // quality switch during loading is honoured by this load (MM001).
  if (!url) url = cappedStreamFor(track, get().quality);
  // Re-resolve stale saavn rows (e.g. from library) if streams missing
  if (!url && track.source === 'saavn') {
    const fresh = await resolveSong(track.sourceId).catch(() => null);
    if (stale()) return;
    if (fresh) { url = cappedStreamFor(fresh, get().quality); }
  }
  // YouTube Music first (web only): when the track carries a videoId
  // (album/artist catalogue fill) or confidently matches one, try
  // the YTM stream before the Saavn ladder. Bot-blocked (the usual
  // datacenter outcome) or any other failure simply falls through —
  // 'unavailable' is only ever shown after the whole ladder below
  // is exhausted. Matching itself is catalogue-scoped and runs even
  // while the player scope is bot-blocked, because the videoId is
  // what Invidious/embed play from the user's IP. Direct googlevideo
  // audio (YTM stream + Invidious) is skipped when the EQ graph is
  // active (not CORS-clean, EQ would silence it; Saavn/Audius keep
  // EQ working) — but the official embed bypasses the graph, so a
  // pure-YouTube track with EQ on still plays instead of stranding
  // as unavailable. Downloads/local (blob resolved) and the native
  // player never enter this ladder.
  let ytUrl: string | null = null;
  let ytVideoId: string | null = null;
  // EXACT-VIDEO ENGINE (2026-12-30, Adele still wrong): a track
  // carrying a verified ytVideoId (album/artist catalogue fill,
  // search dedupe) plays THAT recording first — exact-video audio
  // (Invidious ipbypass) -> official embed -> only then any direct
  // Saavn/Audius copy. The previous simplification let the direct
  // copy preempt the videoId, and Saavn's same-title Adele copy is
  // a wrong/tribute recording: that was the bug. InnerTube player
  // URLs are no longer raced here at all: measured with
  // youtubei.js + bgutils-js PO token they are IP-bound and
  // GVS-walled past 1 MiB from Vercel, so they only added ~1.4s
  // of bot-blocked wait. A track with NO videoId and its own
  // direct stream still plays immediately (Believer stays instant);
  // matching only runs when there is no direct stream.
  // Downloaded/local blobs are the user's own file: trusted, first.
  const blobUrl = url && url.startsWith('blob:') ? url : null;
  const directUrl = !blobUrl && url ? url : null;
  const exactVideoId = !blobUrl && track.source !== 'local'
    && !nativePlayerAvailable()
    ? (track.ytVideoId || (track.source === 'ytmusic' ? track.sourceId : null))
    : null;
  const ytMatchEligible = track.source !== 'local' && !blobUrl
    && (!!exactVideoId || !url) && !nativePlayerAvailable();
  const ytDirectEligible = ytMatchEligible && get().eq === 'flat' && !eqCtx;
  let invUrl: string | null = null;
  if (ytMatchEligible) {
    const videoId = exactVideoId || await matchYtVideo(track).catch(() => null);
    if (stale()) return;
    if (videoId) {
      ytVideoId = videoId;
      if (ytDirectEligible)
        invUrl = await invidiousAudioUrl(videoId, isLowDataActive()).catch(() => null);
      if (stale()) return;
    }
  }
  // Exact video, EQ on (googlevideo would be silenced by the graph)
  // or no exact audio: official embed before any same-title copy.
  if (exactVideoId && ytVideoId && !invUrl) {
    if (await startEmbed(get, set, track, ytVideoId, req)) return;
    if (stale()) return;
  }
  if (invUrl) url = invUrl;
  else if (!url && ytUrl) url = ytUrl;
  if (!url && track.source !== 'local') {
    // Audius last among direct streams: user uploads, same-title
    // covers — only after YTM/Invidious/Saavn identity routes fail.
    const alt = await audiusMatch(track.title, track.artist, new Set(), track.duration).catch(() => null);
    if (stale()) return;
    if (alt) url = alt.streamUrl;
  }
  if (!url) {
    if (ytVideoId && await startEmbed(get, set, track, ytVideoId, req)) return;
    if (stale()) return;
    intendedPlaying = false; set({ loading: false, playing: false, error: 'unavailable' }); setMediaPlaybackState('none'); return;
  }
  // MM003: restore the persisted EQ preset before assigning src, so the
  // graph/crossOrigin are in place for this resource from the first byte.
  if (get().eq !== 'flat' || eqCtx) ensureGraph({ srcAboutToChange: true });
  if (stale()) return;
  if (nativePlayerAvailable() && !nativeFailedIds.has(track.id) && /^https?:/.test(url)) {
    const items = s.queue.map((t) => ({
      t, url: t.id === track.id ? url : cappedStreamFor(t, get().quality),
    })).filter((x): x is { t: Track; url: string } => !!x.url && /^https?:/.test(x.url));
    const start = Math.max(0, items.findIndex((x) => x.t.id === track.id));
    try {
      audio.pause();
      await nativePlayer.loadQueue({
        items: items.map(({ t, url: u }) => ({ id: t.id, url: u, title: t.title,
          artist: t.artist, album: t.album || 'MJ Music', artwork: t.cover ? sizedArt(t.cover, 512) : '' })),
        start, repeat: get().repeat, shuffle: get().shuffle, eq: eqGains(),
      });
      if (stale()) return;
      nativeActive = true;
      committedToken = req; committedTrackId = track.id; committedSrc = url;
      addHistory(track); logEvent('play', track);
      set({ playing: true, loading: false }); failures = 0;
      startNativeSync(get, set);
      if (!stale() && get().radio && get().queue.length - get().index < 4) void topUpRadio(get, set);
      return;
    } catch { nativeActive = false; /* fall through to web audio */ }
  }
  if (nativeActive) { nativeActive = false; void nativePlayer.stop().catch(() => {}); }
  updateMediaSession(track);
  // Candidate ladder: chosen quality -> lighter qualities -> fresh
  // re-resolve (stale library rows / rotated CDN links) -> best
  // catalogue re-match -> Audius. One dead stream must never surface
  // as "song unavailable" while another route can play it.
  const tried = new Set<string>();
  const candidates: string[] = [];
  const pushCand = (u?: string | null) => { if (u && !candidates.includes(u)) candidates.push(u); };
  if (url.startsWith('blob:') || track.source === 'local') pushCand(url);
  else if (exactVideoId && invUrl) pushCand(invUrl); // exact recording only
  else {
    cappedCandidates(track, get().quality).slice(0, 2).forEach(pushCand); // chosen + one lighter
    pushCand(ytUrl); pushCand(invUrl);
  }
  if (!exactVideoId) pushCand(url);
  let played = false;
  for (let round = 0; round < 4 && !played; round++) {
    while (candidates.length && !played) {
      const cand = candidates.shift()!;
      if (tried.has(cand)) continue;
      tried.add(cand);
      if (stale()) return;
      // A leftover crossOrigin='anonymous' (earlier EQ session)
      // makes non-CORS googlevideo fail outright. Direct YT audio
      // only runs with no EQ graph, so drop it for those candidates.
      if (/googlevideo\.com/.test(cand) && !eqCtx) audio.removeAttribute('crossorigin');
      audio.src = cand;
      committedToken = req;
      committedTrackId = track.id;
      committedSrc = audio.src;
      try {
        await playWithRetry(track, cand, req);
        played = true;
      } catch {
        if (stale()) return;
        // Verified-candidate cache must not keep a dead URL.
        if (/googlevideo\.com/.test(cand)) evictInvidiousAudio(ytVideoId);
        /* next candidate */
      }
    }
    if (played || stale()) break;
    if (round === 0 && track.source === 'saavn' && !exactVideoId) {
      const fresh = await resolveSong(track.sourceId, true).catch(() => null);
      if (fresh) cappedCandidates(fresh, get().quality).forEach(pushCand);
    } else if (round === 1 && track.source !== 'local' && !exactVideoId) {
      // Alternate copies of the same recording: undeduped hits (the
      // deduped search removes exactly the copies that could save a
      // dead file), primary-artist query (a full credit string makes
      // Saavn's token search return junk), up to 3 distinct uploads.
      let hits = await searchSongsRaw(
        `${track.title} ${primaryArtist(track.artist)}`, 12).catch(() => []);
      const score = (h: Track) => matchScore(h, track.title, track.artist)
        - (track.duration && h.duration ? Math.min(4, Math.abs(h.duration - track.duration) / 15) : 0);
      // Strict identity: exact credited artist + duration <=8s.
      // Fuzzy score alone let an Ameritz tribute play for Adele.
      const strict = (h: Track) => h.id !== track.id && score(h) >= 6
        && norm(primaryArtist(h.artist)) === norm(primaryArtist(track.artist))
        && (!track.duration || !h.duration || Math.abs(h.duration - track.duration) <= 8);
      let alts = hits.filter(strict).sort((a, b) => score(b) - score(a)).slice(0, 3);
      if (!alts.length) {
        hits = await searchSongsRaw(track.title, 12).catch(() => []);
        alts = hits.filter(strict).sort((a, b) => score(b) - score(a)).slice(0, 3);
      }
      for (const alt of alts) cappedCandidates(alt, get().quality).slice(0, 2).forEach(pushCand);
    } else if (round === 2 && track.source !== 'local' && !exactVideoId) {
      const alt = await audiusMatch(track.title, track.artist, tried, track.duration).catch(() => null);
      if (alt) pushCand(alt.streamUrl);
    } else if (round === 3 && ytMatchEligible && !exactVideoId && !ytUrl) {
      // Last resort before 'unavailable': YTM may have been cooling
      // down / transiently failing when this load started. Matching
      // runs even with EQ on (embed below needs only the videoId);
      // direct-audio candidates stay EQ-gated.
      const videoId = await matchYtVideo(track).catch(() => null);
      if (stale()) return;
      if (videoId) {
        ytVideoId = videoId;
        if (ytDirectEligible) {
          const inv = await invidiousAudioUrl(videoId, isLowDataActive()).catch(() => null);
          if (stale()) return;
          if (inv && !tried.has(inv)) pushCand(inv);
        }
      }
    }
  }
  if (stale()) return;
  if (played) {
    addHistory(track); logEvent('play', track);
    set({ playing: true, loading: false }); failures = 0;
    setMediaPlaybackState('playing'); updatePositionState();
    schedulePreloadNext(get, track);
  } else if (ytVideoId && await startEmbed(get, set, track, ytVideoId, req)) {
    // Official embed took over (user-IP YouTube playback).
  } else if (exactVideoId && directUrl && !stale()) {
    // Embed disabled/failed too: the direct copy is the last resort,
    // never the first choice for an exact-video track.
    try {
      audio.removeAttribute('crossorigin');
      audio.src = directUrl;
      committedToken = req; committedTrackId = track.id; committedSrc = audio.src;
      await playWithRetry(track, directUrl, req);
      addHistory(track); logEvent('play', track);
      set({ playing: true, loading: false }); failures = 0;
      setMediaPlaybackState('playing'); updatePositionState();
      schedulePreloadNext(get, track);
    } catch {
      if (!stale()) {
        intendedPlaying = false;
        set({ playing: false, loading: false, error: 'unavailable' });
        setMediaPlaybackState('none');
      }
    }
  } else {
    intendedPlaying = false;
    set({ playing: false, loading: false, error: 'unavailable' });
    setMediaPlaybackState('none');
  }
  // Radio: top up queue when running low
  if (!stale() && get().radio && get().queue.length - get().index < 4) void topUpRadio(get, set);
}
async function topUpRadio(get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  const radioReq = radioGuard.current;
  const track = current(get()); if (!track) return;
  try {
    let more = await ytRadio(track, 20).catch(() => [] as Track[]);
    if (!more.length) more = await suggestions(track, 20);
    // Queue was replaced (or radio stopped) while fetching: do not append
    // suggestions for the old queue onto the new one.
    if (radioGuard.current !== radioReq || !get().radio) return;
    const have = new Set(get().queue.map((t) => t.id));
    const add = more.filter((t) => !have.has(t.id));
    if (add.length) { set({ queue: [...get().queue, ...add] }); rebuildOrder(get); }
  } catch { /* radio quietly ends */ }
}
function rebuildOrder(get: () => PlayerState) {
  const s = get();
  order = s.queue.map((_, i) => i);
  if (s.shuffle) {
    const rest = order.filter((i) => i !== s.index);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    order = [s.index, ...rest];
  }
}
function setMediaPlaybackState(state: 'playing' | 'paused' | 'none') {
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.playbackState = state; } catch { /* unsupported */ }
  }
}
function updateMediaSession(track: Track) {
  if (!('mediaSession' in navigator)) return;
  const art = (size: number) => track.cover ? sizedArt(track.cover, size) : '';
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title, artist: track.artist, album: track.album || 'MJ Music',
    artwork: track.cover ? (isLowDataActive() ? [96, 192, 320] : [96, 192, 384, 512]).map((size) => ({
      src: art(size), sizes: `${size}x${size}`, type: 'image/jpeg',
    })) : [],
  });
  const st = () => usePlayer.getState();
  // MM002: explicit actions. The old handlers both called toggle(), so a
  // MediaSession "play" while already playing paused, and vice versa.
  navigator.mediaSession.setActionHandler('play', () => st().play());
  navigator.mediaSession.setActionHandler('pause', () => st().pause());
  navigator.mediaSession.setActionHandler('stop', () => st().pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => st().next());
  navigator.mediaSession.setActionHandler('previoustrack', () => st().prev());
  navigator.mediaSession.setActionHandler('seekto', (d) => { if (d.seekTime != null) st().seek(d.seekTime); });
  try {
    navigator.mediaSession.setActionHandler('seekbackward', (d) =>
      st().seek(Math.max(0, audio.currentTime - (d.seekOffset || 10))));
    navigator.mediaSession.setActionHandler('seekforward', (d) =>
      st().seek(Math.min(audio.duration || Infinity, audio.currentTime + (d.seekOffset || 10))));
  } catch { /* older browser */ }
}

function updatePositionState() {
  if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
  const duration = audio.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration, playbackRate: audio.playbackRate || 1,
      position: Math.min(audio.currentTime || 0, duration),
    });
  } catch { /* unsupported */ }
}
/* Preload the next track's stream while this one plays, so the
   background/lock-screen transition to the next song is instant
   instead of a network stall with the screen off. */
let preloadedFor = '';
const preloadAudio = typeof Audio !== 'undefined' ? new Audio() : null;
if (preloadAudio) preloadAudio.preload = 'auto';
let preloadTimer: ReturnType<typeof setTimeout> | null = null;
/** Defer the next-track download: starting it the instant a song
 *  starts made two full streams fight for the same bandwidth (the
 *  current song stalled to buffer the next one). Wait until the
 *  current stream is well buffered; the last-45s timeupdate hook
 *  still forces it in time for a gapless transition. */
function schedulePreloadNext(get: () => PlayerState, track: Track) {
  if (preloadTimer) clearTimeout(preloadTimer);
  const delay = track.duration > 0
    ? Math.max(2_000, Math.min(15_000, (track.duration * 1000) / 4))
    : 12_000;
  preloadTimer = setTimeout(() => {
    preloadTimer = null;
    if (current(get())?.id === track.id && get().playing) preloadNext(get);
  }, delay);
}
function preloadNext(get: () => PlayerState) {
  const s = get();
  if (!preloadAudio || s.queue.length < 2) return;
  const pos = order.indexOf(s.index);
  let nextIdx = order[pos + 1];
  if (nextIdx == null && (s.repeat === 'all' || s.radio)) nextIdx = order[0];
  const next = nextIdx != null ? s.queue[nextIdx] : undefined;
  if (!next || next.id === preloadedFor) return;
  preloadedFor = next.id;
  void (async () => {
    let url: string | null | undefined = await objectUrlFor(next.id).catch(() => null)
      || await localObjectUrlFor(next.id).catch(() => null);
    // Low-data: never prefetch the next network stream (a whole extra
    // song of data). A downloaded/local next track costs nothing.
    if (!url && isLowDataActive()) { if (preloadedFor === next.id) preloadedFor = ''; return; }
    if (!url) url = cappedStreamFor(next, get().quality);
    // Stream-resolution-ahead (Nuclear queue pipeline / OpenSpot
    // shared-core prefetch): a next track carrying a videoId gets
    // its exact-video audio resolved + warmed now, so the
    // transition does not pay resolve+first-byte at track start.
    if (next.ytVideoId && get().eq === 'flat' && !eqCtx) {
      const inv = await invidiousAudioUrl(next.ytVideoId, isLowDataActive()).catch(() => null);
      if (inv) url = inv;
    }
    if (url && preloadedFor === next.id && preloadAudio.src !== url) {
      preloadAudio.src = url;
      preloadAudio.load();
    }
  })().catch(() => {});
}
export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [], index: -1, playing: false, loading: false, position: 0, duration: 0,
  shuffle: false, repeat: 'off',
  quality: (localStorage.getItem('mj-quality') as Quality) || '160kbps',
  lowDataMode: getLowDataState().mode, lowDataActive: isLowDataActive(),
  effectiveQuality: cappedQuality((localStorage.getItem('mj-quality') as Quality) || '160kbps'),
  setLowDataMode: (m) => setLowDataModePref(m),
  error: null, radio: false, embedVideoId: null,
  playTracks: (tracks, start = 0, shuffle = false) => {
    if (!tracks.length) return;
    radioGuard.invalidate(); // pending radio work belongs to the old queue
    preloadedFor = '';
    const clean = tracks.map((t) => ({ ...t, cover: stripYouTubeThumb(t.cover) }));
    set({ queue: clean, index: start, shuffle, radio: false });
    rebuildOrder(get); void loadAndPlay(get, set);
    void enrichArtwork(clean).then((art) => {
      if (get().queue !== clean) return;
      set({ queue: art });
      const cur = art[get().index];
      if (cur && cur.id === current(get())?.id) updateMediaSession(cur);
    }).catch(() => {});
  },
  playTrack: (t, context) => {
    const list = context?.length ? context : [t];
    const i = Math.max(0, list.findIndex((x) => x.id === t.id));
    get().playTracks(list, i);
  },
  play: () => {
    intendedPlaying = true;
    if (get().embedVideoId) { ytEmbedResume(); set({ playing: true }); return; }
    const track = current(get());
    if (!track) return;
    if (get().loading) return; // a load for the current track is in flight
    // Nothing committed for this track yet (first play, or a load was
    // cancelled by pause): load it instead of resuming a stale src.
    if (nativeActive && committedTrackId === track.id) {
      void nativePlayer.play().then(() => set({ playing: true })).catch(() => {});
      return;
    }
    if (!audio.src || committedTrackId !== track.id) { void loadAndPlay(get, set); return; }
    if (!audio.paused) { set({ playing: true }); return; } // already playing: no-op
    // MM003: first resume with a persisted non-flat preset builds the graph.
    if (get().eq !== 'flat' || eqCtx) ensureGraph();
    committedToken = playbackGuard.next(); // re-own media events for this src
    const req = committedToken;
    void (async () => {
      if (eqCtx && eqCtx.state === 'suspended')
        await Promise.race([eqCtx.resume().catch(() => {}),
          new Promise((r) => setTimeout(r, 800))]);
      await audio.play();
    })()
      .then(() => {
        if (!playbackGuard.isCurrent(req)) return;
        set({ playing: true, loading: false });
        setMediaPlaybackState('playing');
      })
      .catch(() => { if (playbackGuard.isCurrent(req)) set({ playing: false }); });
  },
  pause: () => {
    intendedPlaying = false;
    // Invalidate any in-flight load so it cannot start playing after the
    // user (or MediaSession) asked for silence.
    playbackGuard.invalidate();
    if (get().embedVideoId) ytEmbedPause();
    if (nativeActive) void nativePlayer.pause().catch(() => {});
    audio.pause();
    set({ playing: false, loading: false });
    setMediaPlaybackState('paused');
  },
  toggle: () => {
    if (!current(get())) return;
    if (get().embedVideoId) { if (get().playing) get().pause(); else get().play(); return; }
    if (get().loading || get().playing || !audio.paused) get().pause();
    else get().play();
  },
  next: (auto = false) => {
    const s = get(); if (!s.queue.length) return;
    if (nativeActive && !auto) { void nativePlayer.next().catch(() => {}); return; }
    if (order.length !== s.queue.length || !order.includes(s.index)) rebuildOrder(get);
    if (!auto && audio.currentTime < 30 && audio.currentTime > 2) logEvent('skip', current(s));
    if (auto && s.repeat === 'one') { if (s.embedVideoId) { ytEmbedSeek(0); ytEmbedResume(); } else { audio.currentTime = 0; void audio.play().catch(() => {}); } return; }
    const pos = order.indexOf(s.index);
    let nextIdx: number | undefined = order[pos + 1];
    if (nextIdx == null) {
      if (s.repeat === 'all' || !auto) nextIdx = order[0];
      else { set({ playing: false }); return; }
    }
    set({ index: nextIdx }); void loadAndPlay(get, set);
  },
  prev: () => {
    const s = get();
    if (!s.queue.length) return;
    if (order.length !== s.queue.length || !order.includes(s.index)) rebuildOrder(get);
    if (nativeActive) { void nativePlayer.prev().catch(() => {}); return; }
    if (!s.loading && committedTrackId === current(s)?.id && audio.currentTime > 4) {
      audio.currentTime = 0; return;
    }
    const pos = order.indexOf(s.index);
    const prevIdx = order[pos - 1] ?? order[order.length - 1];
    set({ index: prevIdx }); void loadAndPlay(get, set);
  },
  seek: (sec) => {
    if (!Number.isFinite(sec)) return;
    if (get().embedVideoId) { ytEmbedSeek(sec); set({ position: Math.max(0, sec) }); return; }
    if (nativeActive) { void nativePlayer.seek({ seconds: Math.max(0, sec) }).catch(() => {}); set({ position: Math.max(0, sec) }); return; }
    const max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : sec;
    const at = Math.min(Math.max(0, sec), max);
    audio.currentTime = at; set({ position: at }); updatePositionState();
  },
  setShuffle: (v) => { set({ shuffle: v }); rebuildOrder(get); if (nativeActive) void nativePlayer.setShuffle({ shuffle: v }).catch(() => {}); },
  cycleRepeat: () => { const r = get().repeat === 'off' ? 'all' : get().repeat === 'all' ? 'one' : 'off'; set({ repeat: r }); if (nativeActive) void nativePlayer.setRepeat({ repeat: r }).catch(() => {}); },
  setRepeat: (r) => { set({ repeat: r }); if (nativeActive) void nativePlayer.setRepeat({ repeat: r }).catch(() => {}); },
  setQuality: (q) => {
    localStorage.setItem('mj-quality', q); set({ quality: q, effectiveQuality: cappedQuality(q) });
    // A load in flight re-reads quality when it resolves (MM001); swapping
    // src here would race its commit. Downloaded (blob:) playback is
    // already offline — never swap it for a network stream.
    if (nativeActive) { void loadAndPlay(get, set); return; }
    if (get().loading || audio.src.startsWith('blob:')) return;
    const track = current(get()); const at = audio.currentTime; const was = !audio.paused;
    if (track && committedTrackId === track.id) {
      const url = cappedStreamFor(track, q);
      if (url && url !== audio.src) {
        // Take a new generation so events/errors from the old src
        // cannot mutate state, and restore position only once the
        // new resource has metadata (setting currentTime pre-metadata
        // is dropped by some browsers, restarting the song).
        committedToken = playbackGuard.next();
        const req = committedToken;
        audio.src = url;
        committedSrc = audio.src;
        const restore = () => {
          if (!playbackGuard.isCurrent(req) || current(get())?.id !== track.id) return;
          try { audio.currentTime = at; } catch { /* best effort */ }
          if (was && intendedPlaying) void audio.play().catch(() => {});
        };
        if (audio.readyState >= 1) restore();
        else audio.addEventListener('loadedmetadata', restore, { once: true });
      }
    }
  },
  enqueueNext: (t) => {
    const s = get();
    if (!s.queue.length) { get().playTracks([t]); return; }
    const q = [...s.queue]; q.splice(s.index + 1, 0, t);
    set({ queue: q }); rebuildOrder(get);
  },
  jumpTo: (i) => {
    if (!Number.isInteger(i) || i < 0 || i >= get().queue.length) return;
    set({ index: i }); rebuildOrder(get); void loadAndPlay(get, set);
  },
  startRadio: async (t) => {
    const radioReq = radioGuard.next();
    set({ queue: [{ ...t, cover: stripYouTubeThumb(t.cover) }], index: 0, radio: true, shuffle: false });
    void enrichArtwork([t]).then((art) => { if (radioGuard.current === radioReq && get().radio && art[0] && get().queue[0]?.id === t.id) set({ queue: [art[0], ...get().queue.slice(1)] }); }).catch(() => {});
    rebuildOrder(get); void loadAndPlay(get, set);
    try {
      let more = await ytRadio(t, 24).catch(() => [] as Track[]);
      if (!more.length) more = await suggestions(t, 24);
      // Stale if the user replaced the queue / started another radio /
      // enqueued meanwhile — never overwrite their queue with suggestions.
      const s = get();
      if (
        radioGuard.current !== radioReq || !s.radio ||
        s.queue.length !== 1 || s.queue[0]?.id !== t.id
      ) return;
      if (more.length) { set({ queue: [t, ...more.filter((x) => x.id !== t.id)] }); rebuildOrder(get); }
    } catch { /* keep single track */ }
  },
  eqCustom: (() => { try { const a = JSON.parse(localStorage.getItem('mj-eq-custom') || '[]'); return Array.isArray(a) && a.length === 5 ? a.map((n: number) => Math.min(12, Math.max(-12, Number(n) || 0))) : [0,0,0,0,0]; } catch { return [0,0,0,0,0]; } })(),
  setEqBand: (i, db) => {
    const eqCustom = get().eqCustom.map((g, j) => j === i ? Math.min(12, Math.max(-12, db)) : g);
    localStorage.setItem('mj-eq-custom', JSON.stringify(eqCustom));
    localStorage.setItem('mj-eq', 'custom');
    set({ eqCustom, eq: 'custom' }); if (nativeActive) void nativePlayer.setEq({ eq: eqCustom }).catch(() => {}); else ensureGraph();
  },
  eq: localStorage.getItem('mj-eq') || 'flat',
  setEq: (v) => { localStorage.setItem('mj-eq', v); set({ eq: v }); if (nativeActive) void nativePlayer.setEq({ eq: eqGains() }).catch(() => {}); else applyEq(v); },
  clearError: () => set({ error: null }),
}));

/* Low-data flips (connection change, runtime-slow evidence, the
   settings toggle) sync into the store. The CURRENT stream is never
   restarted mid-song — that stall is worse than finishing at the old
   quality; the cap applies from the next track, and any prefetched
   next stream is dropped so it cannot burn data in the background. */
subscribeLowData(() => {
  const st = getLowDataState();
  usePlayer.setState({
    lowDataMode: st.mode, lowDataActive: st.active,
    effectiveQuality: cappedQuality(usePlayer.getState().quality),
  });
  if (st.active && preloadAudio && preloadAudio.src && !preloadAudio.src.startsWith('blob:')) {
    preloadedFor = '';
    try { preloadAudio.removeAttribute('src'); preloadAudio.load(); } catch { /* reset */ }
  }
});

let lastPosSync = 0;
audio.addEventListener('timeupdate', () => {
  if (!isCommitted()) return;
  usePlayer.setState({ position: audio.currentTime });
  const now = Date.now();
  if (now - lastPosSync > 4000) { lastPosSync = now; updatePositionState(); }
  // Warm the next stream in the last 45s even if preload was skipped.
  if (audio.duration && audio.duration - audio.currentTime < 45)
    preloadNext(() => usePlayer.getState());
});
audio.addEventListener('loadedmetadata', () => { if (isCommitted()) usePlayer.setState({ duration: audio.duration || usePlayer.getState().duration }); });
audio.addEventListener('play', () => {
  if (!isCommitted()) return;
  usePlayer.setState({ playing: true, loading: false });
  setMediaPlaybackState('playing'); updatePositionState();
});
audio.addEventListener('pause', () => {
  if (!isCommitted()) return;
  usePlayer.setState({ playing: false });
  if (!intendedPlaying) setMediaPlaybackState('paused');
});
let stallSince = 0;
audio.addEventListener('waiting', () => {
  if (!isCommitted()) return;
  if (!stallSince) stallSince = Date.now();
  usePlayer.setState({ loading: true });
});
audio.addEventListener('playing', () => {
  if (!isCommitted()) return;
  // A long stall is runtime evidence the connection is slow, even
  // when the browser still calls it 4g (auto low-data input).
  if (stallSince) { notePlaybackStall(Date.now() - stallSince); stallSince = 0; }
  usePlayer.setState({ loading: false });
});
let endedForToken = 0;
audio.addEventListener('ended', () => {
  if (!isCommitted() || usePlayer.getState().loading) return;
  if (endedForToken === committedToken) return; // duplicate ended must not skip two tracks
  endedForToken = committedToken;
  const s = usePlayer.getState();
  const pos = order.indexOf(s.index);
  if (order[pos + 1] == null && s.repeat !== 'all' && !s.radio) {
    intendedPlaying = false; setMediaPlaybackState('none');
  }
  s.next(true);
});
/* Leaving the app must not stop the music. Nothing here pauses on
   visibilitychange; instead, if the browser/OS interrupted playback
   while the user intended to listen, resume on return/reconnect and
   wake the EQ graph (AudioContext suspends in background on Android). */
const resumeIfIntended = () => {
  if (!intendedPlaying || !audio.src || audio.ended) return;
  if (eqCtx && eqCtx.state === 'suspended') void eqCtx.resume().catch(() => {});
  if (audio.paused && isCommitted())
    void audio.play().then(() => setMediaPlaybackState('playing')).catch(() => {});
};
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') resumeIfIntended();
    else updatePositionState(); // lock screen shows exact position
  });
  window.addEventListener('online', resumeIfIntended);
  window.addEventListener('focus', resumeIfIntended);
}
audio.addEventListener('error', () => {
  const s = usePlayer.getState();
  // Ignore errors from a superseded src (rapid switching / quality swap).
  if (!s.queue.length || !audio.src || !isCommitted() || audio.src !== committedSrc) return;
  // While the candidate ladder is in flight, loadAndPlay owns
  // recovery (quality fallback, fresh re-resolve, Audius). After
  // playback started, an error is a mid-song stream death and must
  // be handled here even if `waiting` set loading=true.
  if (loadInFlight()) return;
  // A local file that errors is not a dead stream to skip past:
  // loadAndPlay's retry owns recovery, and if it still fails the
  // user gets the error state instead of a silent skip loop.
  if (current(s)?.source === 'local') {
    if (!s.loading) {
      intendedPlaying = false;
      usePlayer.setState({ playing: false, loading: false, error: 'unavailable' });
      setMediaPlaybackState('none');
    }
    return;
  }
  failures++;
  if (failures <= 2 && s.queue.length > 1) { s.next(true); }
  else usePlayer.setState({ playing: false, loading: false, error: 'unavailable' });
});
export const useCurrent = () => usePlayer((s) => s.queue[s.index]);

// WebAudio graph: EQ only (presets + custom bands). It needs a CORS-clean
// stream (Saavn/Audius/blob downloads are); a non-CORS stream would output
// silence through MediaElementSource, so the graph is only built when EQ
// is non-flat. Karaoke/Sing was removed 2026-12-28 at Mouade's order.
localStorage.removeItem('mj-vocal');
let eqCtx: AudioContext | null = null; let eqFilters: BiquadFilterNode[] = [];
const EQ_PRESETS: Record<string, number[]> = {
  flat: [0,0,0,0,0], bass: [7,4,0,-1,0], vocal: [-2,0,4,3,1], treble: [0,-1,0,4,7], night: [3,2,0,-2,-4],
};
function ensureGraph(opts: { srcAboutToChange?: boolean } = {}) {
  try {
    if (!eqCtx) {
      const needsReload =
        !opts.srcAboutToChange && !!audio.src && !audio.src.startsWith('blob:') &&
        audio.crossOrigin !== 'anonymous';
      const at = audio.currentTime;
      const wasPlaying = !audio.paused && !audio.ended;
      audio.crossOrigin = 'anonymous';
      if (needsReload) {
        const src = audio.src;
        audio.src = src; // refetch as a CORS resource
        if (at > 0) {
          audio.addEventListener('loadedmetadata',
            () => { try { audio.currentTime = at; } catch { /* best-effort */ } },
            { once: true });
        }
      }
      eqCtx = new AudioContext();
      const src = eqCtx.createMediaElementSource(audio);
      const freqs = [60, 230, 910, 3600, 14000];
      eqFilters = freqs.map((f) => { const b = eqCtx!.createBiquadFilter(); b.type = 'peaking'; b.frequency.value = f; b.Q.value = 0.9; return b; });
      let node: AudioNode = src;
      for (const f of eqFilters) { node.connect(f); node = f; }
      node.connect(eqCtx.destination);
      if (needsReload && wasPlaying) void audio.play().catch(() => {});
    }
    void eqCtx.resume().catch(() => {});
    applyEqGains();
  } catch { /* graph unavailable for this stream */ }
}
function applyEqGains() {
  const st = usePlayer.getState();
  const gains = st.eq === 'custom' ? st.eqCustom : (EQ_PRESETS[st.eq] || EQ_PRESETS.flat);
  eqFilters.forEach((f, i) => { f.gain.value = gains[i] || 0; });
}
function applyEq(name: string) {
  if (name === 'flat' && !eqCtx) return;
  ensureGraph();
}
