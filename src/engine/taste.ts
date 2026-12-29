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
// - Implicit-feedback CF (below): item-item cosine + matrix factorization
//   trained by SGD on-device. There is exactly one real user, so the
//   "users" of the matrix are contexts: the global user profile, listening
//   sessions (co-listening), and related-graph neighbourhoods (a seed track
//   plus the candidates its graph returned). Entities are tracks plus their
//   artist/tag/language nodes, which is what lets an unseen candidate be
//   scored at all: it folds in through the entities it shares with seeds.
//   Preference/confidence follow Hu-Koren-Volinsky implicit ALS, optimised
//   by SGD with sampled negatives instead of ALS solves (cheaper on a
//   phone, same objective). Skips are explicit negative observations.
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

/* ---------------- implicit-feedback CF: item-item cosine + MF ---------------- */

export interface ImplicitInteraction {
  /** Pseudo-user: 'user', 'session:<n>' or 'graph:<label>'. */
  context: string;
  track: Track;
  /** >0 implicit preference (play/like/favorite/graph neighbour), <0 skip. */
  weight: number;
}

export interface GraphList {
  /** Seed track this neighbourhood was fetched for, if any. */
  anchor?: Track;
  label?: string;
  tracks: Track[];
  /** Co-occurrence strength of members; anchors always weigh more. */
  weight?: number;
}

export interface WeightedSignal { track: Track; weight: number; at?: number }

/**
 * Build the interaction matrix rows: one global user context, one context
 * per listening session (signals clustered by a 4h gap — co-listening is
 * the classic item-item signal), and one context per related-graph list
 * (anchor seed + its neighbours, so candidates co-occur with the seed
 * even when their metadata shares nothing with it).
 */
export function implicitInteractions(
  signals: WeightedSignal[], graph: GraphList[] = [],
): ImplicitInteraction[] {
  const out: ImplicitInteraction[] = signals
    .filter((s) => s.track && s.weight)
    .map((s) => ({ context: 'user', track: s.track, weight: s.weight }));
  const timed = signals.filter((s) => s.track && s.weight && s.at).sort((a, b) => a.at! - b.at!);
  const sessions: WeightedSignal[][] = [];
  for (const s of timed) {
    const current = sessions[sessions.length - 1];
    if (!current || s.at! - current[current.length - 1].at! > 4 * 3600_000) sessions.push([s]);
    else current.push(s);
  }
  // A one-track session carries no co-listening signal beyond the user
  // context, so it only bloats the matrix; keep multi-track sessions.
  sessions.forEach((session, i) => {
    if (new Set(session.map((s) => s.track.id)).size < 2) return;
    for (const s of session) out.push({ context: `session:${i}`, track: s.track, weight: s.weight });
  });
  graph.forEach((list, i) => {
    const context = `graph:${i}:${list.label || ''}`;
    if (list.anchor) out.push({ context, track: list.anchor, weight: 4 });
    const seen = new Set<string>(list.anchor ? [list.anchor.id] : []);
    for (const track of list.tracks) {
      if (!track || seen.has(track.id)) continue;
      seen.add(track.id);
      out.push({ context, track, weight: list.weight ?? 1 });
    }
  });
  return out;
}

/** Entities a track folds in through, with coefficients. */
function trackEntities(track: Track): [string, number][] {
  const out: [string, number][] = [[`track:${track.id}`, 1]];
  const artists = (track.artist || '').split(/,|&|\bfeat\.?\b|\bft\.?\b/i)
    .map((a) => a.trim().toLowerCase()).filter(Boolean);
  artists.forEach((a, i) => out.push([`artist:${a}`, i === 0 ? 0.8 : 0.35]));
  for (const tag of inferTags(track)) out.push([`tag:${tag}`, 0.5]);
  if (track.language) out.push([`lang:${track.language.toLowerCase()}`, 0.35]);
  return out;
}

export interface ImplicitModelOptions {
  factors?: number;
  epochs?: number;
  learningRate?: number;
  regularization?: number;
  /** Confidence scale: c = 1 + alpha * min(|r|, 6). */
  alpha?: number;
  negativesPerPositive?: number;
  seed?: number;
  userContext?: string;
}

export interface CfScore { itemItem: number; mf: number; combined: number }

export interface ImplicitModel {
  /** 0..1 support from distinct positively-signalled seed tracks. */
  confidence: number;
  positives: number;
  contexts: number;
  entities: number;
  /** Item-item cosine of the candidate against the user's seed tracks, -1..1. */
  itemItem(track: Track): number;
  /** Squashed MF dot product user·candidate, -1..1. */
  matrixFactor(track: Track): number;
  score(track: Track): CfScore;
  /** Cosine similarity between two tracks in context space, -1..1. */
  similarity(a: Track, b: Track): number;
}

function mulberry32(seed: number): () => number {
  let h = seed >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Train the implicit model. Deterministic: seeded init, seeded shuffling
 * and negative sampling, so the same library always ranks the same way.
 * Cost is bounded (epochs shrink as observations grow) for phone use.
 */
export function buildImplicitModel(
  interactions: ImplicitInteraction[], opts: ImplicitModelOptions = {},
): ImplicitModel {
  const userContext = opts.userContext ?? 'user';
  // Aggregate context x entity, capping repeats so one replayed track or a
  // huge chart list cannot dominate the matrix.
  const matrix = new Map<string, Map<string, number>>();
  const seedWeights = new Map<string, { track: Track; weight: number }>();
  for (const { context, track, weight } of interactions) {
    if (!track || !weight) continue;
    let row = matrix.get(context);
    if (!row) matrix.set(context, (row = new Map()));
    for (const [entity, coeff] of trackEntities(track)) {
      const v = (row.get(entity) || 0) + weight * coeff;
      row.set(entity, Math.max(-8, Math.min(8, v)));
    }
    if (context === userContext) {
      const prev = seedWeights.get(track.id);
      seedWeights.set(track.id, { track, weight: (prev?.weight || 0) + weight });
    }
  }
  const contexts = [...matrix.keys()];
  const entities = [...new Set(contexts.flatMap((c) => [...matrix.get(c)!.keys()]))];
  const positives = [...seedWeights.values()].filter((s) => s.weight > 0).length;
  const confidence = positives / (positives + 12);

  /* Item-item: entity vectors over contexts, IDF-weighted (ubiquitous
     entities like lang:english say little) and context-normalised (the
     global user context holds everything, a session holds a mood). */
  const df = new Map<string, number>();
  for (const row of matrix.values())
    for (const [entity, r] of row) if (r > 0) df.set(entity, (df.get(entity) || 0) + 1);
  const idf = (entity: string) => Math.log(1 + contexts.length / (1 + (df.get(entity) || 0)));
  const entityVec = new Map<string, Map<string, number>>();
  for (const [context, row] of matrix) {
    const mass = Math.sqrt([...row.values()].reduce((s, r) => s + Math.abs(r), 0)) || 1;
    for (const [entity, r] of row) {
      let vec = entityVec.get(entity);
      if (!vec) entityVec.set(entity, (vec = new Map()));
      vec.set(context, (r * idf(entity)) / mass);
    }
  }
  const trackVecCache = new Map<string, { vec: Map<string, number>; coverage: number; norm: number }>();
  const trackVec = (track: Track) => {
    let hit = trackVecCache.get(track.id);
    if (hit) return hit;
    const vec = new Map<string, number>();
    let known = 0, total = 0;
    for (const [entity, coeff] of trackEntities(track)) {
      total += coeff;
      const ev = entityVec.get(entity);
      if (!ev) continue;
      known += coeff;
      for (const [context, v] of ev) vec.set(context, (vec.get(context) || 0) + coeff * v);
    }
    // Coverage: a candidate known only through lang:english must not align
    // perfectly with a context just because cosine normalises magnitude away.
    hit = {
      vec, coverage: total ? known / total : 0,
      norm: Math.sqrt([...vec.values()].reduce((sum, v) => sum + v * v, 0)) || 1,
    };
    trackVecCache.set(track.id, hit);
    return hit;
  };
  const trackCosine = (a: Track, b: Track): number => {
    const va = trackVec(a), vb = trackVec(b);
    if (!va.vec.size || !vb.vec.size) return 0;
    const [small, big] = va.vec.size <= vb.vec.size ? [va.vec, vb.vec] : [vb.vec, va.vec];
    let dot = 0, shared = 0;
    for (const [k, v] of small) {
      const w = big.get(k);
      if (w !== undefined) { dot += v * w; shared++; }
    }
    if (!dot) return 0;
    // Shrinkage: one shared context is weaker evidence than several, and
    // coverage shrinkage stops a lang-only match aligning perfectly.
    return (dot / (va.norm * vb.norm)) * (shared / (shared + 1))
      * Math.sqrt(va.coverage * vb.coverage);
  };
  const seeds = [...seedWeights.values()]
    .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, 40);
  const seedMass = seeds.reduce((s, x) => s + Math.abs(x.weight), 0);

  /* Matrix factorization by SGD on the implicit objective
     sum c*(p - x·y)^2 + lambda*(|x|^2 + |y|^2), p in {0,1}. */
  const k = opts.factors ?? 16;
  const alpha = opts.alpha ?? 0.8;
  const lambda = opts.regularization ?? 0.02;
  const lr0 = opts.learningRate ?? 0.05;
  const negatives = opts.negativesPerPositive ?? 2;
  const rand = mulberry32(opts.seed ?? 0x6d6a);
  const init = () => Array.from({ length: k }, () => (rand() - 0.5) * 0.1);
  const contextFactors = new Map(contexts.map((c) => [c, init()]));
  const entityFactors = new Map(entities.map((e) => [e, init()]));
  interface Obs { context: string; entity: string; p: number; c: number }
  const observations: Obs[] = [];
  for (const [context, row] of matrix)
    for (const [entity, r] of row)
      if (r) observations.push({ context, entity, p: r > 0 ? 1 : 0, c: 1 + alpha * Math.min(Math.abs(r), 6) });
  const epochs = opts.epochs ?? Math.max(8, Math.min(30, Math.round(30_000 / Math.max(1, observations.length))));
  const update = (x: number[], y: number[], p: number, c: number, lr: number) => {
    let dot = 0;
    for (let i = 0; i < k; i++) dot += x[i] * y[i];
    const err = p - dot;
    for (let i = 0; i < k; i++) {
      const xi = x[i], yi = y[i];
      x[i] += lr * (c * err * yi - lambda * xi);
      y[i] += lr * (c * err * xi - lambda * yi);
    }
  };
  for (let epoch = 0; epoch < epochs; epoch++) {
    const lr = lr0 / (1 + epoch * 0.15);
    const order = [...observations];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const obs of order) {
      const x = contextFactors.get(obs.context)!;
      update(x, entityFactors.get(obs.entity)!, obs.p, obs.c, lr);
      if (obs.p === 1 && entities.length > 1) {
        const row = matrix.get(obs.context)!;
        for (let n = 0; n < negatives; n++) {
          const entity = entities[Math.floor(rand() * entities.length)];
          if ((row.get(entity) || 0) > 0) continue; // never sample a positive as negative
          update(x, entityFactors.get(entity)!, 0, 1, lr);
        }
      }
    }
  }
  const userFactor = contextFactors.get(userContext);
  const candidateFactor = (track: Track): number[] | null => {
    const acc = new Array<number>(k).fill(0);
    let coeffMass = 0, found = false;
    for (const [entity, coeff] of trackEntities(track)) {
      coeffMass += coeff * coeff; // unknown entities fold in as zero vectors
      const y = entityFactors.get(entity);
      if (!y) continue;
      found = true;
      for (let i = 0; i < k; i++) acc[i] += coeff * y[i];
    }
    if (!found) return null;
    const scale = 1 / Math.sqrt(coeffMass || 1);
    return acc.map((v) => v * scale);
  };

  const model: ImplicitModel = {
    confidence, positives, contexts: contexts.length, entities: entities.length,
    itemItem(track) {
      if (!seedMass) return 0;
      let sum = 0, best = -Infinity;
      for (const seed of seeds) {
        if (seed.track.id === track.id) continue;
        const sim = trackCosine(track, seed.track);
        sum += seed.weight * sim;
        // Nearest-seed term: a candidate close to one loved cluster should
        // not be averaged away by the user's other clusters.
        best = Math.max(best, Math.sign(seed.weight) * sim * (Math.abs(seed.weight) / (Math.abs(seed.weight) + 3)));
      }
      const blended = 0.65 * (sum / seedMass) + 0.35 * (best === -Infinity ? 0 : best);
      return Math.max(-1, Math.min(1, blended));
    },
    matrixFactor(track) {
      if (!userFactor) return 0;
      const y = candidateFactor(track);
      if (!y) return 0;
      let dot = 0;
      for (let i = 0; i < k; i++) dot += userFactor[i] * y[i];
      return Math.tanh(dot);
    },
    score(track) {
      const itemItem = model.itemItem(track);
      const mf = model.matrixFactor(track);
      // Item-item is the more reliable signal at this scale; MF generalises.
      return { itemItem, mf, combined: 0.55 * itemItem + 0.45 * mf };
    },
    similarity(a, b) {
      return a.id === b.id ? 1 : trackCosine(a, b);
    },
  };
  return model;
}

export interface ScoredTrack { track: Track; score: number; reasons: string[] }

export interface RankOptions {
  known?: Set<string>;
  hour?: number;
  noveltyBonus?: number;
  lambda?: number;
  /** Implicit CF model; blended with the content score when present. */
  model?: ImplicitModel;
}

/**
 * Score one candidate: content taste vector + implicit CF (item-item
 * cosine and MF), the CF share growing with model support so a thin
 * history cannot drown the content signal, and a rich one leads.
 * reasons are stable keys the UI localises: artist/tag/language/energy/
 * popular/new/session/similar.
 */
export function scoreCandidate(
  track: Track, vector: TasteVector, opts: RankOptions = {},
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
    // Popularity is a cold-start prior; it fades as personal support grows.
    const popWeight = opts.model ? 0.08 * (1 - 0.6 * opts.model.confidence) : 0.08;
    score += popWeight * Math.min(1, Math.log10(plays + 1) / 8);
    if (plays >= 1_000_000) reasons.push('popular');
  }
  const boost = sessionTagBoost(opts.hour ?? new Date().getHours());
  const session = tags.reduce((s, t) => s + (boost[t] || 0), 0);
  if (session > 0) { score += session; reasons.push('session'); }
  if (opts.known && !opts.known.has(track.id)) {
    score += opts.noveltyBonus ?? 0.04;
    reasons.push('new');
  }
  // Spotify-style priors: verified original recordings and fresh
  // releases surface first; AI/cover rows never reach here (filtered).
  if (track.verified || track.official) { score += 0.06; reasons.push('verified'); }
  const yr = Number.parseInt(track.year || '', 10);
  if (yr >= new Date().getFullYear() - 1) { score += 0.03; reasons.push('fresh'); }
  if (opts.model && opts.model.positives > 0) {
    const cf = opts.model.score(track);
    score += (0.45 + 0.4 * opts.model.confidence) * cf.combined;
    if (cf.combined > 0.08) reasons.push('similar');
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
 * With a CF model, redundancy is the max of metadata similarity and
 * item-item cosine, so graph neighbours of an already-picked track are
 * treated as the duplicates they effectively are.
 */
export function mmrRerank(
  scored: ScoredTrack[], limit: number, lambda = 0.75, model?: ImplicitModel,
): ScoredTrack[] {
  // MMR only ever needs the head of the ranking; capping the pool bounds
  // the pairwise redundancy cost on large candidate sets.
  const pool = [...scored].sort((a, b) => b.score - a.score)
    .slice(0, Math.max(limit * 4, 40));
  const picked: ScoredTrack[] = [];
  // CF similarity is scaled down: relevance already rewards it, so full
  // weight here would double-count and bury relevant neighbours.
  const redundancyCache = new Map<string, number>();
  const redundancy = (a: Track, b: Track) => {
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    let value = redundancyCache.get(key);
    if (value === undefined) {
      value = Math.max(similarity(a, b), model ? 0.7 * Math.max(0, model.similarity(a, b)) : 0);
      redundancyCache.set(key, value);
    }
    return value;
  };
  while (pool.length && picked.length < limit) {
    let bestIdx = 0, bestVal = -Infinity;
    const explore = picked.length > 0 && (picked.length + 1) % 6 === 0;
    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      const maxSim = picked.length
        ? Math.max(...picked.map((p) => redundancy(cand.track, p.track)))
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
  candidates: Track[], vector: TasteVector, limit: number, opts: RankOptions = {},
): ScoredTrack[] {
  const seen = new Set<string>();
  const uniq = candidates.filter((t) => t && !seen.has(t.id) && seen.add(t.id));
  return mmrRerank(
    uniq.map((t) => scoreCandidate(t, vector, opts)), limit, opts.lambda, opts.model);
}
