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

/** Display-clean artist name: catalogue junk like "RFK ]" / "RFK [" /
 *  trailing separators must never reach the UI. Balanced stylised names
 *  ("[Alexandros]", "P!nk") are kept. */
export function cleanArtistName(name: string): string {
  let n = (name || '').replace(/\s+/g, ' ').trim();
  n = n.replace(/^[\s\]}\)]+/, '').replace(/[\s\[{(]+$/, '');
  // Unbalanced closing brackets are junk; balanced pairs stay.
  for (const [open, close] of [['[', ']'], ['(', ')'], ['{', '}']] as const) {
    while (n.endsWith(close) && n.split(close).length > n.split(open).length)
      n = n.slice(0, -1).trim();
    while (n.startsWith(open) && n.split(open).length > n.split(close).length)
      n = n.slice(1).trim();
  }
  return n.replace(/[\s,;|/\\-]+$/, '').trim();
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
  'ث': 'th', 'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'th',
  'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd',
  'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'g',
  'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'ة': 'a',
  'و': 'o', 'ي': 'i', 'ى': 'a', 'ؤ': 'o', 'ئ': 'y', 'ء': '',
  'ّ': '', 'ً': '', 'ٌ': '', 'ٍ': '', 'َ': 'a', 'ُ': 'o',
  'ِ': 'e', 'ْ': '', 'پ': 'p', 'ڤ': 'v', 'گ': 'g', 'چ': 'ch',
};

/** English loanwords / names as Arabic speakers actually spell them.
 * Arabic has no p/v, ق is pronounced g in dialect (كينق = king), and
 * long vowels are written out (طراب = trap, not "trab"). */
const LOANWORDS: Record<string, string> = {
  'طراب': 'trap', 'تراب': 'trap', 'كينق': 'king', 'كينغ': 'king',
  'كوين': 'queen', 'راب': 'rap', 'رابر': 'rapper', 'هيب': 'hip',
  'هوب': 'hop', 'بوب': 'pop', 'روك': 'rock', 'جاز': 'jazz',
  'بلوز': 'blues', 'ميوزك': 'music', 'ميوزيك': 'music', 'سونق': 'song',
  'لاف': 'love', 'لوف': 'love', 'هارت': 'heart', 'نايت': 'night',
  'لايت': 'light', 'دارك': 'dark', 'ستار': 'star', 'مون': 'moon',
  'سان': 'sun', 'فاير': 'fire', 'برينس': 'prince', 'بيبي': 'baby',
  'قيرل': 'girl', 'غيرل': 'girl', 'بوي': 'boy', 'مان': 'man',
  'لايف': 'life', 'دريم': 'dream', 'سكاي': 'sky', 'رين': 'rain',
  'سنو': 'snow', 'هابي': 'happy', 'ساد': 'sad', 'باد': 'bad',
  'قود': 'good', 'بيق': 'big', 'بيغ': 'big', 'سمول': 'small',
  'هوت': 'hot', 'كولد': 'cold', 'فاست': 'fast', 'سلو': 'slow',
  'نيو': 'new', 'اولد': 'old', 'يونق': 'young', 'فري': 'free',
  'وايلد': 'wild', 'قولد': 'gold', 'غولد': 'gold', 'بلاك': 'black',
  'وايت': 'white', 'ريد': 'red', 'بلو': 'blue', 'قرين': 'green',
  'بينك': 'pink', 'بيربل': 'purple', 'دايموند': 'diamond',
  'ايمينيم': 'eminem', 'امينيم': 'eminem', 'دريك': 'drake',
  'ريانا': 'rihanna', 'بيونسي': 'beyonce', 'اديل': 'adele',
  'جاستن': 'justin', 'بيبر': 'bieber', 'تايلور': 'taylor',
  'سويفت': 'swift', 'اريانا': 'ariana', 'قراندي': 'grande',
  'غراندي': 'grande', 'برونو': 'bruno', 'مارس': 'mars',
  'شاكيرا': 'shakira', 'سولكينق': 'soolking', 'سولكينغ': 'soolking',
  'بيلي': 'billie', 'ايليش': 'eilish', 'سيلينا': 'selena',
  'قوميز': 'gomez', 'غوميز': 'gomez', 'شون': 'shawn',
  'مينديز': 'mendes', 'هاري': 'harry', 'ستايلز': 'styles',
  'ذا': 'the', 'ويكند': 'weeknd', 'بوست': 'post', 'مالون': 'malone',
  'كاني': 'kanye', 'ويست': 'west', 'جاي': 'jay', 'زي': 'z',
  'سنوب': 'snoop', 'دوق': 'dogg', 'تو': 'to', 'باك': 'pac',
  'فيفتي': 'fifty', 'سنت': 'cent', 'ليل': 'lil', 'بيقغي': 'biggie',
  'ناس': 'nas', 'كندريك': 'kendrick', 'لامار': 'lamar',
  'ترافيس': 'travis', 'سكوت': 'scott', 'فيوتشر': 'future',
  'ميقوس': 'migos', 'اوفست': 'offset', 'كاردي': 'cardi',
  'نيكي': 'nicki', 'ميناج': 'minaj', 'دوجا': 'doja', 'كات': 'cat',
  'دوا': 'dua', 'ليبا': 'lipa', 'كالفن': 'calvin', 'هاريس': 'harris',
  'ديفيد': 'david', 'قيتا': 'guetta', 'غيتا': 'guetta',
  'مارشميلو': 'marshmello', 'الان': 'alan', 'ووكر': 'walker',
  'كولدبلاي': 'coldplay', 'ايماجين': 'imagine', 'دراقونز': 'dragons',
  'دراغونز': 'dragons', 'بيليفر': 'believer', 'شيب': 'shape',
  'اوف': 'of', 'يو': 'you', 'بيرفكت': 'perfect', 'هالو': 'hello',
  'سوري': 'sorry', 'ثانك': 'thank', 'بليز': 'please',
  'فوريفر': 'forever', 'توقيذر': 'together', 'الون': 'alone',
  'فريند': 'friend', 'فاميلي': 'family', 'هوم': 'home',
  'سيتي': 'city', 'وورلد': 'world', 'تايم': 'time',
  'داي': 'day', 'وير': 'where', 'وات': 'what', 'واي': 'why',
  'هاو': 'how', 'قيم': 'game', 'بلاي': 'play', 'دانس': 'dance',
  'سينق': 'sing', 'سينغ': 'sing', 'ليت': 'let', 'قو': 'go',
  'كام': 'come', 'باك2': 'back', 'رن': 'run', 'فلاي': 'fly',
  'هاي': 'high', 'لو': 'low', 'كريزي': 'crazy', 'انقيل': 'angel',
  'ديفل': 'devil', 'هيرو': 'hero', 'ليجند': 'legend',
  'تشامبيون': 'champion', 'وينر': 'winner', 'لوزر': 'loser',
  'ماستر': 'master', 'بوس': 'boss', 'شيف': 'chief',
  'دون': 'don', 'قانق': 'gang', 'غانغ': 'gang', 'ستريت': 'street',
  'هاوس': 'house', 'كلوب': 'club', 'بارتي': 'party',
  'سموك': 'smoke', 'درينك': 'drink', 'موني': 'money',
  'كاش': 'cash', 'ريتش': 'rich', 'فيموس': 'famous',
};

/** Phonetic transliteration of one Arabic word. */
function transliterateWord(word: string): string {
  const w = norm(word);
  if (LOANWORDS[w]) return LOANWORDS[w];
  if (!hasArabic(word)) return word;
  const chars = [...word];
  let out = '';
  chars.forEach((ch, i) => {
    if (ch === 'و') out += i === 0 ? 'w' : 'o';
    else if (ch === 'ي') out += i === 0 ? 'y' : 'i';
    else if (ch === 'ع') out += i === 0 ? 'a' : '';
    else if (ch === 'ه' && i === chars.length - 1 && chars.length > 2) out += 'a';
    else out += CHAR_MAP[ch] ?? ch;
  });
  // Collapse doubled long vowels from written-out vowels (aa->a in "trab"
  // contexts is handled by dictionary; keep ee/oo which English uses).
  return out.replace(/aa+/g, 'a').replace(/ii+/g, 'i');
}

/**
 * Transliterate Arabic text to Latin catalogue spelling. Known artists use
 * their real catalogue name; loanwords use their real English spelling;
 * everything else gets phonetic mapping (ق=g, ي=i, و=o — كينق -> king).
 */
/** Famous Arabic song titles whose catalogue spelling is not guessable
 *  from phonetics (تملي معاك -> "tmli maak" finds nothing; Tamally Maak
 *  is the real catalogue title). Checked before artist substitution. */
const KNOWN_SONGS: Record<string, string> = {
  'تملي معاك': 'Tamally Maak', 'نور العين': 'Nour El Ain',
  'قصاد عيني': 'Qusad Einy', 'قساد عيني': 'Qusad Einy',
  'الليلة': 'El Leila', 'حبيبي يا نور العين': 'Habibi Ya Nour El Ain',
  'معلم': 'LM3ALLEM', 'المعلم': 'LM3ALLEM', 'انتي': 'Enty',
  'بشرة خير': 'Boshret Kheir', 'تلات دقات': '3 Daqat',
  'الغزالة رايقة': 'El Ghazala Ray2a', 'اختياراتي': 'Ekhtiyaratty',
  'حبيبة قلبي': 'Habibet Albi', 'يا بنت قلبي': 'Ya Bent Albi',
  'على بالي': 'Ala Baly', 'قمرين': 'Amarain', 'ليلي نهاري': 'Leily Nahary',
  'دي دي': 'Didi', 'عبد القادر': 'Abdel Kader', 'عايشة': 'Aicha',
  'سيدي منصور': 'Sidi Mansour', 'يا رايح': 'Ya Rayah',
  'نسم علينا الهوى': 'Nassam Alayna El Hawa', 'كيفك انت': 'Kifak Inta',
  'حلوة يا بلدي': 'Helwa Ya Baladi', 'زهرة المدائن': 'Zahrat El Madaen',
  'الف ليلة وليلة': 'Alf Leila We Leila', 'انت عمري': 'Enta Omry',
  'لسه فاكر': 'Lessa Faker', 'اهواك': 'Ahwak', 'جانا الهوى': 'Gana El Hawa',
  'مهرجان': 'Mahragan', 'بنت الجيران': 'Bent El Geran',
  'عود البطل': 'Oud El Batal', 'شيماء': 'Shaimaa',
  'دلع': 'Dalaa', 'وحشتيني': 'Wahashtini', 'كلمات': 'Kalimat',
  'احبك جدا': 'Ohebboka Jeddan', 'زيديني عشقا': 'Zidini Ishqan',
};

export function transliterateArabic(s: string): string {
  const trimmed = (s || '').trim();
  if (!hasArabic(trimmed)) return trimmed;
  const song = KNOWN_SONGS[trimmed] || KNOWN_SONGS[norm(trimmed)];
  if (song) return song;
  const known = KNOWN_ARTISTS[trimmed] || KNOWN_ARTISTS[norm(trimmed)];
  if (known) return known;
  for (const [ar, latin] of Object.entries(KNOWN_ARTISTS)) {
    if (ar.length >= 4 && trimmed.includes(ar)) {
      return transliterateArabic(trimmed.replace(ar, ` ${latin} `)).replace(/\s+/g, ' ').trim();
    }
  }
  return trimmed.split(/\s+/).map(transliterateWord).join(' ').replace(/\s+/g, ' ').trim();
}

/** Alternative spellings: final ب is often English p (طراب/trap written
 * without dictionary), ق can be q, ج can be g. */
function spellingAlternatives(latin: string): string[] {
  const out = new Set<string>();
  const words = latin.split(' ');
  const swap = (fn: (w: string) => string) => {
    const v = words.map(fn).join(' ');
    if (v !== latin) out.add(v);
  };
  swap((w) => (w.endsWith('b') ? `${w.slice(0, -1)}p` : w));
  swap((w) => w.replace(/g/g, 'q'));
  swap((w) => w.replace(/^j/, 'g'));
  swap((w) => w.replace(/i/g, 'y'));
  return [...out];
}

/**
 * Query variants to try across sources, best first, deduped.
 * Arabic input adds its Latin transliteration (Saavn's catalogue is Latin
 * for Arabic artists — "عمرو دياب" returns junk mixes there, verified live,
 * while iTunes understands the Arabic form natively).
 */
const QUERY_STOP = new Set([
  'song', 'songs', 'music', 'audio', 'official', 'lyrics', 'chanson',
  'chansons', 'musique', 'اغنيه', 'اغاني', 'اغنية', 'أغنية', 'أغاني',
  'موسيقى', 'كلمات', 'استمع', 'تحميل', 'mp3',
]);

export function queryVariants(query: string): string[] {
  const q = (query || '').trim().replace(/\s+/g, ' ');
  if (!q) return [];
  const out = [q];
  // Accent-free form: "dernière danse" catalogues are split FR/US.
  const plain = norm(q);
  if (plain && plain !== q.toLowerCase() && /[^\x00-\x7F]/.test(q) && !hasArabic(q)) out.push(plain);
  if (hasArabic(q)) {
    const latin = transliterateArabic(q);
    if (latin && norm(latin) !== norm(q)) {
      out.push(latin, ...spellingAlternatives(latin));
    }
  }
  // Stopword-stripped form: "اغاني راي" / "lofi song" search the thing,
  // not the word "song" (which floods results with titled-"Song" junk).
  const stripped = tokens(q).filter((w) => !QUERY_STOP.has(w)).join(' ');
  if (stripped && stripped !== plain && stripped.split(' ').length >= 1) {
    out.push(hasArabic(stripped) ? transliterateArabic(stripped) : stripped);
  }
  return [...new Set(out.filter(Boolean))];
}

/**
 * Canonical identity key for dedupe. Arabic-script and Latin catalogue
 * spellings of the same recording must collide ("تملي معاك / عمرو دياب"
 * vs "Tamally Maak / Amr Diab", "نور العين" vs "Nour El Ain"), as must
 * hamza/teh-marbuta/alef-maksura and common transliteration variants
 * (el/al, ou/u, ee/i, doubled letters). Deliberately NOT a fuzzy match:
 * distinct titles still produce distinct keys.
 */
export function canonicalTextKey(s: string): string {
  let v = norm(hasArabic(s || '') ? transliterateArabic(s || '') : (s || ''));
  v = v.split(' ').map((w) => {
    if (['el', 'al', 'il', 'ul', 'le', 'la'].includes(w)) return 'al';
    return w
      .replace(/ou/g, 'u').replace(/oo/g, 'u').replace(/ee/g, 'i')
      .replace(/ph/g, 'f').replace(/q/g, 'k').replace(/kh/g, 'x')
      .replace(/sh/g, 'c').replace(/th/g, 't').replace(/dh/g, 'd')
      .replace(/y/g, 'i').replace(/(.)\1+/g, '$1');
  }).join(' ');
  return v.replace(/\s+/g, ' ').trim();
}
export const canonicalTrackKey = (title: string, artist: string): string =>
  `${canonicalTextKey(coreTitle(title))}|${canonicalTextKey(primaryArtist(artist))}`;
