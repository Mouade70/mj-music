import { create } from 'zustand';
import type { Track, Quality } from './types';
import { streamFor, suggestions, resolveSong } from './engine/saavn';
import { audiusMatch } from './engine/audius';
import { addHistory, logEvent } from './db';
import { objectUrlFor } from './engine/downloads';
import { RequestGuard } from './engine/cache';
import { enrichArtwork, stripYouTubeThumb } from './engine/artwork';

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
  /** Advanced EQ (Vivi-style simple + advanced): 5 custom band gains, dB. */
  eqCustom: number[]; setEqBand: (i: number, db: number) => void;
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
  if (get().eq !== 'flat' || eqCtx) ensureGraph({ srcAboutToChange: true });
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
    const clean = tracks.map((t) => ({ ...t, cover: stripYouTubeThumb(t.cover) }));
    set({ queue: clean, index: start, shuffle, radio: false });
    rebuildOrder(get); void loadAndPlay(get, set);
    void enrichArtwork(clean).then((art) => {
      if (get().queue !== clean) return;
      set({ queue: art });
      const cur = art[get().index];
      if (cur) updateMediaSession(cur);
    }).catch(() => {});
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
    if (get().eq !== 'flat' || eqCtx) ensureGraph();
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
    set({ queue: [{ ...t, cover: stripYouTubeThumb(t.cover) }], index: 0, radio: true, shuffle: false });
    void enrichArtwork([t]).then((art) => { if (get().radio && art[0]) set({ queue: [art[0], ...get().queue.slice(1)] }); }).catch(() => {});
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
  eqCustom: (() => { try { const a = JSON.parse(localStorage.getItem('mj-eq-custom') || '[]'); return Array.isArray(a) && a.length === 5 ? a.map((n: number) => Math.min(12, Math.max(-12, Number(n) || 0))) : [0,0,0,0,0]; } catch { return [0,0,0,0,0]; } })(),
  setEqBand: (i, db) => {
    const eqCustom = get().eqCustom.map((g, j) => j === i ? Math.min(12, Math.max(-12, db)) : g);
    localStorage.setItem('mj-eq-custom', JSON.stringify(eqCustom));
    localStorage.setItem('mj-eq', 'custom');
    set({ eqCustom, eq: 'custom' }); ensureGraph();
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
