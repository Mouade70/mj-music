// Official YouTube IFrame embed engine — last-resort FULL-song playback.
// Runs on the user's own IP/connection (no datacenter bot wall, no CORS),
// so it works where server Innertube/Piped extraction is blocked.
// The player stays visible (dock) per YouTube embed requirements.
declare global { interface Window { YT: any; onYouTubeIframeAPIReady: () => void } }

let apiPromise: Promise<any> | null = null
let player: any = null
let ready = false
let poller: number | undefined

export interface EmbedCallbacks {
  onState: (playing: boolean) => void
  onEnded: () => void
  onTick: (position: number, duration: number) => void
  onError: (code: number) => void
}
let cb: EmbedCallbacks | null = null

function loadApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (!apiPromise) {
    apiPromise = new Promise((resolve) => {
      const prev = window.onYouTubeIframeAPIReady
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT) }
      const s = document.createElement('script')
      s.src = 'https://www.youtube.com/iframe_api'
      document.head.appendChild(s)
    })
  }
  return apiPromise
}

export async function embedPlay(videoId: string, callbacks: EmbedCallbacks): Promise<void> {
  cb = callbacks
  const YT = await loadApi()
  // Container renders when embedMode flips on; wait for it to mount.
  for (let i = 0; i < 50 && !document.getElementById('mj-yt-embed'); i++) {
    await new Promise(r => setTimeout(r, 100))
  }
  if (!player) {
    ready = false
    await new Promise<void>((resolve) => {
      player = new YT.Player('mj-yt-embed', {
        videoId,
        playerVars: {autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1},
        events: {
          onReady: (e: any) => { ready = true; e.target.playVideo(); resolve() },
          onStateChange: (e: any) => {
            if (e.data === YT.PlayerState.PLAYING) cb?.onState(true)
            if (e.data === YT.PlayerState.PAUSED) cb?.onState(false)
            if (e.data === YT.PlayerState.ENDED) cb?.onEnded()
          },
          onError: (e: any) => cb?.onError(e.data),
        },
      })
    })
  } else if (ready) {
    player.loadVideoById(videoId)
    player.playVideo()
  }
  window.clearInterval(poller)
  poller = window.setInterval(() => {
    try {
      if (player?.getCurrentTime) cb?.onTick(player.getCurrentTime() || 0, player.getDuration() || 0)
    } catch { /* noop */ }
  }, 500)
}

export function embedToggle() {
  if (!player) return
  const s = player.getPlayerState?.()
  if (s === 1) player.pauseVideo(); else player.playVideo()
}
export function embedSeek(t: number) { player?.seekTo?.(t, true) }
export function embedSetVolume(v: number) { player?.setVolume?.(Math.round(v * 100)) }
export function embedStop() {
  window.clearInterval(poller)
  try { player?.stopVideo?.() } catch { /* noop */ }
}
