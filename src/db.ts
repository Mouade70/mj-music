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
/** User-imported audio file (mp3/m4a/wav/ogg/flac…): blob + track meta.
    Lives only on this device — never synced (the file itself is the
    user's; only playlist/favorite metadata referencing it can sync). */
export interface LocalFileRow {
  id: string; // track id (local:…)
  track: Track; blob: Blob; size: number; fileName: string; mime: string; at: number;
  /** Transcoded playable copy (FLAC -> WAV) for phones whose media
      element cannot decode the original format. Cached on first play. */
  playBlob?: Blob;
}

class MJDB extends Dexie {
  playlists!: Table<Playlist, number>;
  favorites!: Table<Fav, string>;
  history!: Table<HistoryRow, string>;
  events!: Table<TasteEvent, number>;
  localFiles!: Table<LocalFileRow, string>;
  constructor() {
    super('mj-music');
    this.version(1).stores({ playlists: '++id, createdAt', favorites: 'trackId, at', history: 'trackId, at' });
    this.version(2).stores({ playlists: '++id, createdAt', favorites: 'trackId, at', history: 'trackId, at', events: '++id, at, kind' });
    this.version(3).stores({ playlists: '++id, createdAt', favorites: 'trackId, at', history: 'trackId, at', events: '++id, at, kind', localFiles: 'id, at' });
  }
}
export const db = new MJDB();
export const addHistory = (track: Track) => { void db.history.put({ trackId: track.id, track, at: Date.now() }); };

export const EVENTS_MAX_ROWS = 1000;
export const EVENTS_MAX_AGE_MS = 180 * 24 * 3600_000;
let lastEventPrune = 0;
/** Bounded taste-event log: the table grew forever (every play/search,
 *  full track incl. data-URL covers). Prune by age + row cap, throttled,
 *  and never store embedded covers/stream URLs in an event. */
export async function pruneEvents(now = Date.now()): Promise<number> {
  const cutoff = now - EVENTS_MAX_AGE_MS;
  let removed = await db.events.where('at').below(cutoff).delete();
  const count = await db.events.count();
  if (count > EVENTS_MAX_ROWS) {
    const excess = await db.events.orderBy('at').limit(count - EVENTS_MAX_ROWS).primaryKeys();
    await db.events.bulkDelete(excess);
    removed += excess.length;
  }
  return removed;
}
export const logEvent = (kind: TasteEvent['kind'], track?: Track, query?: string) => {
  const slim = track ? { ...track, cover: track.cover?.startsWith('data:') ? '' : track.cover, streams: undefined, streamUrl: undefined } : undefined;
  void db.events.add({ kind, track: slim, query: query?.slice(0, 200), at: Date.now() })
    .then(() => {
      if (Date.now() - lastEventPrune > 3600_000) {
        lastEventPrune = Date.now();
        return pruneEvents();
      }
    }).catch(() => {});
};
