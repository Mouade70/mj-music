// Official-first search ranking.
//
// The catalogue (JioSaavn) mixes official releases with cover / karaoke /
// nightcore uploads, and Audius is user-uploaded by definition. rankTracks
// scores every hit against the query and flags the ones that look like the
// official release, so the UI can show "Songs" (official) first and push the
// rest into "More results" via splitOfficial.
//
// Rebuilt matching (2026-12-27):
//  - Fuzzy token similarity: a typo'd query ("beliver") now scores against
//    "Believer" instead of matching nothing (exact-token coverage was 0).
//  - Arabic-safe normalisation via text.ts (old norm erased Arabic script).
//  - Query variants: Arabic queries also match their Latin transliteration
//    ("عمرو دياب" ranks "Amr Diab" rows), and vice versa.
//  - Artist verification: tracks search.ts matched to an iTunes/Deezer
//    reference (verified flag) get a decisive boost + official=true, and a
//    track whose artist does not match a verified artist for this query is
//    demoted — same-title covers by other people sink.

import type { Track } from '../types';
import type { TrackMeta } from './filters';
import { nonOriginalReason } from './originals';
import {
  coreTitle,
  fuzzyCoverage,
  norm,
  primaryArtist,
  queryVariants,
  stringSimilarity,
  tokens,
} from './text';

export interface RankedTrack extends Track, TrackMeta {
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
  { label: 'mix', re: /\b(megamix|mixtape|dj mix|mixات|ميكس)\b/i },
];

function unrequestedVariants(title: string, query: string): string[] {
  return VARIANTS.filter((v) => v.re.test(title) && !v.re.test(query)).map((v) => v.label);
}

export function relevanceFor(t: Track, query: string): number {
  const q = norm(query);
  if (!q) return 0;
  const qTokens = tokens(q);
  const title = coreTitle(t.title);
  const artist = primaryArtist(t.artist);
  const titleTokens = tokens(t.title);
  const artistTokens = tokens(t.artist);

  let relevance = 0;
  const titleSim = stringSimilarity(title, q);
  const artistSim = stringSimilarity(artist, q);
  if (title === q) relevance += 50;
  else relevance += titleSim * 38;
  if (artist === q) relevance += 46;
  else relevance += artistSim * 34;
  // "title artist" / "artist title" typed in full.
  if (`${title} ${artist}` === q || `${artist} ${title}` === q) relevance += 34;
  else {
    relevance += stringSimilarity(`${title} ${artist}`, q) * 18;
  }
  // Fuzzy token coverage catches typos and partial queries.
  relevance += fuzzyCoverage(qTokens, titleTokens) * 22;
  relevance += fuzzyCoverage(qTokens, artistTokens) * 18;
  return relevance;
}

/** Query-token coverage of title+artist across all variants, 0..1.
 * Irrelevant catalogue junk ("Drub" for طراب كينق/trap king) scores ~0. */
export function queryCoverage(t: Track, queries: string[]): number {
  const hay = [...tokens(t.title), ...tokens(t.artist), ...tokens(t.album || '')];
  return Math.max(...queries.map((q) => fuzzyCoverage(tokens(q), hay)), 0);
}

function scoreTrack(
  t: Track & TrackMeta,
  queries: string[],
  verifiedArtists: Set<string>,
  boostArtists: Set<string> = new Set(),
): { score: number; official: boolean } {
  // Spotify REA: personal listening history is a ranking input — artists
  // the user actually plays get a bounded boost, never enough to bury an
  // exact official match by someone else.
  const relevance = Math.max(...queries.map((q) => relevanceFor(t, q)), 0);
  let score = relevance;

  // --- Official-release signals ---
  // Audius rows carry genre in `album`, so album only counts for Saavn.
  const hasAlbum = (t.source === 'saavn' || t.source === 'ytmusic') && !!t.album?.trim();
  const plays = t.playCount ?? 0;
  if (t.source === 'saavn' || t.source === 'ytmusic') score += 6;
  else score -= 10; // Audius = user upload until proven otherwise
  if (hasAlbum) score += 8;
  else if (t.source === 'saavn' || t.source === 'ytmusic') score -= 5;
  if (plays > 0) score += Math.min(24, Math.max(0, (Math.log10(plays) - 3) * 4));
  else if (t.source === 'saavn' || t.source === 'ytmusic') score -= 2; // unknown popularity
  // An exact-title song nobody plays (48 plays) must not outrank the
  // 95M-play recording the user typo'd toward.
  if (plays > 0 && plays < 100) score -= 14;
  else if (plays > 0 && plays < 1_000) score -= 8;
  if (t.refRank) score += Math.min(10, t.refRank / 100_000);
  if (t.duration > 0 && t.duration < 45) score -= 15; // ringtone / snippet length

  // --- Artist verification (iTunes/Deezer reference match from search.ts) ---
  const artist = primaryArtist(t.artist);
  const artistVerified = verifiedArtists.has(artist);
  if (t.verified) score += 45; // this exact recording exists in an official catalogue
  else if (artistVerified) score += 12; // right artist, unverified recording
  else if (verifiedArtists.size && relevance >= 30) score -= 10; // same title, wrong artist

  // --- Variant penalty (skipped for variants the query explicitly asks for) ---
  if (boostArtists.has(artist)) score += 10;
  const variants = unrequestedVariants(t.title, queries[0] || '');
  score -= Math.min(70, variants.length * 35);
  // AI-generated / cover / tribute uploads sink below every original.
  const nonOriginal = nonOriginalReason(t, queries[0] || '');
  if (nonOriginal) score -= 120;

  // --- Official flag ---
  let officialPoints = 0;
  if (t.verified) officialPoints += 6;
  if (artistVerified) officialPoints += 2;
  if (t.source === 'saavn' || t.source === 'ytmusic') officialPoints += 2;
  else officialPoints -= 4;
  if (hasAlbum) officialPoints += 2;
  else if (t.source === 'saavn' || t.source === 'ytmusic') officialPoints -= 3; // no album = upload-like
  if (plays >= 100_000) officialPoints += 2;
  else if (plays >= 10_000) officialPoints += 1;
  else if ((t.source === 'saavn' || t.source === 'ytmusic') && plays > 0 && plays < 2_000) officialPoints -= 3;
  if (relevance >= 40) officialPoints += 2;
  else if (relevance >= 15) officialPoints += 1;
  if (variants.length) officialPoints -= 6;

  return { score, official: officialPoints >= 4 && !variants.length && !nonOriginal };
}

/**
 * Rank search hits official-first for `query`.
 * `verifiedArtists` (normalised primary-artist names from reference
 * catalogues) is optional; search.ts passes it, older callers don't.
 * Input is not mutated; ties break by play count, then original order.
 */
export function rankTracks(
  tracks: (Track & TrackMeta)[],
  query: string,
  verifiedArtists: Iterable<string> = [],
  extraQueries: string[] = [],
  boostArtists: Iterable<string> = [],
): RankedTrack[] {
  const queries = [...queryVariants(query), ...extraQueries.filter(Boolean)];
  const artists = new Set([...verifiedArtists].map((a) => primaryArtist(a)));
  const boost = new Set([...boostArtists].map((a) => primaryArtist(a)));
  return tracks
    .map((t, i) => ({ ...t, ...scoreTrack(t, queries, artists, boost), _i: i }))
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
