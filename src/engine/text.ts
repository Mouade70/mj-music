// Shared text matching for the engine: normalisation (Arabic-safe), fuzzy
// token similarity for typo tolerance, title/artist cleaning, and Arabic
// transliteration for query expansion.
//
// Why this exists: the old matchScore normalised with /[^a-z0-9 ]/, which
// silently erased every Arabic title/artist (score 0 for عمرو دياب), and
// exact-token matching meant a one-letter typo ("beliver") scored nothing
// against "Believer" whenever a source returned the right row anyway.

/** Lowercase, strip diacritics/tatweel, keep all scripts' letters+digits. */
export function norm(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // latin combining marks
    .replace(/[\u064b-\u065f\u0670]/g, '') // arabic harakat
    .replace(/\u0640/g, '') // tatweel
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function tokens(s: string): string[] {
  const n = norm(s);
  return n ? n.split(' ').filter(Boolean) : [];
}

const FEAT = /\b(feat\.?|ft\.?|featuring|with|prod\.?|x)\b/i;

/**
 * Core title: drop "(From …)", "[feat. …]", " - Single/Remaster/…" suffixes
 * and trailing feat. credits, keeping the part users actually type.
 */
export function coreTitle(title: string): string {
  let t = (title || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ');
  // "Song - From Movie" / "Song - Single" / "Song - 2011 Remaster"
  t = t.replace(
    /\s+[-–—]\s+(from|single|ep|remaster(ed)?|official|audio|video|lyric|radio edit|deluxe|bonus|explicit|clean|version|mix|edit|live|acoustic|instrumental|karaoke|cover|sped|slowed|nightcore|lo-?fi|8d|ringtone|tribute|remix).*$/i,
    ' ',
  );
  // "Song feat. X" outside brackets
  t = t.replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, ' ');
  // "Artist - Song" uploads: only strip when the left side is long and the
  // right side is short is too clever; callers compare both forms instead.
  return norm(t);
}

/** First-billed artist only: "A, B & C feat. D" -> "a" (normalised). */
export function primaryArtist(artist: string): string {
  return norm((artist || '').split(/,|&|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bwith\b|\bx\b/i)[0]);
}

/** Clean an artist string for exact-match APIs (LRCLIB): primary artist, original casing. */
export function cleanArtist(artist: string): string {
  return (artist || '')
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bwith\b|\bx\b/i)[0]
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Clean a title for exact-match APIs (LRCLIB): strip bracketed credits,
 * " - From/Single/Remaster…" suffixes and feat. tails, keep casing.
 * "Believer (From ...)" -> "Believer"; "Shape of You - Single" -> "Shape of You".
 */
export function cleanTitle(title: string): string {
  let t = (title || '')
    .replace(/\((?:from|feat\.?|ft\.?|featuring|official|audio|video|lyric|remaster|deluxe|bonus|explicit|clean|radio|single|version|mix|edit|live|acoustic|instrumental|karaoke|cover|sped|slowed|nightcore|lo-?fi|8d|ringtone|tribute|remix)[^)]*\)/gi, ' ')
    .replace(/\[[^\]]*\]/g, ' ');
  t = t.replace(
    /\s+[-–—]\s+(from|single|ep|remaster(ed)?|official|audio|video|lyric|radio edit|deluxe|bonus|explicit|clean|version|mix|edit|live|acoustic|instrumental|karaoke|cover|sped|slowed|nightcore|lo-?fi|8d|ringtone|tribute|remix).*$/i,
    ' ',
  );
  t = t.replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, ' ');
  t = t.trim().replace(/\s+/g, ' ').replace(/[-–—:]\s*$/, '').trim();
  return t || (title || '').trim();
}

/** Levenshtein distance, early-exiting above `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Similarity of two single tokens, 0..1. Exact = 1, prefix = .9,
 * one typo in a 5+ letter word ≈ .85 ("beliver"~"believer"), etc.
 */
export function tokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 3 && long.startsWith(short)) return 0.9;
  const maxDist = long.length >= 7 ? 2 : long.length >= 4 ? 1 : 0;
  if (!maxDist) return 0;
  const d = editDistance(a, b, maxDist);
  if (d > maxDist) return 0;
  return 1 - d / (long.length + 1) - 0.05; // 1 typo / 8 letters ≈ .84
}

/** Best fuzzy match of `word` against a token set, 0..1. */
export function bestTokenMatch(word: string, haystack: Iterable<string>): number {
  let best = 0;
  for (const h of haystack) {
    const s = tokenSimilarity(word, h);
    if (s > best) best = s;
    if (best === 1) break;
  }
  return best;
}

/**
 * Fuzzy coverage: average best-match per query token (0..1).
 * "beliver" against {"believer","imagine","dragons"} ≈ .84, not 0.
 */
export function fuzzyCoverage(queryTokens: string[], haystack: Iterable<string>): number {
  if (!queryTokens.length) return 0;
  const set = [...haystack];
  let sum = 0;
  for (const w of queryTokens) sum += bestTokenMatch(w, set);
  return sum / queryTokens.length;
}

/** Whole-string similarity 0..1 combining equality, containment, fuzzy tokens. */
export function stringSimilarity(a: string, b: string): number {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.startsWith(nb) || nb.startsWith(na)) return 0.92;
  if (na.includes(nb) || nb.includes(na)) return 0.85;
  const ta = tokens(na);
  const tb = tokens(nb);
  return Math.max(fuzzyCoverage(ta, tb), fuzzyCoverage(tb, ta) * 0.95);
}

export { FEAT };

/* ---------------- Arabic transliteration ---------------- */

const ARABIC_RE = /[؀-ۿ]/;
export const hasArabic = (s: string) => ARABIC_RE.test(s || '');

/** Well-known Arabic artists whose catalogue spelling is not guessable. */
const KNOWN_ARTISTS: Record<string, string> = {
  'عمرو دياب': 'Amr Diab',
  'فيروز': 'Fairuz',
  'محمد رمضان': 'Mohamed Ramadan',
  'تامر حسني': 'Tamer Hosny',
  'اليسا': 'Elissa',
  'إليسا': 'Elissa',
  'نانسي عجرم': 'Nancy Ajram',
  'شيرين عبد الوهاب': 'Sherine',
  'شيرين': 'Sherine',
  'كاظم الساهر': 'Kadim Al Sahir',
  'عبد الحليم حافظ': 'Abdel Halim Hafez',
  'ام كلثوم': 'Umm Kulthum',
  'أم كلثوم': 'Umm Kulthum',
  'سعد لمجرد': 'Saad Lamjarred',
  'حسين الجسمي': 'Hussain Al Jassmi',
  'راغب علامة': 'Ragheb Alama',
  'وائل كفوري': 'Wael Kfoury',
  'ماجد المهندس': 'Majid Al Mohandis',
  'اصالة': 'Assala',
  'أصالة': 'Assala',
  'انغام': 'Angham',
  'أنغام': 'Angham',
  'هيفاء وهبي': 'Haifa Wehbe',
  'ميريام فارس': 'Myriam Fares',
  'جورج وسوف': 'George Wassouf',
  'صابر الرباعي': 'Saber Rebai',
  'لطيفة': 'Latifa',
  'الشاب خالد': 'Cheb Khaled',
  'خالد': 'Khaled',
  'الشاب مامي': 'Cheb Mami',
  'بلطي': 'Balti',
  'حمزة نمرة': 'Hamza Namira',
  'محمد منير': 'Mohamed Mounir',
  'محمد حماقي': 'Mohamed Hamaki',
  'حماقي': 'Hamaki',
  'تامر عاشور': 'Tamer Ashour',
  'رامي صبري': 'Ramy Sabry',
  'بهاء سلطان': 'Bahaa Sultan',
  'احمد سعد': 'Ahmed Saad',
  'أحمد سعد': 'Ahmed Saad',
  'ويجز': 'Wegz',
  'مروان بابلو': 'Marwan Pablo',
  'عبد الباسط حمودة': 'Abdel Basset Hamouda',
  'حكيم': 'Hakim',
  'ديانا حداد': 'Diana Haddad',
  'سميرة سعيد': 'Samira Said',
  'فضل شاكر': 'Fadel Chaker',
  'عاصي الحلاني': 'Assi El Hallani',
  'ملحم زين': 'Melhem Zein',
  'زياد برجي': 'Ziad Bourji',
  'سيف نبيل': 'Saif Nabeel',
  'رحمة رياض': 'Rahma Riad',
  'اصالة نصري': 'Assala',
  'ماجدة الرومي': 'Majida El Roumi',
  'نجوى كرم': 'Najwa Karam',
  'اليسا و سعد': 'Elissa Saad Lamjarred',
};

const CHAR_MAP: Record<string, string> = {
  'ا': 'a', 'أ': 'a', 'إ': 'i', 'آ': 'a', 'ب': 'b', 'ت': 't',
  'ث': 'th', 'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z',
  'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd',
  'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'q',
  'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'ة': 'a',
  'و': 'o', 'ي': 'y', 'ى': 'a', 'ؤ': 'o', 'ئ': 'y', 'ء': '',
  'ّ': '', 'ً': '', 'ٌ': '', 'ٍ': '', 'َ': 'a', 'ُ': 'o',
  'ِ': 'e', 'ْ': '',
};

/**
 * Transliterate Arabic text to Latin catalogue spelling. Known artists use
 * their real catalogue name; everything else gets a readable char mapping
 * (good enough as an extra search variant — the original is always kept).
 */
export function transliterateArabic(s: string): string {
  const trimmed = (s || '').trim();
  if (!hasArabic(trimmed)) return trimmed;
  const known = KNOWN_ARTISTS[trimmed] || KNOWN_ARTISTS[norm(trimmed)];
  if (known) return known;
  // Known artist embedded in a longer query: replace that span.
  for (const [ar, latin] of Object.entries(KNOWN_ARTISTS)) {
    if (ar.length >= 4 && trimmed.includes(ar)) {
      return transliterateArabic(trimmed.replace(ar, ` ${latin} `)).replace(/\s+/g, ' ').trim();
    }
  }
  return trimmed
    .split('')
    .map((ch) => CHAR_MAP[ch] ?? ch)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Query variants to try across sources, best first, deduped.
 * Arabic input adds its Latin transliteration (Saavn's catalogue is Latin
 * for Arabic artists — "عمرو دياب" returns junk mixes there, verified live,
 * while iTunes understands the Arabic form natively).
 */
export function queryVariants(query: string): string[] {
  const q = (query || '').trim().replace(/\s+/g, ' ');
  if (!q) return [];
  const out = [q];
  if (hasArabic(q)) {
    const latin = transliterateArabic(q);
    if (latin && norm(latin) !== norm(q)) out.push(latin);
  }
  return [...new Set(out)];
}
