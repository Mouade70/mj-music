// Filtering / sorting / facets for track lists — pure functions, UI-ready.
//
// Track (src/types.ts) has no genre/mood fields, so the engine carries them
// as optional metadata (TrackMeta) attached by search.ts (iTunes/Deezer
// reference match) and audius.ts (native genre/mood). Everything here works
// on plain Track[] too: missing genre/mood is inferred conservatively and
// labelled as inference, never presented as catalogue fact.

import { normalizeExplicitState, type Track } from '../types';
import { hasArabic, norm } from './text';

export interface TrackMeta {
  genre?: string;
  mood?: string;
  /** Matched an official-catalogue reference (iTunes/Deezer) in search. */
  verified?: boolean;
  /** Which references verified it, e.g. ['itunes', 'deezer']. */
  verifiedBy?: string[];
  /** Deezer/iTunes popularity rank when known (higher = bigger). */
  refRank?: number;
}

export type EnrichedTrack = Track & TrackMeta;

export type ExplicitFilter = 'all' | 'clean' | 'explicit';
export type SortKey =
  | 'relevance' // keep incoming (ranked) order
  | 'popularity'
  | 'newest'
  | 'oldest'
  | 'title'
  | 'artist'
  | 'duration-asc'
  | 'duration-desc';

export interface TrackFilters {
  genres?: string[];
  moods?: string[];
  languages?: string[];
  explicit?: ExplicitFilter;
  sources?: Track['source'][];
  officialOnly?: boolean;
  verifiedOnly?: boolean;
  yearFrom?: number;
  yearTo?: number;
  minDuration?: number; // seconds
  maxDuration?: number;
  /** Free-text match against title/artist/album (normalised, Arabic-safe). */
  query?: string;
}

/** Canonical genre buckets so "Hip-Hop/Rap", "Rap" and "Hip Hop" filter together. */
const GENRE_ALIASES: [RegExp, string][] = [
  [/hip[-\s]?hop|rap|trap/i, 'Hip-Hop'],
  [/r&b|soul/i, 'R&B'],
  [/dance|electronic|edm|house|techno|dubstep|trance/i, 'Electronic'],
  [/rock|metal|punk|alternative|indie/i, 'Rock'],
  [/pop/i, 'Pop'],
  [/arabic|egyptian|khaleeji|rai|chaabi|mahraganat/i, 'Arabic'],
  [/bollywood|hindi|punjabi|indian/i, 'Bollywood'],
  [/latin|reggaeton|salsa/i, 'Latin'],
  [/jazz|blues/i, 'Jazz'],
  [/classical|orchestral|soundtrack|score/i, 'Classical'],
  [/country|folk/i, 'Country'],
  [/children|kids/i, 'Kids'],
  [/world|afro/i, 'World'],
];

export function normalizeGenre(genre?: string | null): string | undefined {
  if (!genre?.trim()) return undefined;
  for (const [re, label] of GENRE_ALIASES) if (re.test(genre)) return label;
  return genre.trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Genre of a track: attached metadata first, Audius' genre-in-album second. */
export function genreOf(t: EnrichedTrack): string | undefined {
  if (t.genre) return normalizeGenre(t.genre);
  if (t.source === 'audius' && t.album) return normalizeGenre(t.album);
  if (t.language === 'arabic' || hasArabic(t.title) || hasArabic(t.artist)) return 'Arabic';
  if (t.language === 'hindi' || t.language === 'punjabi') return 'Bollywood';
  return undefined;
}

export const MOODS = [
  'Energizing', 'Chill', 'Happy', 'Romantic', 'Sad', 'Workout', 'Party', 'Focus',
] as const;
export type Mood = (typeof MOODS)[number];

const MOOD_KEYWORDS: [Mood, RegExp][] = [
  ['Workout', /\b(workout|gym|run|running|beast|power|strong|fight|warrior|unstoppable)\b/i],
  ['Party', /\b(party|dance|club|night|fiesta|celebrat|dj)\b/i],
  ['Romantic', /\b(love|heart|kiss|forever|beautiful|perfect|romantic|حبيب|حب|قلب)\b/i],
  ['Sad', /\b(sad|tears|cry|lonely|broken|goodbye|hurt|pain|حزن|دموع)\b/i],
  ['Happy', /\b(happy|smile|sunshine|joy|celebrat|good vibes|فرح)\b/i],
  ['Chill', /\b(chill|calm|relax|slow|acoustic|piano|lo-?fi|هدوء)\b/i],
  ['Focus', /\b(focus|study|concentration|ambient|instrumental)\b/i],
  ['Energizing', /\b(fire|energy|alive|wild|thunder|believer|radioactive|حماس)\b/i],
];

const GENRE_MOOD: Record<string, Mood> = {
  Electronic: 'Party',
  'Hip-Hop': 'Energizing',
  Rock: 'Energizing',
  Jazz: 'Chill',
  Classical: 'Focus',
  Arabic: 'Romantic',
  Latin: 'Party',
};

/**
 * Mood of a track. Audius ships a real mood field; otherwise this is an
 * honest heuristic (title keywords, then genre) — good for browse chips,
 * not a claim about the song. Returns undefined when nothing applies.
 */
export function moodOf(t: EnrichedTrack): string | undefined {
  if (t.mood) {
    const m = MOODS.find((x) => x.toLowerCase() === t.mood!.toLowerCase());
    if (m) return m;
    if (/cool|peaceful|relax/i.test(t.mood)) return 'Chill';
    if (/fiery|aggressive|intense/i.test(t.mood)) return 'Energizing';
    if (/sentimental|romantic/i.test(t.mood)) return 'Romantic';
    if (/melanchol|sad/i.test(t.mood)) return 'Sad';
    if (/upbeat|happy|joy/i.test(t.mood)) return 'Happy';
    if (/empower|excit|gritty|rowdy|fiery/i.test(t.mood)) return 'Energizing';
    if (/yearning|tender|sentimental/i.test(t.mood)) return 'Romantic';
    if (/brooding|melanchol/i.test(t.mood)) return 'Sad';
    return undefined; // unmapped Audius mood ("Other") — no facet noise
  }
  const hay = `${t.title} ${t.album || ''}`;
  for (const [mood, re] of MOOD_KEYWORDS) if (re.test(hay)) return mood;
  const g = genreOf(t);
  return g ? GENRE_MOOD[g] : undefined;
}

/** Language label: Saavn's field, else script detection, else 'unknown'. */
export function languageOf(t: EnrichedTrack): string {
  if (t.language) return t.language.toLowerCase();
  if (hasArabic(t.title) || hasArabic(t.artist)) return 'arabic';
  if (/[\u0900-\u097f]/.test(t.title)) return 'hindi';
  if (/[\u0400-\u04ff]/.test(t.title)) return 'russian';
  if (/[\u3040-\u30ff]/.test(t.title)) return 'japanese';
  if (/[\uac00-\ud7af]/.test(t.title)) return 'korean';
  return 'unknown';
}

const yearOf = (t: Track) => {
  const y = Number.parseInt(t.year || '', 10);
  return Number.isFinite(y) && y > 1900 ? y : undefined;
};

export function applyFilters<T extends EnrichedTrack>(tracks: T[], f: TrackFilters = {}): T[] {
  const genres = f.genres?.map((g) => normalizeGenre(g)).filter(Boolean) as string[] | undefined;
  const moods = f.moods?.map((m) => m.toLowerCase());
  const languages = f.languages?.map((l) => l.toLowerCase());
  const q = f.query ? norm(f.query) : '';
  return tracks.filter((t) => {
    if (genres?.length && !genres.includes(genreOf(t) || '')) return false;
    if (moods?.length && !moods.includes((moodOf(t) || '').toLowerCase())) return false;
    if (languages?.length && !languages.includes(languageOf(t))) return false;
    // MM005 tri-state: "clean" means confirmed clean only — unknown is
    // excluded from both the clean and the explicit filter.
    if (f.explicit === 'clean' && normalizeExplicitState(t.explicit) !== 'clean') return false;
    if (f.explicit === 'explicit' && normalizeExplicitState(t.explicit) !== 'explicit') return false;
    if (f.sources?.length && !f.sources.includes(t.source)) return false;
    if (f.verifiedOnly && !t.verified) return false;
    if (f.officialOnly && !(t as EnrichedTrack & { official?: boolean }).official && !t.verified)
      return false;
    if (f.yearFrom || f.yearTo) {
      const y = yearOf(t);
      if (!y) return false;
      if (f.yearFrom && y < f.yearFrom) return false;
      if (f.yearTo && y > f.yearTo) return false;
    }
    if (f.minDuration && t.duration < f.minDuration) return false;
    if (f.maxDuration && t.duration > f.maxDuration) return false;
    if (q && !norm(`${t.title} ${t.artist} ${t.album || ''}`).includes(q)) return false;
    return true;
  });
}

export function sortTracks<T extends EnrichedTrack>(tracks: T[], key: SortKey = 'relevance'): T[] {
  const arr = [...tracks];
  switch (key) {
    case 'popularity':
      return arr.sort(
        (a, b) => (b.playCount ?? b.refRank ?? 0) - (a.playCount ?? a.refRank ?? 0),
      );
    case 'newest':
      return arr.sort((a, b) => (yearOf(b) ?? 0) - (yearOf(a) ?? 0));
    case 'oldest':
      return arr.sort((a, b) => (yearOf(a) ?? 9999) - (yearOf(b) ?? 9999));
    case 'title':
      return arr.sort((a, b) => norm(a.title).localeCompare(norm(b.title)));
    case 'artist':
      return arr.sort((a, b) => norm(a.artist).localeCompare(norm(b.artist)));
    case 'duration-asc':
      return arr.sort((a, b) => a.duration - b.duration);
    case 'duration-desc':
      return arr.sort((a, b) => b.duration - a.duration);
    default:
      return arr; // relevance = incoming ranked order
  }
}

export interface Facet {
  value: string;
  count: number;
}
export interface TrackFacets {
  genres: Facet[];
  moods: Facet[];
  languages: Facet[];
  explicit: { clean: number; explicit: number; unknown: number };
  sources: Facet[];
  years: { min?: number; max?: number };
}

const facetList = (counts: Map<string, number>): Facet[] =>
  [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));

/** Counts for filter chips; only values actually present are returned. */
export function facetCounts(tracks: EnrichedTrack[], query = ''): TrackFacets {
  const genres = new Map<string, number>();
  const moods = new Map<string, number>();
  const languages = new Map<string, number>();
  const sources = new Map<string, number>();
  let clean = 0;
  let explicit = 0;
  let unknown = 0;
  let min: number | undefined;
  let max: number | undefined;
  const bump = (m: Map<string, number>, v?: string) => {
    if (v) m.set(v, (m.get(v) || 0) + 1);
  };
  for (const t of tracks) {
    bump(genres, genreOf(t));
    bump(moods, moodOf(t));
    const lang = languageOf(t);
    if (lang !== 'unknown') bump(languages, lang);
    bump(sources, t.source);
    const state = normalizeExplicitState(t.explicit);
    if (state === 'explicit') explicit++;
    else if (state === 'clean') clean++;
    else unknown++;
    const y = yearOf(t);
    if (y) {
      min = min === undefined ? y : Math.min(min, y);
      max = max === undefined ? y : Math.max(max, y);
    }
  }
  const genreFacets = facetList(genres);
  // Bollywood must not dominate facets for unrelated searches: unless the
  // query asks for it, it goes last and needs a real share to appear.
  const wantsBollywood = /bollywood|hindi|punjabi|هندي|بوليوود/i.test(query);
  const orderedGenres = wantsBollywood
    ? genreFacets
    : [...genreFacets.filter((g) => g.value !== 'Bollywood'),
       ...genreFacets.filter((g) => g.value === 'Bollywood' && g.count >= 3 && g.count >= tracks.length * 0.25)];
  return {
    genres: orderedGenres,
    moods: facetList(moods),
    languages: facetList(languages),
    explicit: { clean, explicit, unknown },
    sources: facetList(sources),
    years: { min, max },
  };
}

/** Convenience: filter + sort in one call for the UI. */
export function filterAndSort<T extends EnrichedTrack>(
  tracks: T[],
  filters: TrackFilters = {},
  sort: SortKey = 'relevance',
): T[] {
  return sortTracks(applyFilters(tracks, filters), sort);
}
