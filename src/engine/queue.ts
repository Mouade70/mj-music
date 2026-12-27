// Metrolist-like queue semantics: an ordered queue, a shuffle order kept
// separate from the queue itself, repeat modes, and radio ("next" suggestions
// seeded from the current song, like Metrolist's automix/radio).
import type {Track, RepeatMode} from './types'
import {searchSongs} from './innertube'

export function shuffledOrder(length: number, currentIndex: number): number[] {
  const rest = Array.from({length}, (_, i) => i).filter(i => i !== currentIndex)
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return currentIndex >= 0 ? [currentIndex, ...rest] : rest
}

export function nextIndex(
  order: number[], posInOrder: number, repeat: RepeatMode, manual: boolean,
): number | null {
  if (!order.length) return null
  if (repeat === 'one' && !manual) return order[posInOrder]
  if (posInOrder + 1 < order.length) return order[posInOrder + 1]
  if (repeat === 'all' || manual) return order[0]
  return null
}

export function prevIndex(order: number[], posInOrder: number): number | null {
  if (!order.length) return null
  if (posInOrder > 0) return order[posInOrder - 1]
  return order[order.length - 1]
}

/** Radio: related songs seeded from a track (artist catalogue + similar). */
export async function radioTracks(seed: Track, excludeIds: Set<string>): Promise<Track[]> {
  const queries = [`${seed.artist} top songs`, `${seed.title} ${seed.artist} similar songs`]
  const out: Track[] = []
  const seen = new Set(excludeIds)
  seen.add(seed.id)
  for (const q of queries) {
    try {
      const {tracks} = await searchSongs(q)
      for (const t of tracks) {
        if (!seen.has(t.id)) { seen.add(t.id); out.push(t) }
      }
    } catch { /* keep whatever we have */ }
    if (out.length >= 20) break
  }
  return out.slice(0, 25)
}
