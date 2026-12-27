// Local-first library (Dexie / IndexedDB): liked, recent, playlists, searches.
import Dexie, {type Table} from 'dexie'
import type {Track} from './types'

export interface LikedRow {id: string; track: Track; addedAt: number}
export interface RecentRow {id: string; track: Track; playedAt: number}
export interface PlaylistRow {id: string; name: string; tracks: Track[]; createdAt: number}
export interface SearchRow {q: string; at: number}

class MJDb extends Dexie {
  liked!: Table<LikedRow, string>
  recent!: Table<RecentRow, string>
  playlists!: Table<PlaylistRow, string>
  searches!: Table<SearchRow, string>
  constructor() {
    super('mj-music')
    this.version(1).stores({
      liked: 'id, addedAt',
      recent: 'id, playedAt',
      playlists: 'id, createdAt',
      searches: 'q, at',
    })
  }
}

export const db = new MJDb()

export const library = {
  async toggleLike(track: Track): Promise<boolean> {
    const existing = await db.liked.get(track.id)
    if (existing) { await db.liked.delete(track.id); return false }
    await db.liked.put({id: track.id, track, addedAt: Date.now()})
    return true
  },
  async likedIds(): Promise<Set<string>> {
    return new Set((await db.liked.toArray()).map(r => r.id))
  },
  async likedTracks(): Promise<Track[]> {
    return (await db.liked.orderBy('addedAt').reverse().toArray()).map(r => r.track)
  },
  async addRecent(track: Track) {
    await db.recent.put({id: track.id, track, playedAt: Date.now()})
    const all = await db.recent.orderBy('playedAt').reverse().toArray()
    if (all.length > 60) await db.recent.bulkDelete(all.slice(60).map(r => r.id))
  },
  async recentTracks(limit = 30): Promise<Track[]> {
    return (await db.recent.orderBy('playedAt').reverse().limit(limit).toArray()).map(r => r.track)
  },
  async playlists(): Promise<PlaylistRow[]> {
    return db.playlists.orderBy('createdAt').reverse().toArray()
  },
  async createPlaylist(name: string, first?: Track): Promise<PlaylistRow> {
    const row: PlaylistRow = {
      id: 'pl:' + Date.now().toString(36), name,
      tracks: first ? [first] : [], createdAt: Date.now(),
    }
    await db.playlists.put(row)
    return row
  },
  async addToPlaylist(id: string, track: Track) {
    const row = await db.playlists.get(id)
    if (!row || row.tracks.some(t => t.id === track.id)) return
    row.tracks.push(track)
    await db.playlists.put(row)
  },
  async deletePlaylist(id: string) { await db.playlists.delete(id) },
  async removeFromPlaylist(id: string, trackId: string) {
    const row = await db.playlists.get(id)
    if (!row) return
    row.tracks = row.tracks.filter(t => t.id !== trackId)
    await db.playlists.put(row)
  },
  async addSearch(q: string) {
    if (q.trim()) await db.searches.put({q: q.trim(), at: Date.now()})
  },
  async recentSearches(): Promise<string[]> {
    return (await db.searches.orderBy('at').reverse().limit(10).toArray()).map(r => r.q)
  },
}
