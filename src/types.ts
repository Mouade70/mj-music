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
  source: 'saavn' | 'audius' | 'local' | 'ytmusic';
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
  verified?: boolean; // official-catalogue match (blue badge)
  /** Proof for `verified`: which official catalogues matched this exact
   *  recording ('itunes'|'deezer'|'musicbrainz'|'listenbrainz'|'chart').
   *  A bare persisted/heuristic `verified`/`official` flag is NOT proof. */
  verifiedBy?: string[];
  artistVerified?: boolean; // artist in verified registry (iTunes/Deezer/MusicBrainz)
  artistSources?: string[]; // registry proof: catalogues that verified the artist
  artistFans?: number;
  official?: boolean;
  loop?: boolean; // local long files (rain/study): repeat-one on play
  fileName?: string; // local import original name
  size?: number; // local file bytes
  streams?: Record<string, string>; // quality -> url (saavn)
  ytVideoId?: string; // YouTube Music video id when matched (playback tries YTM first)
  ytArtistId?: string; // YTM artist browse id
  ytAlbumId?: string; // YTM album browse id
  streamUrl?: string; // audius
}
export interface Album { id: string; name: string; artist: string; artistId?: string; cover: string; year?: string; songCount?: number; language?: string }
export interface Artist { id: string; name: string; cover: string; role?: string }
export interface ArtistPage { artist: Artist & { followers?: number; verified?: boolean; latest?: Album }; topSongs: Track[]; topAlbums: Album[]; singles: Album[]; similar: Artist[] }
export interface AlbumPage { album: Album & { description?: string }; songs: Track[]; /** Official tracklist when no playable originals resolve (display only). */ tracklist?: { title: string; duration: number }[] }
export type Quality = '96kbps' | '160kbps' | '320kbps';
export const fmtTime = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
};
const NAMED_ENTITIES: Record<string, string> = {
  quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: ' ',
};
/** Decode HTML entities incl. numeric/hex (&#x27; -> ') and double-encoded
    text (&amp;#x27;), as imported playlist names often carry them. */
export const decode = (s: string) => {
  let out = s || '';
  for (let pass = 0; pass < 3; pass++) {
    const next = out
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
        const cp = parseInt(h, 16);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);/g, (_, n) => {
        const cp = Number(n);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&([a-zA-Z]+);/g, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m);
    if (next === out) break;
    out = next;
  }
  return out;
};
