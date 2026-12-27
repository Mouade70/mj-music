// GET /api/search?q=...          -> YouTube Music catalog songs (Innertube
//                                    WEB_REMIX search, Piped fallback, Audius last)
// GET /api/search?suggest=...    -> search suggestions
import {cors, innertube, webRemix, parseMusicSearch, piped, normalizePiped, audiusSearch} from './_shared.js'

const SONGS_FILTER = 'EgWKAQIIAWoMEAMQBBAJEA4QChAF'

export default async function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  const q = (req.query?.q || '').toString().trim()
  const suggest = (req.query?.suggest || '').toString().trim()

  if (suggest) {
    try {
      const r = await innertube('music/get_search_suggestions', webRemix(), {input: suggest}, 'music.youtube.com')
      const out = []
      const walk = (n) => {
        if (!n || typeof n !== 'object') return
        if (n.searchSuggestionRenderer?.suggestion?.runs) {
          out.push(n.searchSuggestionRenderer.suggestion.runs.map(x => x.text).join(''))
        }
        Object.values(n).forEach(v => Array.isArray(v) ? v.forEach(walk) : walk(v))
      }
      walk(r.json)
      if (out.length) return res.status(200).json({ok: true, source: 'innertube', suggestions: [...new Set(out)].slice(0, 8)})
    } catch { /* fall through */ }
    try {
      const {json} = await piped(`/suggestions?query=${encodeURIComponent(suggest)}`, 5000)
      return res.status(200).json({ok: true, source: 'piped', suggestions: (json || []).slice(0, 8)})
    } catch {
      return res.status(200).json({ok: true, source: 'none', suggestions: []})
    }
  }

  if (!q) return res.status(400).json({ok: false, error: 'q required'})

  // 1) YouTube Music catalog via Innertube (the Metrolist search path)
  try {
    const r = await innertube('search', webRemix(), {query: q, params: SONGS_FILTER}, 'music.youtube.com')
    const tracks = parseMusicSearch(r.json)
    if (tracks.length) {
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600')
      return res.status(200).json({ok: true, source: 'innertube', query: q, tracks: tracks.slice(0, 30)})
    }
  } catch { /* fall through */ }

  // 2) Piped music_songs
  try {
    const {json, instance} = await piped(`/search?q=${encodeURIComponent(q)}&filter=music_songs`)
    const tracks = normalizePiped(json?.items || [])
    if (tracks.length) return res.status(200).json({ok: true, source: 'piped', instance, query: q, tracks})
  } catch { /* fall through */ }

  // 3) Audius full tracks (independent catalog, always full songs)
  try {
    const tracks = await audiusSearch(q)
    return res.status(200).json({ok: true, source: 'audius', query: q, tracks})
  } catch (e) {
    return res.status(502).json({ok: false, error: 'All search sources failed', detail: String(e.message || e)})
  }
}
