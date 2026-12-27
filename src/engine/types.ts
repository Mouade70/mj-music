export interface Track {
  id: string
  videoId?: string
  audiusId?: string
  title: string
  artist: string
  album?: string
  duration: number // seconds, 0 = unknown
  artwork: string
  source: 'youtube' | 'audius'
  streamUrl?: string // Audius direct full stream
}

export interface ResolvedStream {
  url: string
  proxyUrl?: string
  via: string // e.g. "Innertube IOS", "Piped", "Audius"
  bitrate?: number
  mimeType?: string
  embed?: boolean // play via official YouTube embed (full song, user IP)
}

export type RepeatMode = 'off' | 'all' | 'one'

export const fmtTime = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, '0')}`
}
