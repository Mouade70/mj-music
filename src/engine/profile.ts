// First-run profile: name + country. Local only (localStorage).
export interface Profile { name: string; country: string } // country: ISO code or 'global'
export interface Country { code: string; en: string; ar: string }
export const COUNTRIES: Country[] = [
  { code: 'global', en: 'Global', ar: 'عالمي' },
  { code: 'dz', en: 'Algeria', ar: 'الجزائر' },
  { code: 'ma', en: 'Morocco', ar: 'المغرب' },
  { code: 'tn', en: 'Tunisia', ar: 'تونس' },
  { code: 'eg', en: 'Egypt', ar: 'مصر' },
  { code: 'sa', en: 'Saudi Arabia', ar: 'السعودية' },
  { code: 'ae', en: 'UAE', ar: 'الإمارات' },
  { code: 'qa', en: 'Qatar', ar: 'قطر' },
  { code: 'kw', en: 'Kuwait', ar: 'الكويت' },
  { code: 'jo', en: 'Jordan', ar: 'الأردن' },
  { code: 'lb', en: 'Lebanon', ar: 'لبنان' },
  { code: 'iq', en: 'Iraq', ar: 'العراق' },
  { code: 'ps', en: 'Palestine', ar: 'فلسطين' },
  { code: 'ly', en: 'Libya', ar: 'ليبيا' },
  { code: 'fr', en: 'France', ar: 'فرنسا' },
  { code: 'be', en: 'Belgium', ar: 'بلجيكا' },
  { code: 'ch', en: 'Switzerland', ar: 'سويسرا' },
  { code: 'es', en: 'Spain', ar: 'إسبانيا' },
  { code: 'it', en: 'Italy', ar: 'إيطاليا' },
  { code: 'de', en: 'Germany', ar: 'ألمانيا' },
  { code: 'gb', en: 'United Kingdom', ar: 'بريطانيا' },
  { code: 'us', en: 'United States', ar: 'أمريكا' },
  { code: 'ca', en: 'Canada', ar: 'كندا' },
  { code: 'tr', en: 'Türkiye', ar: 'تركيا' },
  { code: 'in', en: 'India', ar: 'الهند' },
  { code: 'kr', en: 'South Korea', ar: 'كوريا الجنوبية' },
  { code: 'jp', en: 'Japan', ar: 'اليابان' },
  { code: 'br', en: 'Brazil', ar: 'البرازيل' },
  { code: 'mx', en: 'Mexico', ar: 'المكسيك' },
  { code: 'ng', en: 'Nigeria', ar: 'نيجيريا' },
  { code: 'za', en: 'South Africa', ar: 'جنوب أفريقيا' },
  { code: 'au', en: 'Australia', ar: 'أستراليا' },
  { code: 'ru', en: 'Russia', ar: 'روسيا' },
  { code: 'ua', en: 'Ukraine', ar: 'أوكرانيا' },
  { code: 'cn', en: 'China', ar: 'الصين' },
];
export const countryName = (code: string, lang: string) => {
  const c = COUNTRIES.find((x) => x.code === code);
  if (!c) return code.toUpperCase();
  return lang === 'ar' ? c.ar : c.en;
};

const TZ_COUNTRY: Record<string, string> = {
  'Africa/Algiers': 'dz', 'Africa/Casablanca': 'ma', 'Africa/Tunis': 'tn',
  'Africa/Cairo': 'eg', 'Africa/Tripoli': 'ly', 'Asia/Riyadh': 'sa',
  'Asia/Dubai': 'ae', 'Asia/Qatar': 'qa', 'Asia/Kuwait': 'kw',
  'Asia/Amman': 'jo', 'Asia/Beirut': 'lb', 'Asia/Baghdad': 'iq',
  'Europe/Paris': 'fr', 'Europe/Brussels': 'be', 'Europe/Zurich': 'ch',
  'Europe/Madrid': 'es', 'Europe/Rome': 'it', 'Europe/Berlin': 'de',
  'Europe/London': 'gb', 'Europe/Istanbul': 'tr', 'Asia/Kolkata': 'in',
  'Asia/Seoul': 'kr', 'Asia/Tokyo': 'jp', 'America/Toronto': 'ca',
  'America/Mexico_City': 'mx', 'Africa/Lagos': 'ng', 'Africa/Johannesburg': 'za',
  'Australia/Sydney': 'au', 'Europe/Moscow': 'ru', 'Europe/Kyiv': 'ua', 'Asia/Shanghai': 'cn',
};
/** Guess from timezone first, then locale region; Algeria for ar-DZ etc. */
export function guessCountry(tz?: string, locale?: string): string {
  const zone = tz ?? (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '');
  if (zone && TZ_COUNTRY[zone]) return TZ_COUNTRY[zone];
  if (zone?.startsWith('America/')) return 'us';
  const loc = (locale ?? (typeof navigator !== 'undefined' ? navigator.language : '')).toLowerCase();
  const region = loc.split('-')[1];
  if (region && COUNTRIES.some((c) => c.code === region)) return region;
  if (loc.startsWith('ar')) return 'dz';
  return 'global';
}
const KEY = 'mj-profile';
export function loadProfile(): Profile | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (typeof p?.country !== 'string') return null;
    return { name: typeof p.name === 'string' ? p.name : '', country: p.country };
  } catch { return null; }
}
export function saveProfile(p: Profile): Profile {
  const clean = { name: p.name.trim().slice(0, 40), country: p.country || 'global' };
  localStorage.setItem(KEY, JSON.stringify(clean));
  window.dispatchEvent(new CustomEvent('mj-profile', { detail: clean }));
  return clean;
}
/* Recent searches (Spotify-style), newest first, deduped, capped. */
const RKEY = 'mj-recent-searches';
export function loadRecentSearches(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RKEY) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
  catch { return []; }
}
export function pushRecentSearch(q: string): string[] {
  const clean = q.trim(); if (!clean) return loadRecentSearches();
  const next = [clean, ...loadRecentSearches().filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
  localStorage.setItem(RKEY, JSON.stringify(next));
  return next;
}
export function clearRecentSearches(): string[] { localStorage.removeItem(RKEY); return []; }
