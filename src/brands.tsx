// Brand marks for nominative use in import/destination UI only (naming the
// service a playlist comes from / goes to). Paths from Simple Icons
// (CC0-1.0, https://simpleicons.org) — the icon set is CC0, the trademarks
// themselves belong to their owners; MJ Music is not affiliated with or
// endorsed by any of these services. See docs/CREDITS.md.
// Amazon Music and TuneMyMusic are not in Simple Icons (Amazon marks were
// removed from the set; TuneMyMusic was never included), so they get a
// neutral monogram tile instead of a faked logo.
import { siSpotify, siApplemusic, siYoutubemusic, siDeezer, siTidal } from 'simple-icons';

export type ServiceId =
  | 'spotify' | 'apple' | 'youtube' | 'deezer' | 'tidal' | 'amazon' | 'tunemymusic';

export const SERVICES: { id: ServiceId; name: string }[] = [
  { id: 'spotify', name: 'Spotify' },
  { id: 'apple', name: 'Apple Music' },
  { id: 'youtube', name: 'YouTube Music' },
  { id: 'deezer', name: 'Deezer' },
  { id: 'tidal', name: 'TIDAL' },
  { id: 'amazon', name: 'Amazon Music' },
  { id: 'tunemymusic', name: 'TuneMyMusic' },
];

// Tile colours: brand colour where it fits the app palette. Deezer's brand
// purple is intentionally not used (no purple in MJ UI) — Deezer also ships
// a black identity, so black tile / white glyph. TIDAL is black by brand.
const TILES: Record<ServiceId, { bg: string; fg: string; path?: string; mono?: string }> = {
  spotify: { bg: '#1DB954', fg: '#FFFFFF', path: siSpotify.path },
  apple: { bg: '#FA2D48', fg: '#FFFFFF', path: siApplemusic.path },
  youtube: { bg: '#FF0000', fg: '#FFFFFF', path: siYoutubemusic.path },
  deezer: { bg: '#141414', fg: '#FFFFFF', path: siDeezer.path },
  tidal: { bg: '#000000', fg: '#FFFFFF', path: siTidal.path },
  amazon: { bg: '#232F3E', fg: '#FFFFFF', mono: 'a' },
  tunemymusic: { bg: '#0A84FF', fg: '#FFFFFF', mono: 'T' },
};

export function BrandIcon({ id, size = 28 }: { id: ServiceId; size?: number }) {
  const tile = TILES[id];
  const glyph = Math.round(size * 0.62);
  return (
    <span className="brand-tile" aria-hidden="true"
      style={{ width: size, height: size, background: tile.bg, color: tile.fg,
        borderRadius: Math.round(size * 0.28) }}>
      {tile.path ? (
        <svg width={glyph} height={glyph} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={tile.path} />
        </svg>
      ) : (
        <span className="brand-mono" style={{ fontSize: Math.round(size * 0.52) }}>{tile.mono}</span>
      )}
    </span>
  );
}
