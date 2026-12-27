// Full-song stream resolution chain (never a 30s preview):
//   1. Own /api/player  — Innertube clients VISIONOS -> ANDROID_VR -> IOS ->
//      WEB_REMIX -> ANDROID_MUSIC, best audio adaptiveFormat.
//   2. Piped /streams instances — audioStreams, best AAC.
//   3. Audius title+artist match — full independent-catalog track.
// If all fail, an honest "unavailable" error with per-source detail.
import type {Track, ResolvedStream} from './types'
import {audiusSearch} from './innertube'

const PIPED = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.yt',
  'https://pipedapi.leptons.xyz',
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

export async function resolveStream(track: Track): Promise<ResolvedStream> {
  const failures: string[] = []

  if (track.source === 'audius' && track.streamUrl) {
    return {url: track.streamUrl, via: 'Audius'}
  }

  if (track.videoId) {
    // 1) Own Innertube player endpoint
    try {
      const r = await fetch('/api/player', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({videoId: track.videoId}),
      })
      const j = await r.json().catch(() => null)
      if (j?.ok && j.url) {
        return {url: j.url, proxyUrl: j.proxyUrl, via: `Innertube ${j.client}`, bitrate: j.bitrate, mimeType: j.mimeType}
      }
      const detail = (j?.attempts || []).map((a: any) => `${a.client}:${a.status}`).join(', ')
      failures.push(`Innertube (${detail || 'no response'})`)
    } catch (e: any) {
      failures.push(`Innertube (${e.name || 'network'})`)
    }

    // 2) Piped extraction instances
    for (const base of PIPED) {
      try {
        const ctrl = new AbortController()
        const t = setTimeout(() => ctrl.abort(), 9000)
        const r = await fetch(`${base}/streams/${track.videoId}`, {signal: ctrl.signal})
        clearTimeout(t)
        if (!r.ok) { failures.push(`Piped ${new URL(base).hostname}:${r.status}`); continue }
        const j = await r.json()
        const streams = (j.audioStreams || []).filter((s: any) => s.url)
        if (!streams.length) { failures.push(`Piped ${new URL(base).hostname}:no-audio`); continue }
        const mp4 = streams.filter((s: any) => (s.mimeType || s.format || '').includes('mp4') || s.codec === 'mp4a')
        const pool = mp4.length ? mp4 : streams
        const best = pool.sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0))[0]
        return {url: best.url, via: 'Piped', bitrate: best.bitrate, mimeType: best.mimeType}
      } catch (e: any) {
        failures.push(`Piped ${new URL(base).hostname}:${e.name || 'error'}`)
      }
    }
  }

  // 3) Audius full-track match
  try {
    const cands = await audiusSearch(`${track.title} ${track.artist}`, 15)
    const scored = cands
      .map(c => ({c, s: matchScore(track, c)}))
      .sort((a, b) => b.s - a.s)
    if (scored.length && scored[0].s >= 5 && scored[0].c.streamUrl) {
      return {url: scored[0].c.streamUrl, via: 'Audius match'}
    }
    failures.push('Audius (no confident full-track match)')
  } catch {
    failures.push('Audius (unreachable)')
  }

  throw new Error(`Full stream unavailable for "${track.title}". Tried: ${failures.join(' · ')}`)
}
