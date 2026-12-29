import Dexie, { type Table } from 'dexie';
import type { Track } from './types';

export interface Playlist {
  id?: number; // local Dexie row id (device-local, meaningless elsewhere)
  uid?: string; // stable identity across sync/backup/devices
  sourceKey?: string; // import identity (service + remote playlist id)
  name: string; createdAt: number; updatedAt?: number; tracks: Track[];
  cover?: string; // custom cover (data URL) or chosen track artwork
  coverSource?: 'custom' | 'track';
}
export interface Fav { trackId: string; track: Track; at: number }
export interface HistoryRow { trackId: string; track: Track; at: number }
export interface TasteEvent { id?: number; kind: 'play'|'like'|'skip'|'search'|'complete'; track?: Track; query?: string; at: number }

class MJDB extends Dexie {
  playlists!: Table<Playlist, number>;
  favorites!: Table<Fav, string>;
  history!: Table<HistoryRow, string>;
  events!: Table<TasteEvent, number>;
  constructor() {
    super('mj-music');
    this.version(1).stores({ playlists: '++id, createdAt', favorites: 'trackId, at', history: 'trackId, at' });
    this.version(2).stores({ playlists: '++id, createdAt', favorites: 'trackId, at', history: 'trackId, at', events: '++id, at, kind' });
  }
}
export const db = new MJDB();
export const addHistory = (track: Track) => { void db.history.put({ trackId: track.id, track, at: Date.now() }); };

export const logEvent = (kind: TasteEvent['kind'], track?: Track, query?: string) => { void db.events.add({kind, track, query, at: Date.now()}).catch(()=>{}); };
