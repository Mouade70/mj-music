import { create } from 'zustand';
import type { Track, Quality } from './types';
import { streamFor, suggestions, resolveSong } from './engine/saavn';
import { audiusMatch } from './engine/audius';
import { addHistory, logEvent } from './db';
import { objectUrlFor } from './engine/downloads';

export type Repeat = 'off' | 'all' | 'one';
interface PlayerState {
  queue: Track[]; index: number; playing: boolean; loading: boolean;
  position: number; duration: number; shuffle: boolean; repeat: Repeat;
  quality: Quality; error: string | null; radio: boolean;
  playTracks: (tracks: Track[], start?: number, shuffle?: boolean) => void;
  playTrack: (t: Track, context?: Track[]) => void;
  toggle: () => void; next: (auto?: boolean) => void; prev: () => void;
  seek: (s: number) => void; setShuffle: (v: boolean) => void; cycleRepeat: () => void;
  setQuality: (q: Quality) => void; enqueueNext: (t: Track) => void;
  jumpTo: (i: number) => void; startRadio: (t: Track) => Promise<void>;
  clearError: () => void; sleepAt: number | null; setSleep: (min: number | null) => void; eq: string; setEq: (v: string) => void;
}
export const audio = new Audio();
audio.preload = 'auto';
let order: number[] = []; // shuffled play order of queue indices
let failures = 0;

const current = (s: PlayerState) => s.queue[s.index];

async function loadAndPlay(get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  const s = get(); const track = current(s);
  if (!track) return;
  set({ loading: true, error: null, position: 0, duration: track.duration || 0 });
  let url = await objectUrlFor(track.id).catch(() => null) || streamFor(track, s.quality);
  // Re-resolve stale saavn rows (e.g. from library) if streams missing
  if (!url && track.source === 'saavn') {
    const fresh = await resolveSong(track.sourceId).catch(() => null);
    if (fresh) { url = streamFor(fresh, s.quality); }
  }
  if (!url) { // Audius confident-match fallback — never a preview
    const alt = await audiusMatch(track.title, track.artist);
    if (alt) url = alt.streamUrl;
  }
  if (!url) { set({ loading: false, playing: false, error: 'unavailable' }); return; }
  audio.src = url;
  updateMediaSession(track, get, set);
  addHistory(track); logEvent('play', track);
  try { await audio.play(); set({ playing: true, loading: false }); failures = 0; }
  catch { set({ playing: false, loading: false }); }
  // Radio: top up queue when running low
  if (get().radio && get().queue.length - get().index < 4) void topUpRadio(get, set);
}
async function topUpRadio(get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  const track = current(get()); if (!track) return;
  try {
    const more = await suggestions(track, 20);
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
function updateMediaSession(track: Track, get: () => PlayerState, set: (p: Partial<PlayerState>) => void) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title, artist: track.artist, album: track.album || 'MJ Music',
    artwork: track.cover ? [{ src: track.cover, sizes: '500x500', type: 'image/jpeg' }] : [],
  });
  const st = () => usePlayer.getState();
  navigator.mediaSession.setActionHandler('play', () => st().toggle());
  navigator.mediaSession.setActionHandler('pause', () => st().toggle());
  navigator.mediaSession.setActionHandler('nexttrack', () => st().next());
  navigator.mediaSession.setActionHandler('previoustrack', () => st().prev());
  navigator.mediaSession.setActionHandler('seekto', (d) => { if (d.seekTime != null) st().seek(d.seekTime); });
  void get; void set;
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [], index: -1, playing: false, loading: false, position: 0, duration: 0,
  shuffle: false, repeat: 'off',
  quality: (localStorage.getItem('mj-quality') as Quality) || '160kbps',
  error: null, radio: false,
  playTracks: (tracks, start = 0, shuffle = false) => {
    if (!tracks.length) return;
    set({ queue: tracks, index: start, shuffle, radio: false });
    rebuildOrder(get); void loadAndPlay(get, set);
  },
  playTrack: (t, context) => {
    const list = context?.length ? context : [t];
    const i = Math.max(0, list.findIndex((x) => x.id === t.id));
    get().playTracks(list, i);
  },
  toggle: () => {
    if (!current(get())) return;
    if (audio.paused) { void audio.play().then(() => set({ playing: true })).catch(() => {}); }
    else { audio.pause(); set({ playing: false }); }
  },
  next: (auto = false) => {
    const s = get(); if (!s.queue.length) return;
    if (!auto && audio.currentTime < 30 && audio.currentTime > 2) logEvent('skip', current(s));
    if (auto && s.repeat === 'one') { audio.currentTime = 0; void audio.play(); return; }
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
    if (audio.currentTime > 4) { audio.currentTime = 0; return; }
    const pos = order.indexOf(s.index);
    const prevIdx = order[pos - 1] ?? order[order.length - 1];
    set({ index: prevIdx }); void loadAndPlay(get, set);
  },
  seek: (sec) => { audio.currentTime = sec; set({ position: sec }); },
  setShuffle: (v) => { set({ shuffle: v }); rebuildOrder(get); },
  cycleRepeat: () => set({ repeat: get().repeat === 'off' ? 'all' : get().repeat === 'all' ? 'one' : 'off' }),
  setQuality: (q) => {
    localStorage.setItem('mj-quality', q); set({ quality: q });
    const track = current(get()); const at = audio.currentTime; const was = !audio.paused;
    if (track) { const url = streamFor(track, q); if (url && url !== audio.src) { audio.src = url; audio.currentTime = at; if (was) void audio.play().catch(() => {}); } }
  },
  enqueueNext: (t) => {
    const s = get();
    if (!s.queue.length) { get().playTracks([t]); return; }
    const q = [...s.queue]; q.splice(s.index + 1, 0, t);
    set({ queue: q }); rebuildOrder(get);
  },
  jumpTo: (i) => { set({ index: i }); rebuildOrder(get); void loadAndPlay(get, set); },
  startRadio: async (t) => {
    set({ queue: [t], index: 0, radio: true, shuffle: false });
    rebuildOrder(get); void loadAndPlay(get, set);
    try {
      const more = await suggestions(t, 24);
      if (more.length) { set({ queue: [t, ...more.filter((x) => x.id !== t.id)] }); rebuildOrder(get); }
    } catch { /* keep single track */ }
  },
  sleepAt: null,
  setSleep: (min) => { set({ sleepAt: min ? Date.now() + min * 60000 : null }); },
  eq: localStorage.getItem('mj-eq') || 'flat',
  setEq: (v) => { localStorage.setItem('mj-eq', v); set({ eq: v }); applyEq(v); },
  clearError: () => set({ error: null }),
}));

audio.addEventListener('timeupdate', () => usePlayer.setState({ position: audio.currentTime }));
audio.addEventListener('loadedmetadata', () => usePlayer.setState({ duration: audio.duration || usePlayer.getState().duration }));
audio.addEventListener('play', () => usePlayer.setState({ playing: true, loading: false }));
audio.addEventListener('pause', () => usePlayer.setState({ playing: false }));
audio.addEventListener('waiting', () => usePlayer.setState({ loading: true }));
audio.addEventListener('playing', () => usePlayer.setState({ loading: false }));
audio.addEventListener('ended', () => usePlayer.getState().next(true));
audio.addEventListener('error', () => {
  const s = usePlayer.getState();
  if (!s.queue.length || !audio.src) return;
  failures++;
  if (failures <= 2 && s.queue.length > 1) { s.next(true); }
  else usePlayer.setState({ playing: false, loading: false, error: 'unavailable' });
});
export const useCurrent = () => usePlayer((s) => s.queue[s.index]);

// Equalizer via WebAudio (best-effort; needs CORS-clean stream)
let eqCtx: AudioContext | null = null; let eqFilters: BiquadFilterNode[] = [];
const EQ_PRESETS: Record<string, number[]> = {
  flat: [0,0,0,0,0], bass: [7,4,0,-1,0], vocal: [-2,0,4,3,1], treble: [0,-1,0,4,7], night: [3,2,0,-2,-4],
};
function applyEq(name: string) {
  try {
    if (!eqCtx) {
      audio.crossOrigin = 'anonymous';
      eqCtx = new AudioContext();
      const src = eqCtx.createMediaElementSource(audio);
      const freqs = [60, 230, 910, 3600, 14000];
      eqFilters = freqs.map((f) => { const b = eqCtx!.createBiquadFilter(); b.type = 'peaking'; b.frequency.value = f; b.Q.value = 0.9; return b; });
      let node: AudioNode = src;
      for (const f of eqFilters) { node.connect(f); node = f; }
      node.connect(eqCtx.destination);
    }
    void eqCtx.resume();
    const gains = EQ_PRESETS[name] || EQ_PRESETS.flat;
    eqFilters.forEach((f, i) => { f.gain.value = gains[i] || 0; });
  } catch { /* EQ unavailable for this stream */ }
}
setInterval(() => {
  const at = usePlayer.getState().sleepAt;
  if (at && Date.now() >= at) { audio.pause(); usePlayer.setState({ playing: false, sleepAt: null }); }
}, 5000);
