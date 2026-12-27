export interface LyricLine { time: number; text: string }
export async function fetchLyrics(title: string, artist: string, duration: number): Promise<LyricLine[] | null> {
  const clean = title.replace(/\(.*?\)|\[.*?\]/g, '').trim();
  const params = new URLSearchParams({ track_name: clean, artist_name: artist.split(',')[0].trim() });
  if (duration) params.set('duration', String(Math.round(duration)));
  try {
    let res = await fetch(`https://lrclib.net/api/get?${params}`);
    if (!res.ok) {
      res = await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: clean, artist_name: artist.split(',')[0].trim() })}`);
      if (!res.ok) return null;
      const arr = await res.json();
      const hit = Array.isArray(arr) ? arr.find((x) => x.syncedLyrics) || arr[0] : null;
      return hit ? parse(hit.syncedLyrics || hit.plainLyrics) : null;
    }
    const data = await res.json();
    return parse(data.syncedLyrics || data.plainLyrics);
  } catch { return null; }
}
function parse(raw?: string | null): LyricLine[] | null {
  if (!raw) return null;
  const lines: LyricLine[] = [];
  for (const line of raw.split('\n')) {
    const m = line.match(/\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)/);
    if (m) lines.push({ time: Number(m[1]) * 60 + Number(m[2]), text: m[3].trim() });
    else if (line.trim()) lines.push({ time: -1, text: line.trim() });
  }
  return lines.length ? lines : null;
}
