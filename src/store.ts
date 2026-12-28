import { create } from 'zustand';
import type { Track, Quality } from './types';
import { streamFor, suggestions, resolveSong } from './engine/saavn';
import { audiusMatch } from './engine/audius';
import { addHistory, logEvent } from './db';
import { objectUrlFor } from './engine/downloads';
import { RequestGuard } from './engine/cache';

export type Repeat = 'off' | 'all' | 'one';
interface PlayerState {
  queue: Track[]; index: number; playing: boolean; loading: boolean;
  position: number; duration: number; shuffle: boolean; repeat: Repeat;
  quality: Quality; error: string | null; radio: boolean;
  playTracks: (tracks: Track[], start?: number, shuffle?: boolean) => void;
  playTrack: (t: Track, context?: Track[]) => void;
  play: () => void; pause: () => void;
  toggle: () => void; next: (auto?: boolean) => void; prev: () => void;
  seek: (s: number) => void; setShuffle: (v: boolean) => void; cycleRepeat: () => void;
  setQuality: (q: Quality) => void; enqueueNext: (t: Track) => void;
  jumpTo: (i: number) => void; startRadio: (t: Track) => Promise<void>;
  clearError: () => void; eq: string; setEq: (v: string) => void;
  /** Karaoke (Apple Music Sing style): vocalLevel 1 = full vocals, 0 = centre vocal removed. */
  karaoke: boolean; vocalLevel: number; setKaraoke: (on: boolean) => void; setVocalLevel: (v: number) => void;
}
export const audio = new Audio();
audio.preload = 'auto';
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
const isCommitted = () =>
  committedToken !== 0 && playbackGuard.isCurrent(committedToken);

const current = (s: PlayerState) => s.queue[s.index];

async function loadAndPlay(get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  const req = playbackGuard.next();
  const s = get(); const track = current(s);
  if (!track) return;
  const stale = () => !playbackGuard.isCurrent(req);
  set({ loading: true, error: null, position: 0, duration: track.duration || 0 });
  let url: string | null | undefined = await objectUrlFor(track.id).catch(() => null);
  if (stale()) return;
  // Quality is read at resolve time, not captured at request time, so a
  // quality switch during loading is honoured by this load (MM001).
  if (!url) url = streamFor(track, get().quality);
  // Re-resolve stale saavn rows (e.g. from library) if streams missing
  if (!url && track.source === 'saavn') {
    const fresh = await resolveSong(track.sourceId).catch(() => null);
    if (stale()) return;
    if (fresh) { url = streamFor(fresh, get().quality); }
  }
  if (!url) { // Audius confident-match fallback — never a preview
    const alt = await audiusMatch(track.title, track.artist).catch(() => null);
    if (stale()) return;
    if (alt) url = alt.streamUrl;
  }
  if (!url) { set({ loading: false, playing: false, error: 'unavailable' }); return; }
  // MM003: restore the persisted EQ preset before assigning src, so the
  // graph/crossOrigin are in place for this resource from the first byte.
  if (get().eq !== 'flat' || get().karaoke || eqCtx) ensureGraph({ srcAboutToChange: true });
  if (stale()) return;
  audio.src = url;
  committedToken = req;
  committedTrackId = track.id;
  committedSrc = audio.src;
  updateMediaSession(track);
  addHistory(track); logEvent('play', track);
  try {
    await audio.play();
    if (stale()) return; // a newer request owns state now
    set({ playing: true, loading: false }); failures = 0;
    setMediaPlaybackState('playing');
  } catch {
    if (!stale()) set({ playing: false, loading: false });
  }
  // Radio: top up queue when running low
  if (!stale() && get().radio && get().queue.length - get().index < 4) void topUpRadio(get, set);
}
async function topUpRadio(get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  const radioReq = radioGuard.current;
  const track = current(get()); if (!track) return;
  try {
    const more = await suggestions(track, 20);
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
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title, artist: track.artist, album: track.album || 'MJ Music',
    artwork: track.cover ? [{ src: track.cover, sizes: '500x500', type: 'image/jpeg' }] : [],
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
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [], index: -1, playing: false, loading: false, position: 0, duration: 0,
  shuffle: false, repeat: 'off',
  quality: (localStorage.getItem('mj-quality') as Quality) || '160kbps',
  error: null, radio: false,
  playTracks: (tracks, start = 0, shuffle = false) => {
    if (!tracks.length) return;
    radioGuard.invalidate(); // pending radio work belongs to the old queue
    set({ queue: tracks, index: start, shuffle, radio: false });
    rebuildOrder(get); void loadAndPlay(get, set);
  },
  playTrack: (t, context) => {
    const list = context?.length ? context : [t];
    const i = Math.max(0, list.findIndex((x) => x.id === t.id));
    get().playTracks(list, i);
  },
  play: () => {
    const track = current(get());
    if (!track) return;
    if (get().loading) return; // a load for the current track is in flight
    // Nothing committed for this track yet (first play, or a load was
    // cancelled by pause): load it instead of resuming a stale src.
    if (!audio.src || committedTrackId !== track.id) { void loadAndPlay(get, set); return; }
    if (!audio.paused) { set({ playing: true }); return; } // already playing: no-op
    // MM003: first resume with a persisted non-flat preset builds the graph.
    if (get().eq !== 'flat' || get().karaoke || eqCtx) ensureGraph();
    committedToken = playbackGuard.next(); // re-own media events for this src
    const req = committedToken;
    void audio.play()
      .then(() => {
        if (!playbackGuard.isCurrent(req)) return;
        set({ playing: true, loading: false });
        setMediaPlaybackState('playing');
      })
      .catch(() => { if (playbackGuard.isCurrent(req)) set({ playing: false }); });
  },
  pause: () => {
    // Invalidate any in-flight load so it cannot start playing after the
    // user (or MediaSession) asked for silence.
    playbackGuard.invalidate();
    audio.pause();
    set({ playing: false, loading: false });
    setMediaPlaybackState('paused');
  },
  toggle: () => {
    if (!current(get())) return;
    if (get().loading || !audio.paused) get().pause();
    else get().play();
  },
  next: (auto = false) => {
    const s = get(); if (!s.queue.length) return;
    if (!auto && audio.currentTime < 30 && audio.currentTime > 2) logEvent('skip', current(s));
    if (auto && s.repeat === 'one') { audio.currentTime = 0; void audio.play().catch(() => {}); return; }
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
    if (!s.loading && committedTrackId === current(s)?.id && audio.currentTime > 4) {
      audio.currentTime = 0; return;
    }
    const pos = order.indexOf(s.index);
    const prevIdx = order[pos - 1] ?? order[order.length - 1];
    set({ index: prevIdx }); void loadAndPlay(get, set);
  },
  seek: (sec) => { audio.currentTime = sec; set({ position: sec }); },
  setShuffle: (v) => { set({ shuffle: v }); rebuildOrder(get); },
  cycleRepeat: () => set({ repeat: get().repeat === 'off' ? 'all' : get().repeat === 'all' ? 'one' : 'off' }),
  setQuality: (q) => {
    localStorage.setItem('mj-quality', q); set({ quality: q });
    // A load in flight re-reads quality when it resolves (MM001); swapping
    // src here would race its commit. Downloaded (blob:) playback is
    // already offline — never swap it for a network stream.
    if (get().loading || audio.src.startsWith('blob:')) return;
    const track = current(get()); const at = audio.currentTime; const was = !audio.paused;
    if (track && committedTrackId === track.id) {
      const url = streamFor(track, q);
      if (url && url !== audio.src) {
        audio.src = url;
        committedSrc = audio.src;
        audio.currentTime = at;
        if (was) void audio.play().catch(() => {});
      }
    }
  },
  enqueueNext: (t) => {
    const s = get();
    if (!s.queue.length) { get().playTracks([t]); return; }
    const q = [...s.queue]; q.splice(s.index + 1, 0, t);
    set({ queue: q }); rebuildOrder(get);
  },
  jumpTo: (i) => { set({ index: i }); rebuildOrder(get); void loadAndPlay(get, set); },
  startRadio: async (t) => {
    const radioReq = radioGuard.next();
    set({ queue: [t], index: 0, radio: true, shuffle: false });
    rebuildOrder(get); void loadAndPlay(get, set);
    try {
      const more = await suggestions(t, 24);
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
  karaoke: false,
  vocalLevel: Math.min(1, Math.max(0, Number(localStorage.getItem('mj-vocal') ?? 0.35))),
  setKaraoke: (on) => { set({ karaoke: on }); if (on) ensureGraph(); applyKaraoke(); },
  setVocalLevel: (v) => {
    const level = Math.min(1, Math.max(0, v));
    localStorage.setItem('mj-vocal', String(level));
    set({ vocalLevel: level }); if (get().karaoke) { ensureGraph(); applyKaraoke(); }
  },
  eq: localStorage.getItem('mj-eq') || 'flat',
  setEq: (v) => { localStorage.setItem('mj-eq', v); set({ eq: v }); applyEq(v); },
  clearError: () => set({ error: null }),
}));

audio.addEventListener('timeupdate', () => { if (isCommitted()) usePlayer.setState({ position: audio.currentTime }); });
audio.addEventListener('loadedmetadata', () => { if (isCommitted()) usePlayer.setState({ duration: audio.duration || usePlayer.getState().duration }); });
audio.addEventListener('play', () => { if (isCommitted()) usePlayer.setState({ playing: true, loading: false }); });
audio.addEventListener('pause', () => { if (isCommitted()) usePlayer.setState({ playing: false }); });
audio.addEventListener('waiting', () => { if (isCommitted()) usePlayer.setState({ loading: true }); });
audio.addEventListener('playing', () => { if (isCommitted()) usePlayer.setState({ loading: false }); });
audio.addEventListener('ended', () => {
  if (isCommitted() && !usePlayer.getState().loading) usePlayer.getState().next(true);
});
audio.addEventListener('error', () => {
  const s = usePlayer.getState();
  // Ignore errors from a superseded src (rapid switching / quality swap).
  if (!s.queue.length || !audio.src || !isCommitted() || audio.src !== committedSrc) return;
  failures++;
  if (failures <= 2 && s.queue.length > 1) { s.next(true); }
  else usePlayer.setState({ playing: false, loading: false, error: 'unavailable' });
});
export const useCurrent = () => usePlayer((s) => s.queue[s.index]);

// WebAudio graph: EQ + Karaoke vocal attenuation (Apple Music Sing style).
// Karaoke is mid/side centre removal: out = side + vocalLevel * mid, i.e.
// outL = ((1+v)L + (v-1)R)/2, outR = ((v-1)L + (1+v)R)/2. v=1 is identity,
// v=0 removes whatever sits dead-centre (usually the lead vocal). It needs
// a CORS-clean stream (Saavn/Audius/blob downloads are); a non-CORS stream
// would output silence through MediaElementSource, so the graph is only
// built when EQ is non-flat or karaoke is on, and the UI says so honestly.
let eqCtx: AudioContext | null = null; let eqFilters: BiquadFilterNode[] = [];
let karaokeGains: GainNode[] = []; // [L->L, R->L, L->R, R->R]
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
      // Karaoke mid/side matrix after EQ.
      const splitter = eqCtx.createChannelSplitter(2);
      const merger = eqCtx.createChannelMerger(2);
      karaokeGains = [0, 1, 2, 3].map(() => eqCtx!.createGain());
      node.connect(splitter);
      splitter.connect(karaokeGains[0], 0); karaokeGains[0].connect(merger, 0, 0); // L->L
      splitter.connect(karaokeGains[1], 1); karaokeGains[1].connect(merger, 0, 0); // R->L
      splitter.connect(karaokeGains[2], 0); karaokeGains[2].connect(merger, 0, 1); // L->R
      splitter.connect(karaokeGains[3], 1); karaokeGains[3].connect(merger, 0, 1); // R->R
      merger.connect(eqCtx.destination);
      if (needsReload && wasPlaying) void audio.play().catch(() => {});
    }
    void eqCtx.resume().catch(() => {});
    applyEqGains(); applyKaraoke();
  } catch { /* graph unavailable for this stream */ }
}
function applyEqGains() {
  const gains = EQ_PRESETS[usePlayer.getState().eq] || EQ_PRESETS.flat;
  eqFilters.forEach((f, i) => { f.gain.value = gains[i] || 0; });
}
function applyKaraoke() {
  if (!karaokeGains.length) return;
  const s = usePlayer.getState();
  const v = s.karaoke ? s.vocalLevel : 1;
  const t = eqCtx?.currentTime ?? 0;
  const set = (g: GainNode, val: number) => {
    try { g.gain.setTargetAtTime(val, t, 0.03); } catch { g.gain.value = val; }
  };
  set(karaokeGains[0], (1 + v) / 2); set(karaokeGains[1], (v - 1) / 2);
  set(karaokeGains[2], (v - 1) / 2); set(karaokeGains[3], (1 + v) / 2);
}
function applyEq(name: string) {
  if (name === 'flat' && !eqCtx && !usePlayer.getState().karaoke) return;
  ensureGraph();
}
