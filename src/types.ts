/**
 * Explicit-content tri-state (MM005). `unknown` means the source did not
 * say — it must never be presented or filtered as confirmed clean.
 * Legacy persisted tracks may still carry a boolean; run values through
 * normalizeExplicitState before interpreting them.
 */
export type ExplicitState = 'explicit' | 'clean' | 'unknown';

export function normalizeExplicitState(value: unknown): ExplicitState {
  if (value === 'explicit' || value === true) return 'explicit';
  if (value === 'clean' || value === 'cleaned' || value === 'notExplicit' || value === false)
    return 'clean';
  return 'unknown';
}

export interface Track {
  id: string; // source-prefixed: saavn:BeXBcbVK | audius:abc
  source: 'saavn' | 'audius';
  sourceId: string;
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  cover: string;
  duration: number; // seconds
  year?: string;
  language?: string;
  explicit?: ExplicitState;
  playCount?: number;
  isrc?: string; // recording identity, carried from Spotify/Deezer imports
  streams?: Record<string, string>; // quality -> url (saavn)
  streamUrl?: string; // audius
}
export interface Album { id: string; name: string; artist: string; artistId?: string; cover: string; year?: string; songCount?: number; language?: string }
export interface Artist { id: string; name: string; cover: string; role?: string }
export interface ArtistPage { artist: Artist & { followers?: number }; topSongs: Track[]; topAlbums: Album[]; singles: Album[]; similar: Artist[] }
export interface AlbumPage { album: Album & { description?: string }; songs: Track[] }
export type Quality = '96kbps' | '160kbps' | '320kbps';
export const fmtTime = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};
export const decode = (s: string) => (s || '')
  .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
