// Player store (Zustand) + HTMLAudio engine + Media Session.
// Playback always uses a resolved FULL stream; if the direct googlevideo
// URL is refused (IP-bound), it retries once through /api/proxy.
import {create} from 'zustand'
import type {Track, RepeatMode} from './types'
import {resolveStream} from './streamResolver'
import {shuffledOrder, nextIndex, prevIndex, radioTracks} from './queue'
import {library} from './db'
import {embedPlay, embedToggle, embedSeek, embedSetVolume, embedStop} from './ytEmbed'

const audio = typeof Audio !== 'undefined' ? new Audio() : null
if (audio) { audio.preload = 'auto'; audio.crossOrigin = 'anonymous' }

interface PlayerState {
  queue: Track[]
  order: number[]
  index: number // index into queue
  current: Track | null
  playing: boolean
  resolving: boolean
  position: number
  duration: number
  shuffle: boolean
  repeat: RepeatMode
  volume: number
  via: string
  error: string
  radioMode: boolean
  embedMode: boolean
  playQueue: (tracks: Track[], startIndex?: number, radio?: boolean) => Promise<void>
  playTrack: (track: Track, context?: Track[]) => Promise<void>
  toggle: () => void
  next: (manual?: boolean) => Promise<void>
  prev: () => Promise<void>
  seek: (t: number) => void
  setVolume: (v: number) => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  addToQueue: (track: Track) => void
  playNextInQueue: (track: Track) => void
  removeFromQueue: (queueIndex: number) => void
  jumpTo: (queueIndex: number) => Promise<void>
  startRadio: (seed: Track) => Promise<void>
  clearError: () => void
}

let playToken = 0
let proxyTriedFor = ''

async function loadAndPlay(
  track: Track,
  set: (p: Partial<PlayerState>) => void,
  get: () => PlayerState,
) {
  if (!audio) return
  const token = ++playToken
  proxyTriedFor = ''
  set({current: track, resolving: true, error: '', position: 0, duration: track.duration || 0, via: ''})
  updateMediaSession(track, get)
  try {
    const stream = await resolveStream(track)
    if (token !== playToken) return
    set({via: stream.via + (stream.bitrate ? ` · ${Math.round(stream.bitrate / 1000)} kbps` : ''), embedMode: !!stream.embed})
    if (stream.embed && track.videoId) {
      audio.pause(); audio.removeAttribute('src')
      await embedPlay(track.videoId, {
        onState: (playing) => { if (token === playToken) set({playing, resolving: false}) },
        onEnded: () => { if (token === playToken) get().next(false) },
        onTick: (position, duration) => { if (token === playToken) set({position, ...(duration ? {duration} : {})}) },
        onError: (code) => { if (token === playToken) set({error: `YouTube embed refused this video (code ${code}) — it may be embed-restricted.`, playing: false, resolving: false}) },
      })
      if (token !== playToken) return
      set({resolving: false, playing: true})
      library.addRecent(track).catch(() => {})
      return
    }
    embedStop()
    audio.dataset.proxyUrl = stream.proxyUrl || ''
    audio.src = stream.url
    await audio.play()
    if (token !== playToken) return
    set({resolving: false, playing: true})
    library.addRecent(track).catch(() => {})
  } catch (e: any) {
    if (token !== playToken) return
    set({resolving: false, playing: false, error: e.message || 'Playback failed'})
  }
}

function updateMediaSession(track: Track, get: () => PlayerState) {
  if (!('mediaSession' in navigator)) return
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title, artist: track.artist, album: track.album || 'MJ Music',
      artwork: track.artwork ? [{src: track.artwork, sizes: '512x512', type: 'image/jpeg'}] : [],
    })
    navigator.mediaSession.setActionHandler('play', () => get().toggle())
    navigator.mediaSession.setActionHandler('pause', () => get().toggle())
    navigator.mediaSession.setActionHandler('nexttrack', () => get().next(true))
    navigator.mediaSession.setActionHandler('previoustrack', () => get().prev())
    navigator.mediaSession.setActionHandler('seekto', (d) => { if (d.seekTime != null) get().seek(d.seekTime) })
  } catch { /* unsupported */ }
}

export const usePlayer = create<PlayerState>((set, get) => {
  if (audio) {
    audio.addEventListener('timeupdate', () => set({position: audio.currentTime}))
    audio.addEventListener('loadedmetadata', () => {
      if (isFinite(audio.duration)) set({duration: audio.duration})
    })
    audio.addEventListener('play', () => set({playing: true}))
    audio.addEventListener('pause', () => set({playing: false}))
    audio.addEventListener('ended', () => { get().next(false) })
    audio.addEventListener('error', () => {
      const proxy = audio.dataset.proxyUrl
      const cur = get().current
      if (proxy && cur && proxyTriedFor !== cur.id && audio.src && !audio.src.includes('/api/proxy')) {
        // Direct stream refused (IP-bound googlevideo URL): retry via proxy.
        proxyTriedFor = cur.id
        const at = audio.currentTime || 0
        audio.src = proxy
        audio.addEventListener('loadedmetadata', function once() {
          audio.removeEventListener('loadedmetadata', once)
          if (at > 1) audio.currentTime = at
        })
        audio.play().catch(() => set({error: 'Stream refused both directly and via proxy.', playing: false, resolving: false}))
        set({via: get().via + ' · proxy'})
      } else if (cur) {
        set({error: `Could not play "${cur.title}" — the stream was refused.`, playing: false, resolving: false})
      }
    })
  }

  const posInOrder = () => get().order.indexOf(get().index)

  return {
    queue: [], order: [], index: -1, current: null,
    playing: false, resolving: false, position: 0, duration: 0,
    shuffle: false, repeat: 'off', volume: 1, via: '', error: '', radioMode: false, embedMode: false,

    async playQueue(tracks, startIndex = 0, radio = false) {
      if (!tracks.length) return
      const order = get().shuffle
        ? shuffledOrder(tracks.length, startIndex)
        : tracks.map((_, i) => i)
      set({queue: tracks, order, index: startIndex, radioMode: radio})
      await loadAndPlay(tracks[startIndex], set, get)
    },

    async playTrack(track, context) {
      const list = context && context.some(t => t.id === track.id) ? context : [track]
      await get().playQueue(list, list.findIndex(t => t.id === track.id))
    },

    toggle() {
      if (get().embedMode) { embedToggle(); return }
      if (!audio || !get().current) return
      if (audio.paused) audio.play().catch(() => {})
      else audio.pause()
    },

    async next(manual = true) {
      const s = get()
      const idx = nextIndex(s.order, posInOrder(), s.repeat, manual)
      if (idx == null) {
        // End of queue: in radio mode, extend with related songs.
        if (s.radioMode && s.current) {
          const more = await radioTracks(s.current, new Set(s.queue.map(t => t.id)))
          if (more.length) {
            const queue = [...s.queue, ...more]
            const order = s.shuffle ? shuffledOrder(queue.length, s.index) : queue.map((_, i) => i)
            set({queue, order})
            return get().next(manual)
          }
        }
        set({playing: false})
        return
      }
      if (idx === s.index && s.repeat === 'one' && !manual) {
        if (s.embedMode) { embedSeek(0); embedToggle() }
        else if (audio) { audio.currentTime = 0; audio.play().catch(() => {}) }
        return
      }
      set({index: idx})
      await loadAndPlay(s.queue[idx], set, get)
    },

    async prev() {
      const s = get()
      if (get().embedMode && get().position > 3) { embedSeek(0); return }
      if (!get().embedMode && audio && audio.currentTime > 3) { audio.currentTime = 0; return }
      const idx = prevIndex(s.order, posInOrder())
      if (idx == null) return
      set({index: idx})
      await loadAndPlay(s.queue[idx], set, get)
    },

    seek(t) {
      if (get().embedMode) { embedSeek(t); set({position: t}); return }
      if (audio) { audio.currentTime = t; set({position: t}) }
    },
    setVolume(v) {
      if (audio) audio.volume = v
      embedSetVolume(v)
      set({volume: v})
    },
    toggleShuffle() {
      const s = get()
      const shuffle = !s.shuffle
      const order = shuffle
        ? shuffledOrder(s.queue.length, s.index)
        : s.queue.map((_, i) => i)
      set({shuffle, order})
    },
    cycleRepeat() {
      const order: RepeatMode[] = ['off', 'all', 'one']
      set({repeat: order[(order.indexOf(get().repeat) + 1) % 3]})
    },
    addToQueue(track) {
      const s = get()
      if (!s.queue.length) { get().playTrack(track); return }
      const queue = [...s.queue, track]
      set({queue, order: [...s.order, queue.length - 1]})
    },
    playNextInQueue(track) {
      const s = get()
      if (!s.queue.length) { get().playTrack(track); return }
      const queue = [...s.queue]
      queue.splice(s.index + 1, 0, track)
      const order = s.shuffle ? shuffledOrder(queue.length, s.index) : queue.map((_, i) => i)
      set({queue, order})
    },
    removeFromQueue(queueIndex) {
      const s = get()
      if (queueIndex === s.index) return
      const queue = s.queue.filter((_, i) => i !== queueIndex)
      const index = queueIndex < s.index ? s.index - 1 : s.index
      const order = s.shuffle ? shuffledOrder(queue.length, index) : queue.map((_, i) => i)
      set({queue, index, order})
    },
    async jumpTo(queueIndex) {
      const s = get()
      if (!s.queue[queueIndex]) return
      set({index: queueIndex})
      await loadAndPlay(s.queue[queueIndex], set, get)
    },
    async startRadio(seed) {
      set({resolving: true})
      const related = await radioTracks(seed, new Set())
      await get().playQueue([seed, ...related], 0, true)
    },
    clearError() { set({error: ''}) },
  }
})
