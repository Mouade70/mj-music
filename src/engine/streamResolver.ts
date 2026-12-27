// Full-song stream resolution chain (never a 30s preview), fastest first:
//   Parallel race:
//     a. Client-side Innertube via CORS proxies (request leaves from a proxy,
//        but some proxies pass the user's region; cheap to try, 7s cap)
//     b. Own /api/player — server Innertube (VISIONOS/ANDROID_VR/IOS/...)
//     c. Piped /streams instances
//   Then: Audius title+artist full-track match.
//   Last resort: official YouTube embed (full song on the user's own IP —
//   works where every datacenter-IP extractor is bot-blocked).
import type {Track, ResolvedStream} from './types'
import {audiusSearch} from './innertube'

const PIPED = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.reallyaweso.me',
  'https://api.piped.yt',
  'https://pipedapi.leptons.xyz',
]

// Public Innertube client identities (same approach as Metrolist's InnerTubeX).
const CLIENTS = [
  {name: 'IOS', id: '5', key: 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc',
   client: {clientName: 'IOS', clientVersion: '20.03.02', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iOS', osVersion: '18.2.1.22C161', hl: 'en', gl: 'US'}},
  {name: 'ANDROID_VR', id: '28', key: 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w',
   client: {clientName: 'ANDROID_VR', clientVersion: '1.65.10', deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12L', androidSdkVersion: 32, hl: 'en', gl: 'US'}},
]

const PROXIES: ((u: string) => string)[] = [
  u => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  u => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  u => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
]

const norm = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()

function matchScore(track: Track, cand: Track): number {
  const titleTokens = new Set(norm(track.title).split(' ').filter(w => w.length > 2))
  const candText = norm(`${cand.title} ${cand.artist}`)
  let score = 0
  titleTokens.forEach(w => { if (candText.includes(w)) score += 2 })
  if (norm(track.artist) && candText.includes(norm(track.artist).split(' ')[0])) score += 3
  if (track.duration && cand.duration) {
    const diff = Math.abs(track.duration - cand.duration)
    if (diff <= 5) score += 4
    else if (diff <= 15) score += 2
    else if (diff > 60) score -= 4
  }
  if (/cover|remix|live|karaoke|instrumental|sped|slowed/i.test(cand.title) &&
      !/cover|remix|live|karaoke|instrumental|sped|slowed/i.test(track.title)) score -= 3
  return score
}

function bestAudio(formats: any[] = []) {
  const audio = formats.filter(f => f.mimeType?.startsWith('audio/') && f.url)
  if (!audio.length) return null
  const mp4 = audio.filter(f => f.mimeType.startsWith('audio/mp4'))
  const pool = mp4.length ? mp4 : audio
  return pool.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0]
}

async function timedFetch(url: string, opts: RequestInit, ms: number) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try { return await fetch(url, {...opts, signal: ctrl.signal}) }
  finally { clearTimeout(t) }
}

// a) Client-side Innertube through CORS proxies.
async function viaClientProxy(videoId: string, failures: string[]): Promise<ResolvedStream> {
  const jobs: Promise<ResolvedStream>[] = []
  for (const c of CLIENTS) {
    const target = `https://www.youtube.com/youtubei/v1/player?key=${c.key}&prettyPrint=false`
    const body = JSON.stringify({context: {client: c.client}, videoId, racyCheckOk: true, contentCheckOk: true})
    for (const proxy of PROXIES) {
      jobs.push((async () => {
        const r = await timedFetch(proxy(target), {
          method: 'POST',
          headers: {'Content-Type': 'application/json', 'X-YouTube-Client-Name': c.id, 'X-YouTube-Client-Version': c.client.clientVersion},
          body,
        }, 7000)
        if (!r.ok) throw new Error(`proxy ${r.status}`)
        const j = await r.json()
        const fmt = bestAudio(j.streamingData?.adaptiveFormats)
        if (j.playabilityStatus?.status !== 'OK' || !fmt) throw new Error(j.playabilityStatus?.status || 'no-stream')
        return {url: fmt.url, via: `Innertube ${c.name} (client)`, bitrate: fmt.bitrate, mimeType: fmt.mimeType}
      })())
    }
  }
  try { return await Promise.any(jobs) }
  catch { failures.push('Client Innertube proxies (blocked)'); throw new Error('client-proxy') }
}

// b) Own server Innertube endpoint.
async function viaServer(videoId: string, failures: string[]): Promise<ResolvedStream> {
  const r = await timedFetch('/api/player', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({videoId}),
  }, 20000)
  const j = await r.json().catch(() => null)
  if (j?.ok && j.url) {
    return {url: j.url, proxyUrl: j.proxyUrl, via: `Innertube ${j.client}`, bitrate: j.bitrate, mimeType: j.mimeType}
  }
  const detail = (j?.attempts || []).map((a: any) => `${a.client}:${a.status}`).join(', ')
  failures.push(`Server Innertube (${detail || 'no response'})`)
  throw new Error('server')
}

// c) Piped extraction instances, raced.
async function viaPiped(videoId: string, failures: string[]): Promise<ResolvedStream> {
  const jobs = PIPED.map(base => (async (): Promise<ResolvedStream> => {
    const r = await timedFetch(`${base}/streams/${videoId}`, {}, 8000)
    if (!r.ok) throw new Error(`${new URL(base).hostname}:${r.status}`)
    const j = await r.json()
    const streams = (j.audioStreams || []).filter((s: any) => s.url)
    if (!streams.length) throw new Error(`${new URL(base).hostname}:no-audio`)
    const mp4 = streams.filter((s: any) => (s.mimeType || s.format || '').includes('mp4') || s.codec === 'mp4a')
    const pool = mp4.length ? mp4 : streams
    const best = pool.sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0))[0]
    return {url: best.url, via: 'Piped', bitrate: best.bitrate, mimeType: best.mimeType}
  })())
  try { return await Promise.any(jobs) }
  catch { failures.push('Piped (all instances down/blocked)'); throw new Error('piped') }
}

export async function resolveStream(track: Track): Promise<ResolvedStream> {
  const failures: string[] = []

  if (track.source === 'audius' && track.streamUrl) {
    return {url: track.streamUrl, via: 'Audius'}
  }

  if (track.videoId) {
    // Race client proxies + server + Piped; first full stream wins.
    try {
      return await Promise.any([
        viaClientProxy(track.videoId, failures),
        viaServer(track.videoId, failures),
        viaPiped(track.videoId, failures),
      ])
    } catch { /* all extractors failed; continue down the chain */ }
  }

  // Audius full-track match.
  try {
    const cands = await audiusSearch(`${track.title} ${track.artist}`, 15)
    const scored = cands.map(c => ({c, s: matchScore(track, c)})).sort((a, b) => b.s - a.s)
    if (scored.length && scored[0].s >= 5 && scored[0].c.streamUrl) {
      return {url: scored[0].c.streamUrl, via: 'Audius match'}
    }
    failures.push('Audius (no confident full-track match)')
  } catch {
    failures.push('Audius (unreachable)')
  }

  // Last resort: official YouTube embed — full song, user's own connection.
  if (track.videoId) {
    return {url: '', via: 'YouTube embed · full song', embed: true}
  }

  throw new Error(`Full stream unavailable for "${track.title}". Tried: ${failures.join(' · ')}`)
}
