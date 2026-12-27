// Catalog access: YouTube Music search/suggestions/trending through the
// app's own serverless Innertube layer, with direct Piped and Audius
// fallbacks so the app still works when /api is unavailable (local dev).
import type {Track} from './types'

const PIPED = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.yt',
]
const AUDIUS = 'https://discoveryprovider.audius.co/v1'

async function getJson(url: string, timeoutMs = 12000): Promise<any> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, {signal: ctrl.signal})
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return await r.json()
  } finally { clearTimeout(t) }
}

export function audiusTrack(t: any): Track {
  return {
    id: 'au:' + t.id, audiusId: t.id, title: t.title,
    artist: t.user?.name || 'Unknown artist', album: t.genre || '',
    duration: t.duration || 0,
    artwork: t.artwork?.['480x480'] || t.artwork?.['150x150'] || '',
    source: 'audius',
    streamUrl: `${AUDIUS}/tracks/${t.id}/stream?app_name=MJMusic`,
  }
}

export async function audiusSearch(q: string, limit = 20): Promise<Track[]> {
  const j = await getJson(`${AUDIUS}/tracks/search?query=${encodeURIComponent(q)}&app_name=MJMusic`)
  return (j.data || []).slice(0, limit).map(audiusTrack)
}

export async function audiusTrending(): Promise<Track[]> {
  const j = await getJson(`${AUDIUS}/tracks/trending?app_name=MJMusic`)
  return (j.data || []).slice(0, 24).map(audiusTrack)
}

function pipedTracks(items: any[] = []): Track[] {
  return items
    .filter(i => i?.url?.includes('/watch?v='))
    .map(i => {
      const videoId = i.url.split('v=')[1]?.split('&')[0] || ''
      return {
        id: 'yt:' + videoId, videoId, title: i.title || 'Untitled',
        artist: (i.uploaderName || '').replace(/\s*-\s*Topic$/i, '') || 'Unknown artist',
        album: '', duration: i.duration || 0, artwork: i.thumbnail || '',
        source: 'youtube' as const,
      }
    })
    .filter(t => t.videoId)
}

export interface SearchResult {tracks: Track[]; source: string}

export async function searchSongs(q: string): Promise<SearchResult> {
  try {
    const j = await getJson(`/api/search?q=${encodeURIComponent(q)}`)
    if (j.ok && j.tracks?.length) return {tracks: j.tracks, source: j.source}
  } catch { /* fall through */ }
  for (const base of PIPED) {
    try {
      const j = await getJson(`${base}/search?q=${encodeURIComponent(q)}&filter=music_songs`, 8000)
      const tracks = pipedTracks(j.items)
      if (tracks.length) return {tracks, source: 'piped'}
    } catch { /* next instance */ }
  }
  return {tracks: await audiusSearch(q), source: 'audius'}
}

export async function suggestions(q: string): Promise<string[]> {
  if (q.trim().length < 2) return []
  try {
    const j = await getJson(`/api/search?suggest=${encodeURIComponent(q)}`, 6000)
    if (j.suggestions?.length) return j.suggestions
  } catch { /* fall through */ }
  for (const base of PIPED) {
    try {
      const j = await getJson(`${base}/suggestions?query=${encodeURIComponent(q)}`, 5000)
      if (Array.isArray(j) && j.length) return j.slice(0, 8)
    } catch { /* next */ }
  }
  return []
}

export interface HomeData {
  trending: Track[]
  newReleases: Track[]
  independent: Track[]
  source: string
}

export async function homeData(): Promise<HomeData> {
  try {
    const j = await getJson('/api/trending', 20000)
    if (j.ok) return {trending: j.trending || [], newReleases: j.newReleases || [], independent: j.independent || [], source: j.source}
  } catch { /* fall through */ }
  const [trending, independent] = await Promise.allSettled([
    searchSongs('top hits 2026').then(r => r.tracks),
    audiusTrending(),
  ])
  return {
    trending: trending.status === 'fulfilled' ? trending.value : [],
    newReleases: [],
    independent: independent.status === 'fulfilled' ? independent.value : [],
    source: 'fallback',
  }
}
