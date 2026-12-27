// GET /api/proxy?url=<googlevideo url> — range-forwarding audio proxy.
// googlevideo stream URLs are bound to the resolving server's IP; when the
// browser's direct request is refused, playback retries through here so the
// request leaves from the same IP that resolved it. Host allowlist only.
import {cors} from './_shared.js'

const ALLOWED = /(^|\.)googlevideo\.com$|(^|\.)piped\.private\.coffee$|(^|\.)audius\.co$|(^|\.)googleusercontent\.com$|(^|\.)ytimg\.com$/

export default async function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  let target
  try { target = new URL(req.query?.url || '') } catch { return res.status(400).json({ok: false, error: 'bad url'}) }
  if (target.protocol !== 'https:' || !ALLOWED.test(target.hostname)) {
    return res.status(403).json({ok: false, error: 'host not allowed'})
  }
  const headers = {'User-Agent': 'Mozilla/5.0'}
  if (req.headers.range) headers.Range = req.headers.range
  let upstream
  try {
    upstream = await fetch(target.toString(), {headers, redirect: 'follow'})
  } catch (e) {
    return res.status(502).json({ok: false, error: 'upstream fetch failed', detail: String(e.name || e)})
  }
  res.status(upstream.status)
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const v = upstream.headers.get(h)
    if (v) res.setHeader(h, v)
  }
  if (!upstream.body) return res.end()
  const reader = upstream.body.getReader()
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      res.write(Buffer.from(value))
    }
  } catch { /* client went away */ }
  res.end()
}
