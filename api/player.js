// POST {videoId} -> full-song audio stream URL.
// Tries Innertube playback clients in Metrolist's order of preference:
// VISIONOS 0.1 (tokenless), ANDROID_VR, IOS, WEB_REMIX, ANDROID_MUSIC.
// Returns the best direct audio adaptiveFormat; never a preview.
import {CLIENTS, cors, innertube} from './_shared.js'

function bestAudio(formats = []) {
  const audio = formats.filter(f => f.mimeType?.startsWith('audio/') && f.url)
  if (!audio.length) return null
  // Prefer AAC/mp4 (plays everywhere incl. Safari), highest bitrate; then opus.
  const mp4 = audio.filter(f => f.mimeType.startsWith('audio/mp4'))
  const pool = mp4.length ? mp4 : audio
  return pool.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0]
}

export default async function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  let videoId = req.query?.videoId
  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
      videoId = body.videoId || videoId
    } catch { /* ignore */ }
  }
  if (!videoId || !/^[\w-]{6,20}$/.test(videoId)) {
    return res.status(400).json({ok: false, error: 'videoId required'})
  }
  const attempts = []
  for (const client of CLIENTS) {
    try {
      const r = await innertube('player', client, {videoId, racyCheckOk: true, contentCheckOk: true})
      const d = r.json || {}
      const status = d.playabilityStatus?.status || `HTTP ${r.status}`
      const reason = d.playabilityStatus?.reason || ''
      const fmt = bestAudio(d.streamingData?.adaptiveFormats)
      attempts.push({client: client.name, status, reason: reason.slice(0, 120), audioFormats: fmt ? 1 : 0})
      if (status === 'OK' && fmt) {
        const vd = d.videoDetails || {}
        return res.status(200).json({
          ok: true, videoId, client: client.name,
          url: fmt.url, mimeType: fmt.mimeType, bitrate: fmt.bitrate || 0,
          duration: Number(vd.lengthSeconds || 0),
          title: vd.title || '', artist: vd.author || '',
          // googlevideo URLs can be IP-bound; the client falls back to this
          // same-origin proxy if direct playback is refused.
          proxyUrl: `/api/proxy?url=${encodeURIComponent(fmt.url)}`,
          attempts,
        })
      }
    } catch (e) {
      attempts.push({client: client.name, status: 'ERROR', reason: String(e.name || e)})
    }
  }
  return res.status(502).json({
    ok: false, videoId,
    error: 'No Innertube client returned a playable full stream from this server',
    attempts,
  })
}
