// GET /api/trending -> home shelves data.
// Trending songs from the YouTube Music catalog (curated chart queries via
// Innertube), with Audius trending as the independent shelf / fallback.
import {cors, innertube, webRemix, parseMusicSearch, fetchJson} from './_shared.js'

const SONGS_FILTER = 'EgWKAQIIAWoMEAMQBBAJEA4QChAF'

async function chartSearch(q) {
  const r = await innertube('search', webRemix(), {query: q, params: SONGS_FILTER}, 'music.youtube.com')
  return parseMusicSearch(r.json)
}

async function audiusTrending() {
  const r = await fetchJson('https://discoveryprovider.audius.co/v1/tracks/trending?app_name=MJMusic', {}, 9000)
  return (r.json?.data || []).slice(0, 24).map(t => ({
    id: 'au:' + t.id, audiusId: t.id, title: t.title,
    artist: t.user?.name || 'Unknown artist', album: t.genre || '',
    duration: t.duration || 0,
    artwork: t.artwork?.['480x480'] || t.artwork?.['150x150'] || '',
    source: 'audius',
    streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${t.id}/stream?app_name=MJMusic`,
  }))
}

export default async function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  const [hits, fresh, audius] = await Promise.allSettled([
    chartSearch('most popular songs right now'),
    chartSearch('new pop songs 2026'),
    audiusTrending(),
  ])
  const trending = hits.status === 'fulfilled' ? hits.value : []
  const newReleases = fresh.status === 'fulfilled' ? fresh.value : []
  const independent = audius.status === 'fulfilled' ? audius.value : []
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600')
  return res.status(200).json({
    ok: trending.length + independent.length > 0,
    source: trending.length ? 'innertube' : 'audius',
    trending: trending.slice(0, 24),
    newReleases: newReleases.slice(0, 24),
    independent,
  })
}
