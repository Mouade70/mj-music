// Hybrid taste engine (pure, testable).
//
// Research basis (2026-12-28):
// - Collaborative filtering via ready graphs: Deezer public API
//   /artist/{id}/related (no key, JSONP for CORS) and Last.fm
//   artist.getSimilar / track.getSimilar (free API key, optional).
// - Content side: a taste vector over inferred genre/mood tags, language,
//   artist affinity and duration/energy proxy, scored by cosine-like
//   weighted overlap, then Maximal Marginal Relevance (MMR) reranking for
//   diversity + a small exploration slot so shelves never fossilise.
// - Session context: time-of-day tag boosts (morning energy, night calm).
// Everything here is deterministic given inputs; network lives in recommend.ts.

import type { Track } from '../types';

export const TAG_LEXICON: Record<string, string[]> = {
  rai: ['rai', 'raï', 'cheb', 'chaba', 'الشاب', 'راي'],
  arabic: ['arabic', 'amr diab', 'tamer', 'nancy', 'elissa', 'عمرو', 'عربي', 'مهرجان'],
  pop: ['pop', 'hits', 'top 40'],
  rock: ['rock', 'metal', 'punk', 'grunge'],
  hiphop: ['hip-hop', 'hip hop', 'rap', 'trap', 'drill'],
  rnb: ['r&b', 'rnb', 'soul'],
  electronic: ['electronic', 'edm', 'house', 'techno', 'dance', 'remix', 'dj '],
  jazz: ['jazz', 'blues', 'swing'],
  classical: ['classical', 'piano', 'orchestra', 'symphony', 'violin'],
  latin: ['latin', 'reggaeton', 'salsa', 'bachata'],
  kpop: ['k-pop', 'kpop', 'bts', 'blackpink'],
  indie: ['indie', 'alternative', 'acoustic', 'folk'],
  bollywood: ['bollywood', 'hindi', 'punjabi'],
  french: ['french', 'chanson', 'français'],
  chill: ['chill', 'lofi', 'lo-fi', 'calm', 'sleep', 'ambient'],
  workout: ['workout', 'gym', 'energy', 'power'],
  romance: ['love', 'romance', 'romantic', 'heart'],
  party: ['party', 'club', 'celebration'],
};

/** Infer genre/mood tags from the metadata we actually have. */
export function inferTags(track: Pick<Track, 'title' | 'artist' | 'album' | 'language'>): string[] {
  const hay = `${track.title} ${track.artist} ${track.album || ''}`.toLowerCase();
  const tags: string[] = [];
  for (const [tag, words] of Object.entries(TAG_LEXICON)) {
    if (words.some((w) => hay.includes(w))) tags.push(tag);
  }
  const lang = (track.language || '').toLowerCase();
  if (lang === 'arabic' && !tags.includes('arabic')) tags.push('arabic');
  if (lang === 'hindi' || lang === 'punjabi') { if (!tags.includes('bollywood')) tags.push('bollywood'); }
  if (lang === 'french' && !tags.includes('french')) tags.push('french');
  if (lang === 'korean' && !tags.includes('kpop')) tags.push('kpop');
  if (lang === 'spanish' && !tags.includes('latin')) tags.push('latin');
  return tags;
}

/** Duration bucket as a weak energy/tempo proxy (short = punchier). */
export function energyProxy(track: Pick<Track, 'duration'>): number {
  const d = track.duration || 210;
  if (d <= 150) return 0.9;
  if (d <= 200) return 0.7;
  if (d <= 260) return 0.5;
  if (d <= 340) return 0.35;
  return 0.2;
}

export interface TasteVector {
  tags: Record<string, number>;
  artists: Record<string, number>;
  languages: Record<string, number>;
  energy: number; // weighted mean 0..1
  strength: number;
}

const norm = (rec: Record<string, number>) => {
  const max = Math.max(0, ...Object.values(rec));
  if (!max) return {};
  return Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, v / max]));
};

export function buildTasteVector(
  weighted: { track: Track; weight: number }[],
): TasteVector {
  const tags: Record<string, number> = {};
  const artists: Record<string, number> = {};
  const languages: Record<string, number> = {};
  let energySum = 0, energyWeight = 0, strength = 0;
  for (const { track, weight } of weighted) {
    if (!weight) continue;
    for (const tag of inferTags(track)) tags[tag] = (tags[tag] || 0) + weight;
    const primary = (track.artist || '').split(/,|&|feat\.?/i)[0].trim().toLowerCase();
    if (primary) artists[primary] = (artists[primary] || 0) + weight;
    if (track.language) {
      const l = track.language.toLowerCase();
      languages[l] = (languages[l] || 0) + weight;
    }
    if (weight > 0) {
      energySum += energyProxy(track) * weight;
      energyWeight += weight;
      strength += weight;
    }
  }
  return {
    tags: norm(tags), artists: norm(artists), languages: norm(languages),
    energy: energyWeight ? energySum / energyWeight : 0.5, strength,
  };
}

/** Time-of-day context boosts (session context). */
export function sessionTagBoost(hour: number): Record<string, number> {
  if (hour >= 5 && hour < 11) return { pop: 0.12, workout: 0.1, electronic: 0.06 };
  if (hour >= 11 && hour < 17) return { pop: 0.06, hiphop: 0.05 };
  if (hour >= 17 && hour < 22) return { romance: 0.08, rnb: 0.06, indie: 0.05 };
  return { chill: 0.16, jazz: 0.08, classical: 0.06, indie: 0.05 };
}

export interface ScoredTrack { track: Track; score: number; reasons: string[] }

/**
 * Score one candidate against the taste vector.
 * reasons are stable keys the UI localises: artist/tag/language/energy/
 * popular/new/session.
 */
export function scoreCandidate(
  track: Track, vector: TasteVector,
  opts: { known?: Set<string>; hour?: number; noveltyBonus?: number } = {},
): ScoredTrack {
  const reasons: string[] = [];
  let score = 0;
  const primary = (track.artist || '').split(/,|&|feat\.?/i)[0].trim().toLowerCase();
  const artistW = vector.artists[primary] || 0;
  if (artistW > 0) { score += 0.42 * artistW; reasons.push('artist'); }
  const tags = inferTags(track);
  const tagScore = tags.length
    ? tags.reduce((s, t) => s + (vector.tags[t] || 0), 0) / Math.sqrt(tags.length)
    : 0;
  if (tagScore > 0.05) { score += 0.3 * Math.min(1, tagScore); reasons.push('tag'); }
  const langW = track.language ? (vector.languages[track.language.toLowerCase()] || 0) : 0;
  if (langW > 0) { score += 0.12 * langW; reasons.push('language'); }
  const energyFit = 1 - Math.abs(energyProxy(track) - vector.energy);
  score += 0.08 * energyFit;
  if (energyFit > 0.85) reasons.push('energy');
  const plays = track.playCount || 0;
  if (plays > 0) {
    score += 0.08 * Math.min(1, Math.log10(plays + 1) / 8);
    if (plays >= 1_000_000) reasons.push('popular');
  }
  const boost = sessionTagBoost(opts.hour ?? new Date().getHours());
  const session = tags.reduce((s, t) => s + (boost[t] || 0), 0);
  if (session > 0) { score += session; reasons.push('session'); }
  if (opts.known && !opts.known.has(track.id)) {
    score += opts.noveltyBonus ?? 0.04;
    reasons.push('new');
  }
  return { track, score, reasons };
}

function similarity(a: Track, b: Track): number {
  const aa = (a.artist || '').toLowerCase(), ba = (b.artist || '').toLowerCase();
  let s = aa && aa === ba ? 0.7 : 0;
  const ta = new Set(inferTags(a)), tb = inferTags(b);
  const shared = tb.filter((t) => ta.has(t)).length;
  if (shared) s += Math.min(0.3, shared * 0.12);
  return Math.min(1, s);
}

/**
 * MMR rerank: relevance vs diversity. lambda 0.75 keeps quality first while
 * stopping one artist/tag from filling the shelf. An exploration slot every
 * ~6 picks takes the best remaining low-similarity candidate instead.
 */
export function mmrRerank(scored: ScoredTrack[], limit: number, lambda = 0.75): ScoredTrack[] {
  const pool = [...scored].sort((a, b) => b.score - a.score);
  const picked: ScoredTrack[] = [];
  while (pool.length && picked.length < limit) {
    let bestIdx = 0, bestVal = -Infinity;
    const explore = picked.length > 0 && (picked.length + 1) % 6 === 0;
    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      const maxSim = picked.length
        ? Math.max(...picked.map((p) => similarity(cand.track, p.track)))
        : 0;
      const val = explore
        ? cand.score * 0.6 + (1 - maxSim) * 0.4
        : lambda * cand.score - (1 - lambda) * maxSim;
      if (val > bestVal) { bestVal = val; bestIdx = i; }
    }
    picked.push(pool.splice(bestIdx, 1)[0]);
  }
  return picked;
}

/** Score + MMR a candidate pool in one call. */
export function rankByTaste(
  candidates: Track[], vector: TasteVector, limit: number,
  opts: { known?: Set<string>; hour?: number; noveltyBonus?: number; lambda?: number } = {},
): ScoredTrack[] {
  const seen = new Set<string>();
  const uniq = candidates.filter((t) => t && !seen.has(t.id) && seen.add(t.id));
  return mmrRerank(uniq.map((t) => scoreCandidate(t, vector, opts)), limit, opts.lambda);
}
