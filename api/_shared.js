// Shared helpers for MJ Music serverless functions.
// Clean-room Innertube client definitions (public client identities, the same
// approach Metrolist's InnerTubeX layer uses: named clients, no account).
export const PIPED_INSTANCES = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.reallyaweso.me',
  'https://api.piped.yt',
  'https://pipedapi.leptons.xyz',
]

export const CLIENTS = [
  {
    name: 'VISIONOS', id: '101', key: 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    client: {clientName: 'VISIONOS', clientVersion: '0.1', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '25.0.22N5279m', hl: 'en', gl: 'US'},
  },
  {
    name: 'ANDROID_VR', id: '28', key: 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w',
    ua: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; Quest 3) gzip',
    client: {clientName: 'ANDROID_VR', clientVersion: '1.65.10', deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12L', androidSdkVersion: 32, hl: 'en', gl: 'US'},
  },
  {
    name: 'IOS', id: '5', key: 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc',
    ua: 'com.google.ios.youtube/20.03.02 (iPhone16,2; U; CPU iOS 18_2_1 like Mac OS X)',
    client: {clientName: 'IOS', clientVersion: '20.03.02', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iOS', osVersion: '18.2.1.22C161', hl: 'en', gl: 'US'},
  },
  {
    name: 'WEB_REMIX', id: '67', key: 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    client: {clientName: 'WEB_REMIX', clientVersion: '1.20241202.01.00', hl: 'en', gl: 'US'},
  },
  {
    name: 'ANDROID_MUSIC', id: '21', key: 'AIzaSyAOghZGza2MQSZkY_zfZlstN_WjBU9-6bU',
    ua: 'com.google.android.apps.youtube.music/6.33.52 (Linux; U; Android 13) gzip',
    client: {clientName: 'ANDROID_MUSIC', clientVersion: '6.33.52', deviceMake: 'Google', deviceModel: 'Pixel 7', osName: 'Android', osVersion: '13', androidSdkVersion: 33, hl: 'en', gl: 'US'},
  },
]

export function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Range')
}

export async function fetchJson(url, opts = {}, timeoutMs = 9000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, {...opts, signal: ctrl.signal})
    const text = await r.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* not json */ }
    return {status: r.status, ok: r.ok, json, text: text.slice(0, 400)}
  } finally { clearTimeout(t) }
}

export async function innertube(endpoint, clientDef, body, host = 'www.youtube.com') {
  return fetchJson(`https://${host}/youtubei/v1/${endpoint}?key=${clientDef.key}&prettyPrint=false`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-YouTube-Client-Name': clientDef.id,
      'X-YouTube-Client-Version': clientDef.client.clientVersion,
      'User-Agent': clientDef.ua,
      ...(host === 'music.youtube.com' ? {Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/'} : {}),
    },
    body: JSON.stringify({context: {client: clientDef.client}, ...body}),
  })
}

export const webRemix = () => CLIENTS.find(c => c.name === 'WEB_REMIX')

export function cleanArtist(a = '') {
  return a.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim() || 'Unknown artist'
}

export function parseDuration(s = '') {
  const p = s.split(':').map(Number)
  if (p.some(isNaN)) return 0
  return p.reduce((acc, n) => acc * 60 + n, 0)
}

// Parse YouTube Music search shelves (musicResponsiveListItemRenderer) into tracks.
export function parseMusicSearch(json) {
  const tracks = []
  const seen = new Set()
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    const item = node.musicResponsiveListItemRenderer
    if (item) {
      const cols = item.flexColumns || []
      const runs = (i) => cols[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []
      const title = runs(0).map(r => r.text).join('').trim()
      const meta = runs(1)
      const videoId =
        item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
        item.navigationEndpoint?.watchEndpoint?.videoId ||
        meta.find(r => r.navigationEndpoint?.watchEndpoint?.videoId)?.navigationEndpoint?.watchEndpoint?.videoId
      if (title && videoId && !seen.has(videoId)) {
        seen.add(videoId)
        const parts = meta.map(r => r.text)
        const durText = [...parts].reverse().find(t => /^\d+:\d{2}(:\d{2})?$/.test(t.trim()))
        // Meta runs look like: Artist [& Artist] • Album • 3:24
        const segments = parts.join('').split('•').map(x => x.trim()).filter(Boolean)
          .filter(x => !/^(song|video|single|album|ep)$/i.test(x))
          .filter(x => x !== (durText || '').trim())
        const artistText = segments[0] || ''
        const albumText = segments.length > 1 ? segments[segments.length - 1] : ''
        const thumbs = item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || []
        let artwork = thumbs.length ? thumbs[thumbs.length - 1].url : ''
        artwork = artwork.replace(/=w\d+-h\d+/, '=w544-h544')
        tracks.push({
          id: 'yt:' + videoId, videoId, title,
          artist: cleanArtist(artistText),
          album: (albumText === artistText || albumText === title) ? '' : albumText,
          duration: durText ? parseDuration(durText.trim()) : 0,
          artwork, source: 'youtube',
        })
      }
    }
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') walk(v)
    }
  }
  walk(json)
  return tracks.filter(t => !t.duration || t.duration <= 900)
}

export function normalizePiped(items = []) {
  return items
    .filter(i => i && (i.type === 'stream' || i.url?.includes('/watch?v=')))
    .map(i => {
      const videoId = (i.url || '').split('v=')[1]?.split('&')[0] || ''
      return {
        id: 'yt:' + videoId, videoId, title: i.title || 'Untitled',
        artist: cleanArtist(i.uploaderName || ''), album: '',
        duration: i.duration || 0, artwork: i.thumbnail || '', source: 'youtube',
      }
    })
    .filter(t => t.videoId && t.duration !== 0 ? t.duration > 30 : true)
}

export async function piped(path, timeoutMs = 7000) {
  let lastErr = 'no instance'
  for (const base of PIPED_INSTANCES) {
    try {
      const r = await fetchJson(base + path, {headers: {'User-Agent': 'MJMusic/2.0'}}, timeoutMs)
      if (r.ok && r.json) return {json: r.json, instance: base}
      lastErr = `${base} -> ${r.status}`
    } catch (e) { lastErr = `${base} -> ${e.name}` }
  }
  throw new Error(lastErr)
}

export async function audiusSearch(q, limit = 20) {
  const r = await fetchJson(
    `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=MJMusic`, {}, 9000)
  const data = r.json?.data || []
  return data.slice(0, limit).map(t => ({
    id: 'au:' + t.id, audiusId: t.id, title: t.title,
    artist: t.user?.name || 'Unknown artist', album: t.genre || '',
    duration: t.duration || 0,
    artwork: t.artwork?.['480x480'] || t.artwork?.['150x150'] || '',
    source: 'audius',
    streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${t.id}/stream?app_name=MJMusic`,
  }))
}
