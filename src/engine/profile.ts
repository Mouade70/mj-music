// First-run profile: name + country. Local only (localStorage).
export interface Profile {
  name: string; country: string; // country: ISO code or 'global'
  /** true once the user picked a country themselves (incl. 'global');
      unset/'global' without it means "not chosen yet" -> auto-detect. */
  countrySet?: boolean;
  avatarUrl?: string;
}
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
const GLOBAL_NAME: Record<string, string> = {
  en: 'Global', ar: 'عالمي', fr: 'Mondial', de: 'Weltweit', es: 'Global',
  ru: 'Весь мир', uk: 'Весь світ', zh: '全球', ja: 'グローバル',
};
export const countryName = (code: string, lang: string) => {
  if (code === 'global') return GLOBAL_NAME[lang] || GLOBAL_NAME.en;
  const c = COUNTRIES.find((x) => x.code === code);
  if (!c) return code.toUpperCase();
  // Real localized country names for every UI language (not ar/en only).
  try {
    const name = new Intl.DisplayNames([lang], { type: 'region' }).of(code.toUpperCase());
    if (name) return name;
  } catch { /* older engine: fall through */ }
  return lang === 'ar' ? c.ar : c.en;
};

export const isCountryCode = (code: unknown): code is string =>
  typeof code === 'string' && COUNTRIES.some((c) => c.code === code.toLowerCase());
export const normalizeCountry = (code: unknown): string =>
  isCountryCode(code) ? (code as string).toLowerCase() : 'global';
/** Flag image (flagcdn) — no flag emoji anywhere in the UI.
    'global'/unknown -> null, callers show a globe icon instead.
    Any ISO 3166-1 alpha-2 code works (IP country is not limited to
    the short chosen-country list above). */
export function flagUrl(code: string, width: 40 | 80 | 160 = 40): string | null {
  const c = String(code || '').trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(c)) return null;
  // Real ISO region only ('xx'/'zz' have no flag): Intl knows them all.
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(c.toUpperCase());
    if (!name || name === c.toUpperCase() || /unknown/i.test(name)) return null;
  } catch { return null; }
  return `https://flagcdn.com/w${width}/${c}.png`;
}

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
  'Asia/Hebron': 'ps', 'Asia/Gaza': 'ps', 'Asia/Calcutta': 'in',
  'Europe/Kiev': 'ua', 'Asia/Istanbul': 'tr', 'Turkey': 'tr',
  'America/Sao_Paulo': 'br', 'America/Fortaleza': 'br', 'America/Manaus': 'br',
  'America/Vancouver': 'ca', 'America/Winnipeg': 'ca', 'America/Halifax': 'ca',
  'America/Edmonton': 'ca', 'America/Tijuana': 'mx', 'America/Monterrey': 'mx',
  'Australia/Melbourne': 'au', 'Australia/Brisbane': 'au', 'Australia/Perth': 'au',
  'Australia/Adelaide': 'au', 'Pacific/Auckland': 'global',
};
/** Region subtag of a BCP-47 locale ('ar-DZ' -> 'dz'), if we list it. */
function localeCountry(locale: string): string | null {
  const parts = locale.replace(/_/g, '-').split('-');
  // region is the 2-letter subtag after the language (skip script, e.g. zh-Hans-CN)
  for (const part of parts.slice(1)) {
    if (/^[a-zA-Z]{2}$/.test(part) && isCountryCode(part) && part.toLowerCase() !== 'global')
      return part.toLowerCase();
    if (/^[a-zA-Z]{4}$/.test(part)) continue; // script subtag
    break;
  }
  return null;
}
/** Auto country: timezone first (where the device is), then the
    browser locale region(s), then language fallbacks. */
export function guessCountry(tz?: string, locale?: string): string {
  const zone = tz ?? (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '');
  if (zone && TZ_COUNTRY[zone]) return TZ_COUNTRY[zone];
  const locales = locale !== undefined ? [locale]
    : (typeof navigator !== 'undefined' ? [...(navigator.languages || []), navigator.language] : []);
  for (const loc of locales) {
    if (!loc) continue;
    const region = localeCountry(loc);
    if (region) return region;
  }
  if (zone?.startsWith('America/')) return 'us';
  if (locales.some((l) => l?.toLowerCase().startsWith('ar'))) return 'dz';
  return 'global';
}
/** Country code from the visitor IP (free, no key): country.is, then
    ipapi.co, then ipwho.is. Only the country code is read; the IP
    itself is never stored. ANY ISO alpha-2 code is accepted — the
    old version rejected countries outside the short chosen-country
    list, so most of the world recorded as 'global'/blank in Admin.
    Falls back to the timezone/locale guess when every endpoint is
    offline/blocked; '' when even that has no answer (callers must
    treat '' as unknown and never overwrite a stored code with it). */
export async function detectIpCountryCode(
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const endpoints: [string, (d: any) => unknown][] = [
    ['https://api.country.is/', (d) => d?.country],
    ['https://ipapi.co/json/', (d) => d?.country_code],
    ['https://ipwho.is/', (d) => (d?.success === false ? null : d?.country_code)],
  ];
  for (const [url, pick] of endpoints) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetchFn(url, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
      if (!res.ok) continue;
      const code = pick(await res.json());
      if (typeof code === 'string' && /^[a-zA-Z]{2}$/.test(code.trim()))
        return code.trim().toLowerCase();
    } catch { /* try next / fall through to timezone guess */ }
  }
  const guess = guessCountry();
  return guess === 'global' ? '' : guess;
}
/** Chosen-country auto-detect for the signup form: same IP lookup,
    but only codes the country picker can actually show; anything
    else falls back to the timezone/locale guess. */
export async function detectCountryByIp(
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const code = await detectIpCountryCode(fetchFn);
  return code && isCountryCode(code) ? code : guessCountry();
}
const KEY = 'mj-profile';
function readStored(): Profile | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return null;
    return {
      name: typeof p.name === 'string' ? p.name : '',
      country: normalizeCountry(p.country),
      countrySet: p.countrySet === true,
      avatarUrl: typeof p.avatarUrl === 'string' && /^https:\/\//.test(p.avatarUrl) ? p.avatarUrl : undefined,
    };
  } catch { return null; }
}
export function loadProfile(): Profile | null {
  const p = readStored();
  if (!p) return null;
  // Country never chosen (missing/invalid, or a legacy 'global' default
  // with no explicit pick): detect it. An explicit 'global' stays.
  if (!p.countrySet && p.country === 'global')
    return { ...p, country: guessCountry() };
  return p;
}
export function saveProfile(p: Profile): Profile {
  const prev = readStored();
  const country = normalizeCountry(p.country);
  const countrySet = p.countrySet
    ?? (country !== 'global' ? true
      : prev && prev.country === country ? prev.countrySet : undefined);
  const clean: Profile = {
    name: p.name.trim().slice(0, 80), country,
    ...(countrySet ? { countrySet: true } : {}),
    ...(p.avatarUrl && /^https:\/\//.test(p.avatarUrl) ? { avatarUrl: p.avatarUrl } : prev?.avatarUrl ? { avatarUrl: prev.avatarUrl } : {}),
  };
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
