import Dexie, { type Table } from 'dexie';
import type { Track } from './types';

export interface Playlist { id?: number; name: string; createdAt: number; tracks: Track[] }
export interface Fav { trackId: string; track: Track; at: number }
export interface HistoryRow { trackId: string; track: Track; at: number }

class MJDB extends Dexie {
  playlists!: Table<Playlist, number>;
  favorites!: Table<Fav, string>;
  history!: Table<HistoryRow, string>;
  constructor() {
    super('mj-music');
    this.version(1).stores({ playlists: '++id, createdAt', favorites: 'trackId, at', history: 'trackId, at' });
  }
}
export const db = new MJDB();
export const addHistory = (track: Track) => { void db.history.put({ trackId: track.id, track, at: Date.now() }); };
