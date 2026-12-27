// Synced lyrics from LRCLIB (the open lyrics provider Metrolist also uses).
import type {Track} from './types'

export interface LyricLine {time: number; text: string}
export interface Lyrics {synced: LyricLine[]; plain: string}

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of lrc.split('\n')) {
    const m = raw.match(/\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)/)
    if (m) lines.push({time: Number(m[1]) * 60 + Number(m[2]), text: m[3].trim()})
  }
  return lines.sort((a, b) => a.time - b.time)
}

export async function fetchLyrics(track: Track): Promise<Lyrics | null> {
  const cleanTitle = track.title.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s*\[.*?\]\s*/g, ' ').trim()
  const params = new URLSearchParams({artist_name: track.artist, track_name: cleanTitle})
  if (track.duration) params.set('duration', String(track.duration))
  try {
    let r = await fetch(`https://lrclib.net/api/get?${params}`)
    if (!r.ok) {
      const search = new URLSearchParams({track_name: cleanTitle, artist_name: track.artist})
      r = await fetch(`https://lrclib.net/api/search?${search}`)
      if (!r.ok) return null
      const arr = await r.json()
      const hit = Array.isArray(arr) ? arr.find((x: any) => x.syncedLyrics) || arr[0] : null
      if (!hit) return null
      return {synced: hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : [], plain: hit.plainLyrics || ''}
    }
    const j = await r.json()
    if (!j.syncedLyrics && !j.plainLyrics) return null
    return {synced: j.syncedLyrics ? parseLrc(j.syncedLyrics) : [], plain: j.plainLyrics || ''}
  } catch {
    return null
  }
}
