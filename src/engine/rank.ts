// Official-first search ranking.
//
// The catalogue (JioSaavn) mixes official releases with cover / karaoke /
// nightcore uploads, and Audius is user-uploaded by definition. rankTracks
// scores every hit against the query and flags the ones that look like the
// official release, so the UI can show "Songs" (official) first and push the
// rest into "More results" via splitOfficial.

import type { Track } from '../types';

export interface RankedTrack extends Track {
  /** Looks like the official catalogue release (not a cover/upload/variant). */
  official: boolean;
  /** Ranking score for this query; higher is better. */
  score: number;
}

/** Variant markers that mean "not the original" unless the query asks for them. */
const VARIANTS: { label: string; re: RegExp }[] = [
  { label: 'cover', re: /\bcover(\s+version)?\b/i },
  { label: 'karaoke', re: /\bkaraoke\b/i },
  { label: 'nightcore', re: /\bnightcore\b/i },
  { label: 'sped up', re: /\bsped[\s-]?up\b/i },
  { label: 'slowed', re: /\bslowed(\s*\+\s*reverb)?\b/i },
  { label: 'lofi', re: /\blo[\s-]?fi\b/i },
  { label: 'tribute', re: /\btribute\b/i },
  { label: 'remix', re: /\bremix(ed)?\b/i },
  { label: 'instrumental', re: /\binstrumental(\s+version)?\b/i },
  { label: '8d', re: /\b8d(\s+audio)?\b/i },
  { label: 'ringtone', re: /\bringtone\b/i },
];

/** Lowercase, strip diacritics/punctuation, collapse whitespace. */
function norm(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Title without "(From …)", "[feat. …]" or " - Single" style suffixes. */
function coreTitle(title: string): string {
  return norm(
    (title || '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\s+-\s+.*$/, ' '),
  );
}

/** First-billed artist only: "A, B & C feat. D" -> "a". */
function primaryArtist(artist: string): string {
  return norm((artist || '').split(/,|&|\bfeat\.?\b|\bft\.?\b|\bwith\b/i)[0]);
}

function tokens(s: string): string[] {
  return s ? s.split(' ').filter(Boolean) : [];
}

/** Fraction of `query` tokens present in `haystack` (0..1). */
function coverage(query: string[], haystack: Set<string>): number {
  if (!query.length) return 0;
  let hit = 0;
  for (const w of query) if (haystack.has(w)) hit++;
  return hit / query.length;
}

/** Variant labels present in the title that the user did not ask for. */
function unrequestedVariants(title: string, query: string): string[] {
  return VARIANTS.filter((v) => v.re.test(title) && !v.re.test(query)).map((v) => v.label);
}

function scoreTrack(t: Track, query: string): { score: number; official: boolean } {
  const q = norm(query);
  const qTokens = tokens(q);
  const title = coreTitle(t.title);
  const fullTitle = norm(t.title);
  const artist = primaryArtist(t.artist);
  const allArtists = norm(t.artist);
  const titleTokens = new Set(tokens(fullTitle));
  const artistTokens = new Set(tokens(allArtists));

  let score = 0;

  // --- Relevance to the query (exact/near title + artist wins) ---
  let relevance = 0;
  if (q) {
    if (title === q) relevance += 50;
    else if (title.startsWith(q) || q.startsWith(title)) relevance += 34;
    else if (title.includes(q)) relevance += 28;
    if (artist === q) relevance += 42;
    else if (artist && (artist.startsWith(q) || q.startsWith(artist))) relevance += 26;
    else if (artist && artist.includes(q)) relevance += 20;
    // "title artist" / "artist title" typed in full.
    if (`${title} ${artist}` === q || `${artist} ${title}` === q) relevance += 30;
    relevance += coverage(qTokens, titleTokens) * 22;
    relevance += coverage(qTokens, artistTokens) * 18;
  }
  score += relevance;

  // --- Official-release signals ---
  // Audius rows carry genre in `album`, so album only counts for Saavn.
  const hasAlbum = t.source === 'saavn' && !!t.album?.trim();
  const plays = t.playCount ?? 0;
  if (t.source === 'saavn') score += 6;
  else score -= 10; // Audius = user upload until proven otherwise
  if (hasAlbum) score += 8;
  else if (t.source === 'saavn') score -= 5;
  if (plays > 0) score += Math.min(20, Math.max(0, (Math.log10(plays) - 3) * 4));
  else if (t.source === 'saavn') score -= 2; // unknown popularity
  if (t.duration > 0 && t.duration < 45) score -= 15; // ringtone / snippet length

  // --- Variant penalty (skipped for variants the query explicitly asks for) ---
  const variants = unrequestedVariants(t.title, query);
  score -= Math.min(70, variants.length * 35);

  // --- Official flag: catalogue release, not a variant, not an upload ---
  let officialPoints = 0;
  if (t.source === 'saavn') officialPoints += 2;
  else officialPoints -= 4;
  if (hasAlbum) officialPoints += 2;
  else if (t.source === 'saavn') officialPoints -= 3; // no album = upload-like
  if (plays >= 100_000) officialPoints += 2;
  else if (plays >= 10_000) officialPoints += 1;
  else if (t.source === 'saavn' && plays > 0 && plays < 2_000) officialPoints -= 3; // barely played
  if (relevance >= 40) officialPoints += 2; // exact/near title or artist
  else if (relevance >= 15) officialPoints += 1;
  if (variants.length) officialPoints -= 6;

  return { score, official: officialPoints >= 4 };
}

/**
 * Rank search hits official-first for `query`.
 * Input is not mutated; ties break by play count, then original order.
 */
export function rankTracks(tracks: Track[], query: string): RankedTrack[] {
  return tracks
    .map((t, i) => ({ ...t, ...scoreTrack(t, query), _i: i }))
    .sort((a, b) => b.score - a.score || (b.playCount ?? 0) - (a.playCount ?? 0) || a._i - b._i)
    .map(({ _i, ...t }) => t);
}

/** Split ranked hits into the official shelf and everything else, order kept. */
export function splitOfficial(ranked: RankedTrack[]): { official: RankedTrack[]; more: RankedTrack[] } {
  const official: RankedTrack[] = [];
  const more: RankedTrack[] = [];
  for (const t of ranked) (t.official ? official : more).push(t);
  return { official, more };
}
