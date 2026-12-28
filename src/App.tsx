import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { GlassSurface } from './Glass';
import { T, type Lang, type Strings } from './i18n';
import type { Track, Album, Artist, Quality } from './types';
import { fmtTime } from './types';
import { searchSongs, searchAlbums, searchArtists, getArtist, getAlbum, getPlaylistTracks, mapSong, mapAlbum, mapArtist, dedupe } from './engine/saavn';
import { fetchLyrics, lyricIndexAt, type LyricLine } from './engine/lyrics';
import { enrichArtwork } from './engine/artwork';
import { madeForYou } from './engine/recommend';
import { detectAndParse, fetchPlaylistFromUrl, type ImportedList } from './engine/importer';
import { exportCSV, exportJSON, exportM3U8, downloadText } from './engine/mirror';
import { createTuneMyMusicLink, createTuneMyMusicLiked } from './engine/tunemymusic';
import { countryChartTracks } from './engine/global';
import { downloadTrack, listDownloads, deleteDownload, downloadsSize } from './engine/downloads';
import { searchAll, searchSuggestions } from './engine/search';
import { COUNTRIES, countryName, guessCountry, loadProfile, saveProfile, loadRecentSearches, pushRecentSearch, clearRecentSearches, type Profile } from './engine/profile';
import { matchItems } from './engine/match';
import { applyFilters, facetCounts, sortTracks, type ExplicitFilter, type SortKey } from './engine/filters';
import { usePlayer, useCurrent, audio } from './store';
import { BrandIcon, type ServiceId } from './brands';
import { Spinner, LottieView } from './components/anim';
import { TuneMyMusicWizard } from './components/Wizard';
import { LegalPage, LegalLinks } from './components/Legal';
import { AccountPanel } from './components/Account';
import { captureOAuthRedirect, fetchAppConfig } from './engine/supabase';
import { db, logEvent, type Playlist } from './db';

type Route =
  | { name: 'listen' } | { name: 'browse' } | { name: 'radio' } | { name: 'library' }
  | { name: 'search'; q?: string } | { name: 'artist'; id: string } | { name: 'album'; id: string }
  | { name: 'playlist'; id: number } | { name: 'favorites' } | { name: 'history' }
  | { name: 'downloads' } | { name: 'settings' } | { name: 'import' } | { name: 'shelf'; title: string; tracks: Track[] }
  | { name: 'legal'; doc: 'terms' | 'privacy' };

const useLive = <T,>(fn: () => Promise<T>, deps: unknown[]) => {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { let on = true; setErr(false); setData(null);
    fn().then((d) => on && setData(d)).catch(() => on && setErr(true));
    return () => { on = false; }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, err };
};
type Ctx = { t: Strings; lang: Lang; go: (r: Route) => void; openMenu: (t: Track) => void; profile: Profile | null; setProfile: (p: Profile) => void };


const isTabRoute = (r: Route) => ['listen', 'browse', 'radio', 'library'].includes(r.name);
const homeLabel = (lang: Lang) => (lang === 'ar' ? 'الرئيسية' : 'Home');
const newLabel = (lang: Lang) => (lang === 'ar' ? 'جديد' : 'New');
const SHELF_AR: Record<string, string> = { 'Trending now': 'رائج الآن', 'Popular right now': 'الأكثر شعبية الآن', 'Chart toppers': 'متصدرو القوائم', 'Daily Mix': 'مزيج يومي', 'More like your favorites': 'يشبه مفضلاتك', 'Discover Weekly': 'اكتشاف الأسبوع' };
const shelfTitle = (title: string, lang: Lang) => (lang === 'ar' ? SHELF_AR[title] || title : title);


export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'listen' });
  const [stack, setStack] = useState<Route[]>([]);
  const [lang, setLang] = useState<Lang>((localStorage.getItem('mj-lang') as Lang) || 'en');
  const [theme, setTheme] = useState(localStorage.getItem('mj-theme') || 'light');
  const [nowOpen, setNowOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [minimized, setMinimized] = useState(false);
  const prevTab = useRef<Route>({ name: 'listen' });
  const searchInput = useRef<HTMLInputElement>(null);
  const [menuTrack, setMenuTrack] = useState<Track | null>(null);
  const [profile, setProfileState] = useState<Profile | null>(() => loadProfile());
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    captureOAuthRedirect();
    void fetchAppConfig().then((c) => setAnnouncement(c?.announcement || '')).catch(() => {});
  }, []);
  const setProfile = useCallback((p: Profile) => setProfileState(saveProfile(p)), []);
  const t = T[lang];
  const current = useCurrent();
  const error = usePlayer((s) => s.error);
  const clearError = usePlayer((s) => s.clearError);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; localStorage.setItem('mj-lang', lang); }, [lang]);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('mj-theme', theme);
    document.querySelectorAll('meta[name=theme-color]').forEach((m) => m.setAttribute('content', '#000000')); }, [theme]);
  useEffect(() => { if (error) { const id = setTimeout(clearError, 4000); return () => clearTimeout(id); } }, [error, clearError]);
  // Account connect was removed — erase anything it stored in this browser.
  useEffect(() => {
    localStorage.removeItem('mj-player-layout');
    for (const k of Object.keys(localStorage)) if (k.startsWith('mj-connect-')) localStorage.removeItem(k);
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('mj-connect-')) sessionStorage.removeItem(k);
  }, []);
  const go = useCallback((r: Route) => { setStack((s) => [...s, route]); setRoute(r); window.scrollTo(0, 0); }, [route]);
  const tab = (r: Route) => { setStack([]); setRoute(r); setMinimized(false); window.scrollTo(0, 0); };
  const searching = route.name === 'search';
  useEffect(() => { if (route.name === 'search' && route.q) setSearchQ(route.q); }, [route]);
  const openSearch = () => {
    if (!searching) prevTab.current = isTabRoute(route) ? route : { name: 'listen' };
    setStack([]); setRoute({ name: 'search' }); setMinimized(false);
    setTimeout(() => searchInput.current?.focus(), 380);
  };
  const closeSearch = () => tab(prevTab.current);
  // iOS 26 tab-bar minimize: scroll down collapses the dock to one row,
  // scroll up (or back to top) expands it again.
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY; const d = y - last; last = y;
      if (searching) return;
      if (y < 60) setMinimized(false);
      else if (d > 8 && y > 160) setMinimized(true);
      else if (d < -8) setMinimized(false);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [searching]);
  const back = () => { const prev = stack[stack.length - 1]; setStack(stack.slice(0, -1)); setRoute(prev || { name: 'listen' }); };
  const ctx: Ctx = { t, lang, go, openMenu: setMenuTrack, profile, setProfile };
  const tabs = [
    { name: 'listen' as const, icon: 'home', iconFill: 'homeFill', label: homeLabel(lang) },
    { name: 'browse' as const, icon: 'grid', iconFill: 'gridFill', label: newLabel(lang) },
    { name: 'radio' as const, icon: 'radio', iconFill: 'radioFill', label: t.radio },
    { name: 'library' as const, icon: 'stack', iconFill: 'stackFill', label: t.library },
  ];
  const isTab = isTabRoute(route) || searching;
  const activeTab = Math.max(0, tabs.findIndex((x) => x.name ===
    (searching ? prevTab.current.name : route.name)));
  return (
    <div className="app notranslate" translate="no">
      <a className="skip-link" href="#main-content">{t.skipToContent}</a>
      <aside className="sidebar">
        <div className="brand notranslate" translate="no"><span className="brand-mark">MJ</span><span className="brand-name">MJ Music</span></div>
        <button type="button" className="searchbox side-search" onClick={openSearch} aria-label={t.search}>
          <Icon name="search" size={16} /><span>{t.search}</span>
        </button>
        <nav className="side-nav">
          {tabs.map((x) => (
            <button key={x.name} aria-current={route.name === x.name ? 'page' : undefined} className={route.name === x.name ? 'nav-item active' : 'nav-item'} onClick={() => tab({ name: x.name })}>
              <Icon name={route.name === x.name ? x.iconFill : x.icon} size={20} />{x.label}
            </button>
          ))}
          <button aria-current={searching ? 'page' : undefined} className={searching ? 'nav-item active' : 'nav-item'} onClick={openSearch}>
            <Icon name="search" size={20} />{t.search}
          </button>
        </nav>
      </aside>
      <main className="main" id="main-content" tabIndex={-1}>
        {announcement && <p className="announcement" role="status">{announcement}</p>}
        {!isTab && <button className="icon-btn back-btn" onClick={back} aria-label={t.back}><Icon name="back" size={20} className="rtl-flip" /></button>}
        {route.name === 'listen' && <ListenNow {...ctx} />}
        {route.name === 'browse' && <Browse {...ctx} />}
        {route.name === 'radio' && <RadioView {...ctx} />}
        {route.name === 'library' && <Library {...ctx} />}
        {route.name === 'search' && <SearchView {...ctx} q={searchQ} setQ={setSearchQ} />}
        {route.name === 'artist' && <ArtistView {...ctx} id={route.id} />}
        {route.name === 'album' && <AlbumView {...ctx} id={route.id} />}
        {route.name === 'playlist' && <PlaylistView {...ctx} id={route.id} />}
        {route.name === 'favorites' && <CollectionView {...ctx} kind="favorites" />}
        {route.name === 'history' && <CollectionView {...ctx} kind="history" />}
        {route.name === 'downloads' && <DownloadsView {...ctx} />}
        {route.name === 'settings' && <SettingsView {...ctx} theme={theme} setTheme={setTheme} lang={lang} setLang={setLang} />}
        {route.name === 'import' && <ImportView {...ctx} />}
        {route.name === 'legal' && <LegalPage lang={lang} doc={route.doc} />}
        {route.name === 'shelf' && <ShelfPage {...ctx} title={route.title} tracks={route.tracks} />}
      </main>
      {error && <div className="toast" role="alert">{t.error}</div>}
      {!nowOpen && <div className={`dock ${minimized && !searching ? 'minimized' : ''} ${searching ? 'searching' : ''} ${current ? 'has-mini' : ''}`}>
        {current && <MiniPlayer onOpen={() => setNowOpen(true)} />}
        <div className="tabrow">
          <GlassSurface as="nav" className="tabbar" contentClassName="tabbar-content" aria-label="Main">
            <span className="tab-lens" aria-hidden="true"
              style={{ transform: `translateX(${(lang === 'ar' ? -1 : 1) * activeTab * 100}%)` }} />
            {tabs.map((x, i) => (
              <button key={x.name} aria-current={i === activeTab && !searching ? 'page' : undefined}
                className={`tab ${i === activeTab ? 'active' : ''} ${i === activeTab ? 'tab-current' : ''}`}
                onClick={() => {
                  if (searching) return closeSearch();
                  if (minimized) return setMinimized(false);
                  tab({ name: x.name });
                }}>
                <Icon name={i === activeTab ? x.iconFill : x.icon} size={24} /><span>{x.label}</span>
              </button>
            ))}
          </GlassSurface>
          <div className="search-morph">
            {searching ? (
              <div className="search-field">
                <Icon name="search" size={20} />
                <input ref={searchInput} value={searchQ} type="search" enterKeyHint="search"
                  onChange={(e) => setSearchQ(e.target.value)} placeholder={t.search}
                  aria-label={t.search} />
                {searchQ
                  ? <button className="search-clear" aria-label={t.clearSearch}
                      onClick={() => { setSearchQ(''); searchInput.current?.focus(); }}>
                      <Icon name="x" size={13} /></button>
                  : <button className="search-cancel" onClick={closeSearch}>{t.cancel}</button>}
              </div>
            ) : (
              <button className="search-circle" aria-label={t.search} onClick={openSearch}>
                <Icon name="search" size={24} />
              </button>
            )}
          </div>
        </div>
      </div>}
      {nowOpen && current && <NowPlaying t={t} go={go} close={() => setNowOpen(false)} openMenu={setMenuTrack} />}
      {!profile && <Onboarding t={t} lang={lang} setLang={setLang} onDone={setProfile} />}
      {menuTrack && <TrackMenu t={t} track={menuTrack} go={go} close={() => setMenuTrack(null)} />}
    </div>
  );
}

/* ---------- shared ---------- */
function PageHeader({ ctx, title }: { ctx: Ctx; title: string }) {
  return <header className="page-head">
    <h1 className="large-title">{title}</h1>
    <button className="profile-btn" aria-label={ctx.t.settings}
      onClick={() => ctx.go({ name: 'settings' })}>{(ctx.profile?.name || 'MJ').slice(0, 2).toUpperCase()}</button>
  </header>;
}
function Cover({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return src && !bad
    ? <img className={className} src={src} alt={alt} loading="lazy" onError={() => setBad(true)} />
    : <span className={`${className} cover-empty`}><Icon name="disc" size={28} /></span>;
}
function Section({ title, children, onSeeAll, t }: { title: string; children: React.ReactNode; onSeeAll?: () => void; t?: Strings }) {
  return <section className="section"><div className="section-head"><h2>{title}</h2>
    {onSeeAll && <button className="see-all" onClick={onSeeAll}>{t?.seeAll}<Icon name="chevR" size={14} className="rtl-flip" /></button>}
  </div>{children}</section>;
}
function TrackCard({ track, list }: { track: Track; list: Track[] }) {
  const play = usePlayer((s) => s.playTrack);
  return <button className="card" onClick={() => play(track, list)}>
    <Cover src={track.cover} alt={track.title} className="card-art" />
    <span className="card-title">{track.title}</span><span className="card-sub">{track.artist}</span>
  </button>;
}
function Shelf({ tracks }: { tracks: Track[]; ctx: Ctx }) {
  if (!tracks.length) return <div className="shelf">{[1,2,3,4].map((i) => <div key={i} className="card skeleton" />)}</div>;
  return <div className="shelf">{tracks.map((tr) => <TrackCard key={tr.id} track={tr} list={tracks} />)}</div>;
}
// Track.explicit is becoming a tri-state ('explicit' | 'clean' | 'unknown');
// read it through unknown so this compiles before and after that change.
const isExplicit = (tr: Track) => {
  const v = tr.explicit as unknown;
  return v === 'explicit' || v === true;
};
function Rows({ tracks, ctx, numbered }: { tracks: Track[]; ctx: Ctx; numbered?: boolean }) {
  const play = usePlayer((s) => s.playTrack);
  const current = useCurrent(); const playing = usePlayer((s) => s.playing);
  return <div className="rows">{tracks.map((tr, i) => (
    <div key={tr.id + i} className={`row ${current?.id === tr.id ? 'playing' : ''}`}>
      <button type="button" className="row-hit" onClick={() => play(tr, tracks)}
        aria-current={current?.id === tr.id ? 'true' : undefined}
        aria-label={`${ctx.t.playSong}: ${tr.title} — ${tr.artist}${isExplicit(tr) ? ` (${ctx.t.explicit})` : ''}`}>
        {numbered && <span className="row-num" aria-hidden="true">{i + 1}</span>}
        <Cover src={tr.cover} alt="" className="row-art" />
        <span className="row-main"><span className="row-title">{tr.title}
          {isExplicit(tr) && <span className="explicit" aria-hidden="true">E</span>}</span>
          <span className="row-sub">{tr.artist}{tr.album ? ` · ${tr.album}` : ''}</span></span>
        {current?.id === tr.id && playing && <span className="eq" aria-hidden="true"><i /><i /><i /></span>}
      </button>
      <span className="row-end">{fmtTime(tr.duration)}
        <button type="button" className="icon-btn small" aria-label={`${ctx.t.more}: ${tr.title}`}
          onClick={() => ctx.openMenu(tr)}>
          <Icon name="dots" size={18} /></button></span>
    </div>))}</div>;
}
function AlbumShelf({ albums, ctx }: { albums: Album[]; ctx: Ctx }) {
  if (!albums.length) return <div className="shelf">{[1,2,3,4].map((i) => <div key={i} className="card skeleton" />)}</div>;
  return <div className="shelf">{albums.map((a) => (
    <button key={a.id} className="card" onClick={() => ctx.go({ name: 'album', id: a.id })}>
      <Cover src={a.cover} alt={a.name} className="card-art" />
      <span className="card-title">{a.name}</span><span className="card-sub">{a.artist}</span>
    </button>))}</div>;
}
function ArtistShelf({ artists, ctx }: { artists: Artist[]; ctx: Ctx }) {
  if (!artists.length) return <div className="shelf">{[1,2,3,4].map((i) => <div key={i} className="card skeleton" />)}</div>;
  return <div className="shelf">{artists.map((a) => (
    <button key={a.id} className="card artist-card" onClick={() => ctx.go({ name: 'artist', id: a.id })}>
      <Cover src={a.cover} alt={a.name} className="card-art round" />
      <span className="card-title center">{a.name}</span>
    </button>))}</div>;
}
// Home chart = real global chart (iTunes US/FR + Deezer world) matched to
// full streams; see engine/global.ts. No hardcoded/Bollywood defaults.


/* ---------- First-run onboarding ---------- */
function Onboarding({ t, lang, setLang, onDone }: { t: Strings; lang: Lang; setLang: (l: Lang) => void; onDone: (p: Profile) => void }) {
  const [name, setName] = useState('');
  const [country, setCountry] = useState(() => guessCountry());
  const [filter, setFilter] = useState('');
  const list = COUNTRIES.filter((c) => !filter ||
    c.en.toLowerCase().includes(filter.toLowerCase()) || c.ar.includes(filter));
  return <div className="onboard" role="dialog" aria-modal="true" aria-label={t.welcome}>
    <div className="onboard-card">
      <div className="onboard-mark" aria-hidden="true">MJ</div>
      <h1>{t.welcome}</h1>
      <p className="onboard-sub">{t.welcomeSub}</p>
      <div className="segmented onboard-lang">
        <button aria-pressed={lang === 'ar'} className={lang === 'ar' ? 'active' : ''} onClick={() => setLang('ar')}>العربية</button>
        <button aria-pressed={lang === 'en'} className={lang === 'en' ? 'active' : ''} onClick={() => setLang('en')}>English</button>
      </div>
      <label className="onboard-label">{t.yourName}
        <input className="onboard-input" value={name} maxLength={40} autoComplete="name"
          placeholder={lang === 'ar' ? 'مثال: معاذ' : 'e.g. Mouade'}
          onChange={(e) => setName(e.target.value)} /></label>
      <label className="onboard-label">{t.country}
        <input className="onboard-input" value={filter} placeholder={t.search}
          onChange={(e) => setFilter(e.target.value)} aria-label={t.search} /></label>
      <div className="onboard-countries" role="listbox" aria-label={t.country} ref={(el) => { el?.querySelector('.onboard-country.active')?.scrollIntoView({ block: 'center' }); }}>
        {list.map((c) => (
          <button key={c.code} role="option" aria-selected={country === c.code}
            className={`onboard-country ${country === c.code ? 'active' : ''}`}
            onClick={() => setCountry(c.code)}>
            <span>{lang === 'ar' ? c.ar : c.en}</span>
            {country === c.code && <Icon name="check" size={18} />}
          </button>))}
      </div>
      <button className="btn btn-primary onboard-go" onClick={() => onDone({ name, country })}>{t.getStarted}</button>
      <button className="onboard-skip" onClick={() => onDone({ name: '', country })}>{t.skip}</button>
    </div>
  </div>;
}

/* ---------- Listen Now ---------- */
function ListenNow(ctx: Ctx) {
  const { t } = ctx;
  const country = ctx.profile?.country || 'global';
  const chart = useLive(() => countryChartTracks(country, 20).catch(async () => {
    const f = await (await fetch('/data/fallback.json')).json();
    const rows = dedupe((f.chart || []).map(mapSong).filter(Boolean) as Track[]);
    // Offline snapshot is Hindi-heavy; keep it last-resort and deprioritised.
    return [...rows.filter((tr) => tr.language !== 'hindi'), ...rows.filter((tr) => tr.language === 'hindi')];
  }), [country]);
  const made = useLive(() => madeForYou(), []);
  const recent = useLive(async () => (await db.history.orderBy('at').reverse().limit(12).toArray()).map((r) => r.track), []);
  const albums = useLive(() => searchAlbums('new album 2026', 14).catch(async () =>
    ((await (await fetch('/data/fallback.json')).json()).albums || []).map(mapAlbum)), []);
  const artists = useLive(async () => {
    const junk = /publishing|universal|\bobo\b|\binc\.?\b|records|entertainment/i;
    const fromChart = [...new Map((chart.data || []).map((tr) => [tr.artist.split(',')[0].trim().toLowerCase(), tr])).values()]
      .filter((tr) => !junk.test(tr.artist))
      .map((tr) => ({ id: tr.artistId || tr.artist, name: tr.artist.split(',')[0], cover: tr.cover }));
    if (fromChart.length >= 4) return fromChart.slice(0, 12);
    const found = await searchArtists(chart.data?.[0]?.artist || 'Imagine Dragons', 12).catch(async () =>
      ((await (await fetch('/data/fallback.json')).json()).artists || []).map(mapArtist));
    const seen = new Set<string>();
    return found.filter((x: Artist) => { const k = x.name.toLowerCase(); if (junk.test(x.name) || seen.has(k)) return false; seen.add(k); return true; });
  }, [chart.data]);
  const hero = chart.data?.[0];
  const play = usePlayer((s) => s.playTrack);
  const hour = new Date().getHours();
  const greet = hour < 12 ? t.goodMorning : hour < 18 ? t.goodAfternoon : t.goodEvening;
  return <div className="page">
    <PageHeader ctx={ctx} title={homeLabel(ctx.lang)} />
    {ctx.profile?.name && <p className="greeting">{greet}, {ctx.profile.name}</p>}
    <Section title={t.topPicks} t={t}>
      {!hero && <div className="shelf"><div className="pick-card skeleton" aria-hidden="true" /></div>}
      {hero && <div className="shelf pick-shelf">{(chart.data || []).slice(0, 6).map((tr) => (
        <button key={tr.id} className="pick-card" onClick={() => play(tr, chart.data || [tr])}>
          <Cover src={tr.cover} alt={tr.title} className="pick-art" />
          <span className="pick-meta"><span className="pick-kicker">{t.topCharts}</span>
            <span className="pick-title">{tr.title}</span>
            <span className="pick-sub">{tr.artist}</span></span>
        </button>))}</div>}
    </Section>
    {(made.data || []).map((shelf) => shelf.tracks.length > 0 && (
      <Section key={shelf.title} title={shelf.seed ? `${t.because} ${shelf.seed}` : shelfTitle(shelf.title, ctx.lang)} t={t}
        onSeeAll={() => ctx.go({ name: 'shelf', title: shelf.title, tracks: shelf.tracks })}>
        <Shelf tracks={shelf.tracks} ctx={ctx} /></Section>
    ))}
    {recent.data && recent.data.length > 0 && (
      <Section title={t.recently} t={t}><Shelf tracks={recent.data} ctx={ctx} /></Section>)}
    <Section title={`${t.topIn} ${countryName(country, ctx.lang)}`} t={t}
      onSeeAll={chart.data ? () => ctx.go({ name: 'shelf', title: t.topCharts, tracks: chart.data! }) : undefined}>
      {chart.data?.length
        ? <Rows tracks={chart.data.slice(0, 8)} ctx={ctx} numbered />
        : <div className="rows">{[1,2,3,4,5].map((i) => <div key={i} className="row skeleton" />)}</div>}</Section>
    <Section title={t.newReleases} t={t}><AlbumShelf albums={albums.data || []} ctx={ctx} /></Section>
    <Section title={t.popularArtists} t={t}><ArtistShelf artists={artists.data || []} ctx={ctx} /></Section>
  </div>;
}

/* ---------- Browse ---------- */
const GENRES = ['Pop', 'Rock', 'Hip-Hop', 'R&B', 'Electronic', 'Arabic', 'Jazz', 'Classical', 'Latin', 'K-Pop', 'Indie', 'Bollywood'];
const MOODS = ['Chill', 'Workout', 'Focus', 'Party', 'Romance', 'Sleep', 'Drive', 'Acoustic'];
const BROWSE_COUNTRIES = ['global', 'dz', 'fr', 'us', 'gb', 'in', 'eg', 'ma', 'sa', 'tr', 'kr'];
function Browse(ctx: Ctx) {
  const { t } = ctx;
  const [country, setCountry] = useState(ctx.profile?.country || 'global');
  const chart = useLive(() => countryChartTracks(country, 20), [country]);
  const albums = useLive(() => searchAlbums('new album 2026', 14), []);
  return <div className="page">
    <PageHeader ctx={ctx} title={newLabel(ctx.lang)} />
    <Section title={t.newReleases} t={t}><AlbumShelf albums={albums.data || []} ctx={ctx} /></Section>
    <Section title={t.genres} t={t}><div className="grid">
      {GENRES.map((g) => <button key={g} className="tile" onClick={() => ctx.go({ name: 'search', q: `${g} hits` })}>{g}</button>)}
    </div></Section>
    <Section title={t.moods} t={t}><div className="chip-row">
      {MOODS.map((m) => <button key={m} className="chip" onClick={() => ctx.go({ name: 'search', q: `${m} playlist` })}>{m}</button>)}
    </div></Section>
    <Section title={t.topCharts} t={t}>
      <div className="chip-row">{BROWSE_COUNTRIES.map((c) => (
        <button key={c} aria-pressed={country === c} className={`chip ${country === c ? 'active' : ''}`} onClick={() => setCountry(c)}>{countryName(c, ctx.lang)}</button>))}</div>
      <Rows tracks={(chart.data || []).slice(0, 10)} ctx={ctx} numbered />
    </Section>
  </div>;
}

/* ---------- Radio ---------- */
function RadioView(ctx: Ctx) {
  const { t } = ctx;
  const recent = useLive(async () => (await db.history.orderBy('at').reverse().limit(1).toArray())[0]?.track, []);
  const stations = useLive(() => Promise.all(['Pop', 'Rock', 'Arabic', 'Chill'].map(async (g) => ({
    name: `${g} ${t.radio}`, tracks: await searchSongs(`${g} radio hits`, 12),
  }))), []);
  const startRadio = usePlayer((s) => s.startRadio);
  const play = usePlayer((s) => s.playTracks);
  return <div className="page">
    <PageHeader ctx={ctx} title={t.radio} />
    {recent.data && <button className="hero station" onClick={() => void startRadio(recent.data!)}>
      <Cover src={recent.data.cover} alt="" className="hero-art" />
      <span className="hero-meta"><span className="hero-kicker">{t.yourStation}</span>
        <span className="hero-title">{recent.data.artist}</span>
        <span className="hero-sub">{recent.data.title}</span></span>
    </button>}
    <Section title={t.stations} t={t}><div className="grid">
      {(stations.data || []).map((s) => (
        <button key={s.name} className="tile station-tile" onClick={() => play(s.tracks, 0, true)}>
          {s.tracks[0] && <Cover src={s.tracks[0].cover} alt="" className="tile-art" />}{s.name}
        </button>))}
    </div></Section>
  </div>;
}

/* ---------- Search ---------- */
function SearchView(ctx: Ctx & { q: string; setQ: (v: string) => void }) {
  const { t, q, setQ } = ctx;
  const [deb, setDeb] = useState(q);
  useEffect(() => { const id = setTimeout(() => setDeb(q.trim()), 350); return () => clearTimeout(id); }, [q]);
  useEffect(() => { if (deb) logEvent('search', undefined, deb); }, [deb]);
  const [genre,setGenre]=useState(''); const [explicit,setExplicit]=useState<ExplicitFilter>('all'); const [sort,setSort]=useState<SortKey>('relevance');
  const [retryKey,setRetryKey]=useState(0);
  const [cat,setCat]=useState<'all'|'songs'|'artists'|'albums'|'playlists'>('all');
  const [recent,setRecent]=useState<string[]>(() => loadRecentSearches());
  // Instant suggestions while typing (Spotify instant search), light fetch.
  const [sugg,setSugg]=useState<string[]>([]);
  useEffect(() => {
    const v=q.trim(); if (v.length<2 || v===deb) { setSugg([]); return; }
    let on=true; const id=setTimeout(() => { void searchSuggestions(v).then((x)=>{ if(on) setSugg(x); }).catch(()=>{}); }, 180);
    return () => { on=false; clearTimeout(id); };
  }, [q, deb]);
  const res = useLive(async () => {
    if (!deb) return null;
    const hist = await db.history.orderBy('at').reverse().limit(30).toArray().catch(() => []);
    const boostArtists = [...new Set(hist.map((h) => h.track.artist))];
    const r=await searchAll(deb, { boostArtists });
    return {...r, official: await enrichArtwork(r.official)};
  }, [deb, retryKey]);
  useEffect(() => { if (deb && res.data) setRecent(pushRecentSearch(deb)); }, [deb, res.data]);
  const playTop = usePlayer((s) => s.playTrack);
  const failedSources = res.data
    ? (Object.entries(res.data.sources) as [string, string][]).filter(([, v]) => v === 'failed').map(([k]) => k)
    : [];
  const sourceName = (k: string) => ({ saavn: 'JioSaavn', audius: 'Audius', itunes: 'iTunes', deezer: 'Deezer' } as Record<string, string>)[k] || k;
  const facets = res.data ? facetCounts([...res.data.official,...res.data.more] as never, deb) : null;
  const filt = (xs: Track[]) => sortTracks(applyFilters(xs as never,{genres:genre?[genre]:undefined,explicit}) as never, sort) as unknown as Track[];
  const browseQ = useLive(() => countryChartTracks(ctx.profile?.country || 'global', 10).catch(() => [] as Track[]), [ctx.profile?.country]);
  return <div className="page">
    <PageHeader ctx={ctx} title={t.search} />
    {/* desktop only — on iPhone the morphing glass field in the dock is the input */}
    <div className="searchbox big search-top"><Icon name="search" size={18} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.searchPh} aria-label={t.search} />
      {q && <button className="icon-btn small" onClick={() => setQ('')} aria-label={t.clearSearch}><Icon name="x" size={16} /></button>}
    </div>
    {!deb && <>
      {recent.length > 0 && <Section title={t.recentSearches} t={t}>
        <div className="chip-row">
          {recent.map((r) => <button key={r} className="chip" onClick={() => setQ(r)}>{r}</button>)}
          <button className="chip" onClick={() => setRecent(clearRecentSearches())}>{t.clearAll}</button>
        </div></Section>}
      {(browseQ.data?.length ?? 0) > 0 && <Section title={t.trending} t={t}>
        <div className="chip-row">{(browseQ.data || []).slice(0, 8).map((tr) => (
          <button key={tr.id} className="chip" onClick={() => setQ(`${tr.title} ${tr.artist}`)}>{tr.title}</button>))}</div>
      </Section>}
      <div className="chip-row">{GENRES.slice(0, 8).map((g) => (
        <button key={g} className="chip" onClick={() => setQ(`${g} hits`)}>{g}</button>))}</div>
      <Section title={`${t.topIn} ${countryName(ctx.profile?.country || 'global', ctx.lang)}`} t={t}><Rows tracks={browseQ.data || []} ctx={ctx} numbered /></Section>
    </>}
    {sugg.length > 0 && <div className="sugg-list" role="listbox" aria-label={t.search}>
      {sugg.map((x) => <button key={x} className="sugg-row" onClick={() => { setQ(x.split(' — ')[0]); setSugg([]); }}>
        <Icon name="search" size={16} /><span>{x}</span></button>)}
    </div>}
    {deb && res.data && <>
      <div className="chip-row cat-row" role="tablist" aria-label={t.search}>
        {([['all',t.all],['songs',t.songs],['artists',t.artists],['albums',t.albums],['playlists',t.playlists]] as const).map(([v,l]) => (
          <button key={v} role="tab" aria-selected={cat===v} className={'chip'+(cat===v?' active':'')} onClick={() => setCat(v)}>{l}</button>))}
      </div>
      {cat==='all' && res.data.topResult && <Section title={t.topResult} t={t}>
        {res.data.topResult.kind==='artist' ? (
          <button className="top-result" onClick={() => ctx.go({ name: 'artist', id: (res.data!.topResult as {artist:{id:string}}).artist.id })}>
            <Cover src={res.data.topResult.artist.cover} alt="" className="top-art round" />
            <span className="top-main"><span className="top-name">{res.data.topResult.artist.name}</span>
            <span className="top-kind">{t.artists}</span></span>
          </button>) : (
          <button className="top-result" onClick={() => playTop(res.data!.topResult!.kind==='song' ? res.data!.topResult!.track : res.data!.official[0], res.data!.tracks)}>
            <Cover src={res.data.topResult.track.cover} alt="" className="top-art" />
            <span className="top-main"><span className="top-name">{res.data.topResult.track.title}</span>
            <span className="top-kind">{t.songs} · {res.data.topResult.track.artist}</span></span>
            <span className="top-play"><Icon name="play" size={20} /></span>
          </button>)}
      </Section>}
      {(cat==='all'||cat==='artists') && res.data.artists.length > 0 && <Section title={t.artists} t={t}><ArtistShelf artists={res.data.artists} ctx={ctx} /></Section>}
      {facets && <div className="chip-row">
      <button aria-pressed={!genre} className={'chip'+(!genre?' active':'')} onClick={()=>setGenre('')}>All</button>
      {facets.genres.slice(0,8).map(({value:g,count:n})=><button key={g} aria-pressed={genre===g} className={'chip'+(genre===g?' active':'')} onClick={()=>setGenre(genre===g?'':g)}>{g} {n}</button>)}
      <button aria-pressed={explicit==='clean'} className={'chip'+(explicit==='clean'?' active':'')} onClick={()=>setExplicit(explicit==='clean'?'all':'clean')}>{t.cleanOnly}</button>
      <button aria-pressed={sort==='popularity'} className={'chip'+(sort==='popularity'?' active':'')} onClick={()=>setSort(sort==='popularity'?'relevance':'popularity')}>Popular</button>
      <button aria-pressed={sort==='newest'} className={'chip'+(sort==='newest'?' active':'')} onClick={()=>setSort(sort==='newest'?'relevance':'newest')}>Newest</button>
    </div>}
      {explicit==='clean' && <p className="filter-note">{t.cleanNote}</p>}
      {failedSources.length > 0 && failedSources.length < 4 && (
        <p className="partial-banner" role="status">
          {t.partialResults} {failedSources.map(sourceName).join(', ')}
          <button type="button" className="partial-retry" onClick={() => setRetryKey((k) => k + 1)}>{t.retry}</button>
        </p>)}
    {res.data.correctedQuery && res.data.correctedQuery.toLowerCase()!==deb.toLowerCase() && <p className="empty">{t.didYouMean}: <button className="link-btn" onClick={() => setQ(res.data!.correctedQuery!)}>{res.data.correctedQuery}</button></p>}
    {(cat==='all'||cat==='songs') && filt(res.data.official).length > 0 && <Section title={t.songs} t={t}><Rows tracks={filt(res.data.official)} ctx={ctx} /></Section>}
      {(cat==='all'||cat==='albums') && res.data.albums.length > 0 && <Section title={t.albums} t={t}><AlbumShelf albums={res.data.albums} ctx={ctx} /></Section>}
      {(cat==='all'||cat==='songs') && res.data.more.length > 0 && <Section title={t.moreResults} t={t}><Rows tracks={filt(res.data.more)} ctx={ctx} /></Section>}
      {(cat==='all'||cat==='playlists') && res.data.playlists.length > 0 && <Section title={t.playlists} t={t}>
        <div className="shelf">{res.data.playlists.map((pl) => (
          <button key={pl.id} className="card" onClick={() => void getPlaylistTracks(pl.id)
            .then((tracks) => tracks.length && ctx.go({ name: 'shelf', title: pl.name, tracks })).catch(() => {})}>
            <Cover src={pl.cover} alt={pl.name} className="card-art" />
            <span className="card-title">{pl.name}</span>
            <span className="card-sub">{pl.songCount ? `${pl.songCount} ${t.tracks}` : t.playlists}</span>
          </button>))}</div></Section>}
      {!res.data.official.length && !res.data.more.length && !res.data.albums.length && (
        failedSources.length >= 4 ? (
          <div className="empty-state" role="alert">
            <LottieView kind="empty" size={140} />
            <h2>{t.searchError}</h2>
            <button type="button" className="btn btn-primary" onClick={() => setRetryKey((k) => k + 1)}>
              {t.retry}</button>
          </div>
        ) : (
          <div className="empty-state">
            <LottieView kind="empty" size={168} label={t.noResults} />
            <h2>{t.noResults}</h2>
            <p>{t.noResultsHint}</p>
          </div>))}
    </>}
    {deb && res.err && !res.data && (
      <div className="empty-state" role="alert">
        <LottieView kind="empty" size={140} />
        <h2>{t.searchError}</h2>
        <button type="button" className="btn btn-primary" onClick={() => setRetryKey((k) => k + 1)}>
          {t.retry}</button>
      </div>)}
    {deb && !res.data && !res.err && (
      <div aria-busy="true">
        <div className="searching-row" role="status"><LottieView kind="music" size={72} label={t.searching} /><span>{t.searching}</span></div>
        <div className="rows" aria-hidden="true">{[1,2,3,4,5].map((i) => <div key={i} className="row skeleton" />)}</div>
      </div>)}
  </div>;
}

/* ---------- Library ---------- */
function Library(ctx: Ctx) {
  const { t } = ctx;
  const playlists = useLive(() => db.playlists.orderBy('createdAt').reverse().toArray(), []);
  const recent = useLive(async () => (await db.history.orderBy('at').reverse().limit(10).toArray()).map((r) => r.track), []);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const items = [
    { icon: 'heart', label: t.favorites, go: () => ctx.go({ name: 'favorites' }) },
    { icon: 'download', label: t.downloads, go: () => ctx.go({ name: 'downloads' }) },
    { icon: 'clock', label: t.history, go: () => ctx.go({ name: 'history' }) },
    { icon: 'import', label: t.importLib, go: () => ctx.go({ name: 'import' }) },
    { icon: 'sliders', label: t.settings, go: () => ctx.go({ name: 'settings' }) },
  ];
  return <div className="page">
    <PageHeader ctx={ctx} title={t.library} />
    <button className="pin-card" onClick={() => ctx.go({ name: 'favorites' })}>
      <span className="pin-icon"><Icon name="pin" size={30} /></span>
      <span className="pin-text"><span className="pin-title">{t.pinTitle}</span>
        <span className="pin-sub">{t.pinSub}</span></span>
      <Icon name="chevR" size={18} className="rtl-flip dim" />
    </button>
    <div className="rows nav-rows">{items.map((x) => (
      <button key={x.label} className="row nav-row" onClick={x.go}>
        <span className="row-icon"><Icon name={x.icon} size={20} /></span>
        <span className="row-main"><span className="row-title">{x.label}</span></span>
        <Icon name="chevR" size={16} className="rtl-flip dim" />
      </button>))}</div>
    <Section title={t.playlists} t={t}>
      <div className="shelf">
        <button className="card" onClick={() => setCreating(true)}>
          <span className="card-art cover-empty"><Icon name="plus" size={30} /></span>
          <span className="card-title">{t.newPlaylist}</span>
        </button>
        {(playlists.data || []).map((p) => (
          <button key={p.id} className="card" onClick={() => ctx.go({ name: 'playlist', id: p.id! })}>
            <Cover src={p.tracks[0]?.cover || ''} alt={p.name} className="card-art" />
            <span className="card-title">{p.name}</span>
            <span className="card-sub">{p.tracks.length} {t.tracks}</span>
          </button>))}
      </div>
    </Section>
    {recent.data && recent.data.length > 0 && <Section title={t.recently} t={t}><Shelf tracks={recent.data} ctx={ctx} /></Section>}
    <footer className="library-footer">
      <LegalLinks t={t} go={(doc) => ctx.go({ name: 'legal', doc })} />
      <p className="credits-note">{t.creditsNote}</p>
    </footer>
    {creating && <div className="sheet-backdrop" onClick={() => setCreating(false)}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={t.newPlaylist}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') setCreating(false); }}>
        <h3>{t.newPlaylist}</h3>
        <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.name} autoFocus />
        <button className="btn btn-primary" disabled={!name.trim()} onClick={async () => {
          await db.playlists.add({ name: name.trim(), createdAt: Date.now(), tracks: [] });
          setCreating(false); setName(''); location.reload();
        }}>{t.create}</button>
        <button className="btn" onClick={() => setCreating(false)}>{t.cancel}</button>
      </div></div>}
  </div>;
}

/* ---------- TuneMyMusic destination flow ---------- */
// TuneMyMusic share pages have no documented destination URL parameter and
// send no callback, so MJ records the destination the user picks HERE,
// opens the (localized) share page, and only reflects completion in MJ
// when the user taps "Done, I'm back".
const TMM_DESTINATIONS: { id: ServiceId; name: string }[] = [
  { id: 'spotify', name: 'Spotify' },
  { id: 'apple', name: 'Apple Music' },
  { id: 'youtube', name: 'YouTube Music' },
  { id: 'deezer', name: 'Deezer' },
  { id: 'tidal', name: 'TIDAL' },
  { id: 'amazon', name: 'Amazon Music' },
];
function tmmLocalizedUrl(url: string, lang: Lang) {
  return lang === 'ar' ? url.replace('tunemymusic.com/share/', 'tunemymusic.com/ar/share/') : url;
}
function TuneMyMusicPanel(ctx: Ctx & { url: string; name: string; tracks: Track[] }) {
  const { t, lang, url, name, tracks } = ctx;
  const [dest, setDest] = useState<string>(() => {
    try { return JSON.parse(localStorage.getItem('mj-tmm-last') || '{}').destination || 'spotify'; }
    catch { return 'spotify'; }
  });
  const [opened, setOpened] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const destName = TMM_DESTINATIONS.find((d) => d.id === dest)?.name || dest;
  const choose = (id: string) => {
    setDest(id); setOpened(true);
    localStorage.setItem('mj-tmm-last', JSON.stringify(
      { destination: id, url, name, at: Date.now() }));
    window.open(tmmLocalizedUrl(url, lang), '_blank', 'noopener,noreferrer');
  };
  const doneBack = async () => {
    setBusy(true);
    const plName = `${name} · ${destName}`;
    const existing = (await db.playlists.toArray()).find((x) => x.name === plName);
    if (existing) setSaved(`${t.tmmAlreadyMj} “${plName}”`);
    else {
      await db.playlists.add({ name: plName, createdAt: Date.now(), tracks });
      setSaved(`${t.tmmAddedMj} “${plName}” · ${tracks.length} ${t.tracks}`);
    }
    localStorage.setItem('mj-tmm-last', JSON.stringify(
      { destination: dest, url, name, at: Date.now(), confirmed: true }));
    setBusy(false);
  };
  return <section className="tmm-panel" role="status" aria-label="TuneMyMusic">
    <h3>{t.tmmReady}</h3>
    <p className="tmm-step"><strong>{t.tmmChooseDest}</strong> — {t.tmmStepOpen}</p>
    <div className="tmm-dests" role="radiogroup" aria-label={t.tmmChooseDest}>
      {TMM_DESTINATIONS.map((d) => (
        <button key={d.id} role="radio" aria-checked={dest === d.id}
          className={dest === d.id ? 'tmm-dest selected' : 'tmm-dest'}
          onClick={() => choose(d.id)}>
          <BrandIcon id={d.id} size={30} />
          <span dir="ltr">{d.name}</span>
          {dest === d.id && <span className="tmm-check" aria-hidden="true"><Icon name="check" size={17} /></span>}
        </button>))}
    </div>
    <p className="tmm-chosen">{opened ? `${t.tmmOpened} ${destName} · ` : ''}{t.tmmChosen} <strong dir="ltr">{destName}</strong></p>
    <p className="tmm-step">{t.tmmStepLogin}</p>
    <p className="tmm-note">{t.tmmNoCallback}</p>
    <p className="tmm-step">{t.tmmStepBack}</p>
    <div className="play-row tmm-actions">
      <button className="btn btn-primary" disabled={busy || !tracks.length} onClick={() => void doneBack()}>
        {busy ? <Spinner size={18} /> : null}{t.tmmDoneBack}</button>
      <button className="btn" onClick={() => void navigator.clipboard?.writeText(url)}>{t.tmmCopy}</button>
    </div>
    {saved && <p className="tmm-saved" role="status"><Icon name="check" size={16} />{saved}</p>}
  </section>;
}

function CollectionView(ctx: Ctx & { kind: 'favorites' | 'history' }) {
  const { t } = ctx;
  const data = useLive(async () => ctx.kind === 'favorites'
    ? (await db.favorites.orderBy('at').reverse().toArray()).map((r) => r.track)
    : (await db.history.orderBy('at').reverse().toArray()).map((r) => r.track), [ctx.kind]);
  const play = usePlayer((s) => s.playTracks);
  const tracks = data.data || [];
  const [tmm, setTmm] = useState<string | null>(null);
  const [tmmBusy, setTmmBusy] = useState(false);
  const topArtists = [...tracks.reduce((m, tr) => {
    const a = m.get(tr.artist) || { name: tr.artist, cover: tr.cover, count: 0, minutes: 0 };
    a.count += 1; a.minutes += (tr.duration || 0) / 60; m.set(tr.artist, a); return m;
  }, new Map<string, { name: string; cover: string; count: number; minutes: number }>()).values()]
    .sort((a, b) => b.count - a.count).slice(0, 6);
  const totalMinutes = Math.round(tracks.reduce((n, tr) => n + (tr.duration || 0), 0) / 60);
  return <div className="page">
    <h1 className="large-title">{ctx.kind === 'favorites' ? t.favorites : t.history}</h1>
    {ctx.kind === 'history' && tracks.length > 0 && <>
      <div className="replay-hero">
        <span className="replay-year">{new Date().getFullYear()}</span>
        <span className="replay-title">{t.replay} {new Date().getFullYear()}</span>
        <span className="replay-sub">{t.listened} {totalMinutes.toLocaleString()} {t.minutes} · {tracks.length} {t.tracks}</span>
      </div>
      <Section title={t.topArtists} t={t}><div className="shelf stat-shelf">
        {topArtists.map((a, i) => <div key={a.name} className="stat-card">
          <Cover src={a.cover} alt={a.name} className="stat-art" />
          <span className="stat-rank">{i + 1}</span>
          <span className="stat-meta"><span className="stat-name">{a.name}</span>
            <span className="stat-sub">{Math.round(a.minutes)} {t.minutes}</span></span>
        </div>)}
      </div></Section>
    </>}
    {tracks.length > 0 && <div className="play-row">
      <button className="btn btn-primary" onClick={() => play(tracks)}><Icon name="play" size={16} />{t.play}</button>
      <button className="btn" onClick={() => play(tracks, 0, true)}><Icon name="shuffle" size={16} />{t.shufflePlay}</button>
      {ctx.kind === 'favorites' && <button className="btn" disabled={tmmBusy}
        onClick={async () => { setTmmBusy(true); setTmm(null);
          try { setTmm(await createTuneMyMusicLiked(tracks)); } catch { setTmm(t.error); }
          setTmmBusy(false); }}>
        {tmmBusy ? <Spinner size={16} /> : <BrandIcon id="tunemymusic" size={20} />}{tmmBusy ? t.tmmCreating : t.tmmSend}</button>}
    </div>}
    {tmm && (tmm.startsWith('http')
      ? <TuneMyMusicPanel {...ctx} url={tmm} name={t.favorites} tracks={tracks} />
      : <p className="import-result" role="status">{tmm}</p>)}
    {tracks.length ? <Rows tracks={tracks} ctx={ctx} /> : <p className="empty">{ctx.kind === 'favorites' ? t.emptyFav : t.emptyHist}</p>}
  </div>;
}
function PlaylistView(ctx: Ctx & { id: number }) {
  const { t } = ctx;
  const [pl, setPl] = useState<Playlist | null>(null);
  const [tmm, setTmm] = useState<string | null>(null);
  const [tmmBusy, setTmmBusy] = useState(false);
  useEffect(() => { void db.playlists.get(ctx.id).then((p) => setPl(p || null)); }, [ctx.id]);
  const play = usePlayer((s) => s.playTracks);
  if (!pl) return <div className="page"><div className="skeleton hero-skel" /></div>;
  const move = async (i: number, d: number) => {
    const tracks = [...pl.tracks]; const j = i + d;
    if (j < 0 || j >= tracks.length) return;
    [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    const next = { ...pl, tracks }; setPl(next); await db.playlists.put(next);
  };
  return <div className="page">
    <div className="detail-head">
      <Cover src={pl.tracks[0]?.cover || ''} alt={pl.name} className="detail-art" />
      <div><h1 className="detail-title">{pl.name}</h1>
        <p className="detail-sub">{pl.tracks.length} {t.tracks}</p>
        <div className="play-row">
          <button className="btn btn-primary" disabled={!pl.tracks.length} onClick={() => play(pl.tracks)}><Icon name="play" size={16} />{t.play}</button>
          <button className="btn" disabled={!pl.tracks.length} onClick={() => play(pl.tracks, 0, true)}><Icon name="shuffle" size={16} />{t.shufflePlay}</button>
        </div>
        <div className="play-row export-row">
          {([['CSV', exportCSV], ['JSON', exportJSON], ['M3U8', exportM3U8]] as const).map(([label, fn]) => (
            <button key={label} className="btn btn-small" disabled={!pl.tracks.length}
              onClick={() => { const f = fn(pl.name, pl.tracks); downloadText(f.filename, f.text); }}>
              <Icon name="download" size={14} />{label}</button>
          ))}
          <button className="btn btn-small" disabled={!pl.tracks.length || tmmBusy}
            onClick={async () => {
              setTmmBusy(true); setTmm(null);
              try { setTmm(await createTuneMyMusicLink(pl.name, pl.tracks)); }
              catch { setTmm(t.error); }
              setTmmBusy(false);
            }}>
            {tmmBusy ? <Spinner size={14} /> : <BrandIcon id="tunemymusic" size={18} />}{tmmBusy ? t.tmmCreating : t.tmmSend}</button>
        </div>
        {tmm && (tmm.startsWith('http')
          ? <TuneMyMusicPanel {...ctx} url={tmm} name={pl.name} tracks={pl.tracks} />
          : <p className="import-result" role="status">{tmm}</p>)}
        </div>
    </div>
    <div className="rows">{pl.tracks.map((tr, i) => (
      <div key={tr.id + i} className="row">
        <button type="button" className="row-hit" onClick={() => play(pl.tracks, i)}
          aria-label={`${t.playSong}: ${tr.title} — ${tr.artist}`}>
          <Cover src={tr.cover} alt="" className="row-art" />
          <span className="row-main"><span className="row-title">{tr.title}
            {isExplicit(tr) && <span className="explicit" aria-hidden="true">E</span>}</span>
            <span className="row-sub">{tr.artist}</span></span>
        </button>
        <span className="row-end">
          <button className="icon-btn small" aria-label="Up" onClick={(e) => { e.stopPropagation(); void move(i, -1); }}>↑</button>
          <button className="icon-btn small" aria-label="Down" onClick={(e) => { e.stopPropagation(); void move(i, 1); }}>↓</button>
          <button className="icon-btn small" aria-label={t.remove} onClick={async (e) => { e.stopPropagation();
            const next = { ...pl, tracks: pl.tracks.filter((_, x) => x !== i) }; setPl(next); await db.playlists.put(next); }}>
            <Icon name="trash" size={16} /></button>
        </span>
      </div>))}</div>
  </div>;
}
function ArtistView(ctx: Ctx & { id: string }) {
  const { t } = ctx;
  const data = useLive(() => getArtist(ctx.id), [ctx.id]);
  const play = usePlayer((s) => s.playTracks);
  const [starred, setStarred] = useState(() => {
    try { return (JSON.parse(localStorage.getItem('mj-fav-artists') || '[]') as string[]).includes(ctx.id); }
    catch { return false; }
  });
  if (!data.data) return <div className="page"><div className="skeleton hero-skel" /></div>;
  const { artist, topSongs, topAlbums, singles, similar } = data.data;
  const latest = topAlbums[0] || singles[0];
  const toggleStar = () => {
    let list: string[] = [];
    try { list = JSON.parse(localStorage.getItem('mj-fav-artists') || '[]'); } catch { /* fresh */ }
    list = starred ? list.filter((x) => x !== ctx.id) : [...list, ctx.id];
    localStorage.setItem('mj-fav-artists', JSON.stringify(list));
    setStarred(!starred);
  };
  const shareArtist = async () => {
    const d = { title: artist.name, text: artist.name, url: location.href };
    try { if (navigator.share) await navigator.share(d); else await navigator.clipboard.writeText(location.href); } catch { /* dismissed */ }
  };
  return <div className="page artist-page">
    <Cover src={artist.cover} alt="" className="artist-bg" />
    <div className="artist-chrome">
      <span className="artist-chrome-spacer" />
      <div className="artist-chrome-pill">
        <button aria-label={t.share} onClick={() => void shareArtist()}><Icon name="share" size={19} /></button>
        <span className="artist-chrome-sep" aria-hidden="true" />
        <button aria-label={t.more} onClick={() => topSongs[0] && ctx.openMenu(topSongs[0])}><Icon name="dots" size={20} /></button>
      </div>
    </div>
    <div className="artist-hero">
      {artist.followers ? <p className="artist-chip">{artist.followers.toLocaleString()} {t.followers}</p> : null}
      <h1 className="artist-name">{artist.name}</h1>
      <div className="artist-controls">
        <button className="artist-side" aria-label={t.artistInfo}
          onClick={() => document.getElementById('artist-latest')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
          <Icon name="info" size={21} /></button>
        <button className="artist-play" aria-label={t.play} onClick={() => play(topSongs)}><Icon name="play" size={26} /></button>
        <button className={`artist-side ${starred ? 'starred' : ''}`} aria-label={t.favorite} aria-pressed={starred}
          onClick={toggleStar}><Icon name="star" size={21} /></button>
      </div>
    </div>
    {latest && <button id="artist-latest" className="artist-latest" onClick={() => ctx.go({ name: 'album', id: latest.id })}>
      <Cover src={latest.cover} alt="" className="artist-latest-art" />
      <span className="artist-latest-meta">
        <span className="artist-latest-kicker">{t.latestRelease}{latest.year ? ` · ${latest.year}` : ''}</span>
        <span className="artist-latest-title">{latest.name}</span>
        <span className="artist-latest-sub">{latest.artist}</span>
      </span>
      <span className="artist-latest-plus" aria-hidden="true"><Icon name="plus" size={20} /></span>
    </button>}
    <Section title={t.topSongs} t={t}><Rows tracks={topSongs.slice(0, 10)} ctx={ctx} numbered /></Section>
    {topAlbums.length > 0 && <Section title={t.discography} t={t}><AlbumShelf albums={topAlbums} ctx={ctx} /></Section>}
    {singles.length > 0 && <Section title={t.singles} t={t}><AlbumShelf albums={singles} ctx={ctx} /></Section>}
    {similar.length > 0 && <Section title={t.similar} t={t}><ArtistShelf artists={similar} ctx={ctx} /></Section>}
  </div>;
}
function AlbumView(ctx: Ctx & { id: string }) {
  const { t } = ctx;
  const data = useLive(() => getAlbum(ctx.id), [ctx.id]);
  const play = usePlayer((s) => s.playTracks);
  if (!data.data) return <div className="page"><div className="skeleton hero-skel" /></div>;
  const { album, songs } = data.data;
  return <div className="page">
    <div className="detail-head">
      <Cover src={album.cover} alt={album.name} className="detail-art" />
      <div><h1 className="detail-title">{album.name}</h1>
        <p className="detail-sub accent">{album.artist}</p>
        <p className="detail-sub">{[album.year, `${songs.length} ${t.tracks}`].filter(Boolean).join(' · ')}</p>
        <div className="play-row">
          <button className="btn btn-primary" onClick={() => play(songs)}><Icon name="play" size={16} />{t.play}</button>
          <button className="btn" onClick={() => play(songs, 0, true)}><Icon name="shuffle" size={16} />{t.shufflePlay}</button>
        </div></div>
    </div>
    <Rows tracks={songs} ctx={ctx} numbered />
  </div>;
}
function ShelfPage(ctx: Ctx & { title: string; tracks: Track[] }) {
  const play = usePlayer((s) => s.playTracks);
  return <div className="page"><h1 className="large-title">{ctx.title}</h1>
    <div className="play-row">
      <button className="btn btn-primary" onClick={() => play(ctx.tracks)}><Icon name="play" size={16} />{ctx.t.play}</button>
      <button className="btn" onClick={() => play(ctx.tracks, 0, true)}><Icon name="shuffle" size={16} />{ctx.t.shufflePlay}</button>
    </div>
    <Rows tracks={ctx.tracks} ctx={ctx} numbered /></div>;
}

/* ---------- Downloads / Import / Settings ---------- */
function DownloadsView(ctx: Ctx) {
  const { t } = ctx;
  const [rows, setRows] = useState<{ track: Track; size: number }[]>([]);
  const [total, setTotal] = useState(0);
  const load = useCallback(async () => {
    const list = await listDownloads().catch(() => []);
    setRows(list.map((d: { track: Track; size: number }) => ({ track: d.track, size: d.size })));
    setTotal(await downloadsSize().catch(() => 0));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const play = usePlayer((s) => s.playTracks);
  const tracks = rows.map((r) => r.track);
  return <div className="page">
    <h1 className="large-title">{t.downloads}</h1>
    <p className="detail-sub">{rows.length} {t.tracks} · {(total / 1048576).toFixed(1)} MB</p>
    {tracks.length > 0 && <div className="play-row">
      <button className="btn btn-primary" onClick={() => play(tracks)}><Icon name="play" size={16} />{t.play}</button>
      <button className="btn" onClick={() => play(tracks, 0, true)}><Icon name="shuffle" size={16} />{t.shufflePlay}</button>
    </div>}
    <div className="rows">{rows.map(({ track: tr, size }) => (
      <div key={tr.id} className="row">
        <button type="button" className="row-hit"
          onClick={() => play(tracks, tracks.findIndex((x) => x.id === tr.id))}
          aria-label={`${t.playSong}: ${tr.title} — ${tr.artist}`}>
          <Cover src={tr.cover} alt="" className="row-art" />
          <span className="row-main"><span className="row-title">{tr.title}</span>
            <span className="row-sub">{tr.artist} · {(size / 1048576).toFixed(1)} MB</span></span>
        </button>
        <span className="row-end"><button className="icon-btn small" aria-label={t.delete}
          onClick={async (e) => { e.stopPropagation(); await deleteDownload(tr.id); void load(); }}>
          <Icon name="trash" size={16} /></button></span>
      </div>))}</div>
    {!rows.length && <div className="empty-state">
      <LottieView kind="empty" size={148} label={t.downloads} /><h2>{t.downloads}</h2></div>}
  </div>;
}

function ImportView(ctx: Ctx) {
  const { t } = ctx;
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const runImport = async (list: ImportedList) => {
    setBusy(true); setResult(null); setSuccess(false);
    const { tracks, missed } = await matchItems(list.items,
      (done, total) => setResult(`${t.importing} ${done}/${total}`));
    await db.playlists.add({ name: list.name || t.importLib, createdAt: Date.now(), tracks });
    setBusy(false); setSuccess(true);
    setResult(`${t.importDone} · ${tracks.length} ${t.matched} · ${missed} ${t.unmatched}`);
  };
  const fromUrl = async () => {
    setBusy(true); setResult(null);
    setSuccess(false);
    try {
      const list = await fetchPlaylistFromUrl(url);
      await runImport(list);
    } catch (e) { setBusy(false); setResult(e instanceof Error ? e.message : t.error); }
  };
  const fromFile = async (f: File) => {
    try { await runImport(detectAndParse(f.name, await f.text())); }
    catch (e) { setBusy(false); setResult(e instanceof Error ? e.message : t.error); }
  };
  return <div className="page">
    <h1 className="large-title">{t.importLib}</h1>
    <p className="detail-sub">{t.importHint}</p>
    <div className="import-services" aria-hidden="true">
      {(['spotify', 'apple', 'youtube', 'deezer', 'tidal', 'amazon'] as ServiceId[]).map((id) => (
        <BrandIcon key={id} id={id} size={34} />))}
    </div>
    <div className="import-box">
      <div className="searchbox big"><Icon name="import" size={18} />
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t.importUrl}
          inputMode="url" aria-label={t.importUrl} /></div>
      <button className="btn btn-primary" disabled={!url.trim() || busy} onClick={() => void fromUrl()}>
        {busy ? <><Spinner size={18} />{t.importing}</> : t.importLib}</button>
      <label className="btn file-btn">{t.importFile}
        <input type="file" accept=".csv,.tsv,.json,.xml,.txt,.m3u,.m3u8" hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void fromFile(f); }} /></label>
    </div>
    {result && !success && <p className="import-result" role="status">{result}</p>}
    <TuneMyMusicWizard t={t} lang={ctx.lang} url={url} setUrl={setUrl} busy={busy}
      result={result} success={success}
      onImportUrl={() => void fromUrl()} onImportFile={(f) => void fromFile(f)}
      onViewLibrary={() => ctx.go({ name: 'library' })} />
    <p className="detail-sub tmm-hint">{t.tmmHint}</p>
    <p className="credits-note">{t.creditsNote}</p>
  </div>;
}

function SettingsView(ctx: Ctx & { theme: string; setTheme: (v: string) => void; lang: Lang; setLang: (v: Lang) => void }) {
  const { t } = ctx;
  const quality = usePlayer((s) => s.quality); const setQuality = usePlayer((s) => s.setQuality);
  const eq = usePlayer((s) => s.eq); const setEq = usePlayer((s) => s.setEq);
  const eqCustom = usePlayer((s) => s.eqCustom); const setEqBand = usePlayer((s) => s.setEqBand);
  const [lyricScale, setLyricScale] = useState(() => {
    const v = Number(localStorage.getItem('mj-lyrics-size')); return v >= 0.8 && v <= 1.35 ? v : 1;
  });
  const [syncOffset, setSyncOffset] = useState(() => {
    const v = Number(localStorage.getItem('mj-lyrics-offset')); return v >= -2 && v <= 2 ? v : 0;
  });
  const [backupMsg, setBackupMsg] = useState('');
  const exportBackup = async () => {
    const data = { app: 'mj-music', kind: 'backup', version: 1, at: Date.now(),
      playlists: await db.playlists.toArray(), favorites: await db.favorites.toArray(),
      history: await db.history.toArray() };
    downloadText('mj-music-backup.json', JSON.stringify(data));
  };
  const importBackup = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      if (data?.app !== 'mj-music' || data?.kind !== 'backup') throw new Error('bad');
      await db.transaction('rw', db.playlists, db.favorites, db.history, async () => {
        for (const p of data.playlists || []) await db.playlists.put({ name: p.name, createdAt: p.createdAt || Date.now(), tracks: p.tracks || [] });
        for (const x of data.favorites || []) await db.favorites.put(x);
        for (const x of data.history || []) await db.history.put(x);
      });
      setBackupMsg(t.backupDone);
    } catch { setBackupMsg(t.backupBad); }
  };
  const [size, setSize] = useState(0);
  useEffect(() => { void downloadsSize().then(setSize).catch(() => {}); }, []);
  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="settings-row"><span>{label}</span><span className="settings-control">{children}</span></div>);
  const Seg = ({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }) => (
    <span className="segmented">{options.map(([v, l]) => (
      <button key={v} aria-pressed={value === v} className={value === v ? 'active' : ''} onClick={() => onChange(v)}>{l}</button>))}</span>);
  return <div className="page">
    <h1 className="large-title">{t.settings}</h1>
    <h2 className="settings-heading">{t.profile}</h2>
    <div className="settings-group">
      <Row label={t.yourName}><input className="settings-input" value={ctx.profile?.name || ''}
        maxLength={40} aria-label={t.yourName}
        onChange={(e) => ctx.setProfile({ name: e.target.value, country: ctx.profile?.country || 'global' })} /></Row>
      <Row label={t.country}><select className="settings-select" value={ctx.profile?.country || 'global'}
        aria-label={t.country}
        onChange={(e) => ctx.setProfile({ name: ctx.profile?.name || '', country: e.target.value })}>
        {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{ctx.lang === 'ar' ? c.ar : c.en}</option>)}
      </select></Row>
    </div>
    <AccountPanel lang={ctx.lang} name={ctx.profile?.name || ''} country={ctx.profile?.country || 'global'}
      onProfile={(name, country) => ctx.setProfile({ name, country })} />
    <div className="settings-group">
      <Row label={t.theme}><Seg value={ctx.theme} options={[['light', t.light], ['dark', t.dark]]} onChange={ctx.setTheme} /></Row>
      <Row label={t.language}><Seg value={ctx.lang} options={[['en', 'English'], ['ar', 'العربية']]} onChange={(v) => ctx.setLang(v as Lang)} /></Row>
      <Row label={t.quality}><Seg value={quality} options={[['96kbps', '96'], ['160kbps', '160'], ['320kbps', '320']]} onChange={(v) => setQuality(v as Quality)} /></Row>
      <Row label={t.lyricsSize}><span className="lyrics-size-setting">
        <input type="range" min={0.8} max={1.35} step={0.01} value={lyricScale}
          aria-label={t.lyricsSize}
          onChange={(e) => { const v = Number(e.target.value); setLyricScale(v);
            localStorage.setItem('mj-lyrics-size', String(v));
            window.dispatchEvent(new CustomEvent('mj-lyrics-size', { detail: v })); }} />
        <span className="dim">{Math.round(lyricScale * 100)}%</span></span></Row>
      <Row label={t.lyricsSync}><span className="lyrics-size-setting">
        <input type="range" min={-2} max={2} step={0.1} value={syncOffset}
          aria-label={t.lyricsSync}
          onChange={(e) => { const v = Number(e.target.value); setSyncOffset(v);
            localStorage.setItem('mj-lyrics-offset', String(v));
            window.dispatchEvent(new CustomEvent('mj-lyrics-offset', { detail: v })); }} />
        <span className="dim">{syncOffset > 0 ? '+' : ''}{syncOffset.toFixed(1)}s</span></span></Row>
      <Row label={t.equalizer}><Seg value={eq} options={[['flat', 'Flat'], ['bass', 'Bass'], ['vocal', 'Vocal'], ['treble', 'Treble'], ['night', 'Night'], ['custom', t.eqCustom]]} onChange={setEq} /></Row>
      {eq === 'custom' && <div className="eq-bands" role="group" aria-label={`${t.equalizer} · ${t.eqBands}`}>
        {[60, 230, 910, 3600, 14000].map((f, i) => (
          <label key={f} className="eq-band">
            <span>{eqCustom[i] > 0 ? '+' : ''}{eqCustom[i]}</span>
            <input type="range" min={-12} max={12} step={1} value={eqCustom[i]}
              aria-label={`${f} Hz`} onChange={(e) => setEqBand(i, Number(e.target.value))} />
            <span>{f >= 1000 ? `${f / 1000}k` : f}</span>
          </label>))}
      </div>}
      <Row label={`${t.downloads} · ${t.storage}`}><span className="dim">{(size / 1048576).toFixed(1)} MB</span></Row>
    </div>
    <h2 className="settings-heading">{t.backup}</h2>
    <div className="settings-group"><div className="backup-row">
      <button type="button" className="btn" onClick={() => void exportBackup()}>
        <Icon name="backup" size={18} />{t.backupExport}</button>
      <label className="btn file-btn">{t.backupImport}
        <input type="file" accept=".json" hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void importBackup(f); }} /></label>
    </div>{backupMsg && <p className="import-result" role="status">{backupMsg}</p>}</div>
    <h2 className="settings-heading">{t.legal}</h2>
    <div className="settings-group">
      <button type="button" className="settings-row settings-link"
        onClick={() => ctx.go({ name: 'legal', doc: 'terms' })}>
        <span>{t.terms}</span><Icon name="chevR" size={16} className="rtl-flip dim" /></button>
      <button type="button" className="settings-row settings-link"
        onClick={() => ctx.go({ name: 'legal', doc: 'privacy' })}>
        <span>{t.privacy}</span><Icon name="chevR" size={16} className="rtl-flip dim" /></button>
    </div>
    <p className="credits-note">{t.creditsNote}</p>
  </div>;
}

/* ---------- Player ---------- */
function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const current = useCurrent();
  const playing = usePlayer((s) => s.playing); const toggle = usePlayer((s) => s.toggle);
  const next = usePlayer((s) => s.next); const prev = usePlayer((s) => s.prev);
  const position = usePlayer((s) => s.position);
  const touchX = useRef<number | null>(null);
  const duration = usePlayer((s) => s.duration);
  if (!current) return null;
  return <GlassSurface className="mini" contentClassName="mini-content" onClick={onOpen}
    onTouchStart={(e: React.TouchEvent) => { touchX.current = e.touches[0].clientX; }}
    onTouchEnd={(e: React.TouchEvent) => {
      if (touchX.current === null) return;
      const d = e.changedTouches[0].clientX - touchX.current; touchX.current = null;
      if (d < -48) next(); else if (d > 48) prev();
    }}>
    <Cover src={current.cover} alt="" className="mini-art" />
    <div className="mini-main"><span className="mini-title">{current.title}</span>
      <span className="mini-sub">{current.artist}</span></div>
    <button className="icon-btn" aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}
      onClick={(e) => { e.stopPropagation(); toggle(); }}><Icon name={playing ? 'pause' : 'play'} size={26} /></button>
    <button className="icon-btn" aria-label="Next"
      onClick={(e) => { e.stopPropagation(); next(); }}><Icon name="next" size={24} /></button>
    <span className="mini-progress" style={{ width: `${duration ? (position / duration) * 100 : 0}%` }} />
  </GlassSurface>;
}


/* Lyrics clock isolated from Now Playing: rAF updates only the singing
   word's --wp via DOM (no React re-render per frame — that was the
   glitch/black-flash cause), and active-line state changes once per line.
   Lines are memoised; distance styling is opacity/transform only. */
const LyricsView = memo(function LyricsView({ lines, t, seek, scale }: {
  lines: LyricLine[] | null | undefined; t: Strings; seek: (s: number) => void; scale: number;
}) {
  const [active, setActive] = useState(-1);
  const [syncOffset, setSyncOffset] = useState(() => {
    const v = Number(localStorage.getItem('mj-lyrics-offset')); return v >= -2 && v <= 2 ? v : 0;
  });
  useEffect(() => {
    const on = (e: Event) => setSyncOffset((e as CustomEvent<number>).detail);
    window.addEventListener('mj-lyrics-offset', on);
    return () => window.removeEventListener('mj-lyrics-offset', on);
  }, []);
  const boxRef = useRef<HTMLDivElement>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const activeRef = useRef(-1);
  useEffect(() => { activeRef.current = -1; setActive(-1); }, [lines]);
  useEffect(() => {
    if (!lines?.length) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      // Every frame, DOM-only: the old 30fps throttle + early return on
      // line change added 50-90ms of visible lag behind the voice.
      // Lead-in + user offset live in lyricIndexAt; word sweep uses the
      // same shifted clock so words and lines never disagree.
      const pos = audio.currentTime + 0.15 + syncOffset;
      const idx = lyricIndexAt(lines, audio.currentTime, syncOffset);
      if (idx !== activeRef.current) { activeRef.current = idx; setActive(idx); }
      const words = idx >= 0 ? lines[idx].words : undefined;
      if (words?.length) words.forEach((w, j) => {
        const el = wordRefs.current[j]; if (!el) return;
        const wp = Math.min(1, Math.max(0, (pos - w.start) / Math.max(0.12, w.end - w.start)));
        el.style.setProperty('--wp', `${wp * 100}%`);
        el.classList.toggle('sung', pos >= w.end);
        el.classList.toggle('singing', pos >= w.start && pos < w.end);
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [lines, syncOffset]);
  useEffect(() => {
    if (active < 0) return;
    boxRef.current?.querySelector('.lyric-line.active')
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [active]);
  if (lines === undefined) return <div className="lyrics" role="status">
    <p className="lyrics-loading"><Spinner bars size={34} label={t.loadingLyrics} />{t.loadingLyrics}</p></div>;
  if (!lines?.length) return <div className="lyrics"><p className="lyric-line active">{t.noLyrics}</p></div>;
  return <div className="lyrics" ref={boxRef} style={{ '--lyric-scale': scale } as React.CSSProperties}>
    {lines.map((l, i) => (
      <button type="button" key={i} dir="auto"
        className={`lyric-line ${l.time < 0 ? 'plain' : ''} ${l.vocal === 'background' ? 'bg-vocal' : ''} ${i === active ? 'active' : ''} ${active >= 0 && i < active ? 'past' : ''} ${active >= 0 ? `dist-${Math.min(3, Math.abs(i - active))}` : ''}`}
        aria-current={i === active ? 'true' : undefined}
        onClick={() => l.time >= 0 && seek(l.time)}>
        {i === active && l.words?.length
          ? l.words.map((w, j) => (
              <span key={j} ref={(el) => { wordRefs.current[j] = el; }}
                className={`lyric-word ${w.background ? 'bg' : ''}`}>
                {w.text}{j < l.words!.length - 1 ? ' ' : ''}</span>))
          : (l.text || '♪')}
      </button>
    ))}
  </div>;
});

function NowPlaying({ t, go, close, openMenu }: { t: Strings; go: (r: Route) => void; close: () => void; openMenu: (t: Track) => void }) {
  const current = useCurrent();
  const { playing, position, duration, shuffle, repeat, quality, toggle, next, prev, seek, setShuffle, cycleRepeat, queue, index, jumpTo } = usePlayer();
  const [view, setView] = useState<'art' | 'lyrics' | 'queue'>('art');
  // undefined = loading, null = no lyrics found (distinct states, MM008)
  const [lines, setLines] = useState<LyricLine[] | null | undefined>(undefined);
  const [fav, setFav] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [volume, setVolume] = useState(() => {
    const raw = localStorage.getItem('mj-volume');
    const v = Number(raw); return raw !== null && v >= 0 && v <= 1 ? v : 1;
  });
  const prevVolume = useRef(1);
  const [copied, setCopied] = useState(false);
  useEffect(() => { audio.volume = volume; localStorage.setItem('mj-volume', String(volume)); }, [volume]);
  const [lyricScale, setLyricScale] = useState(() => {
    const v = Number(localStorage.getItem('mj-lyrics-size')); return v >= 0.8 && v <= 1.35 ? v : 1;
  });
  useEffect(() => {
    const on = (e: Event) => setLyricScale((e as CustomEvent<number>).detail);
    window.addEventListener('mj-lyrics-size', on);
    return () => window.removeEventListener('mj-lyrics-size', on);
  }, []);
  useEffect(() => {
    if (!current) return;
    // Stale guard: ignore the result if the track changed while fetching.
    let alive = true;
    const id = current.id;
    setLines(undefined);
    void fetchLyrics(current.title, current.artist, current.duration)
      .then((l) => { if (alive && usePlayer.getState().queue[usePlayer.getState().index]?.id === id) setLines(l); })
      .catch(() => { if (alive) setLines(null); });
    void db.favorites.get(id).then((f) => { if (alive) setFav(!!f); });
    return () => { alive = false; };
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!current) return null;
  const toggleFav = async () => {
    if (fav) { await db.favorites.delete(current.id); setFav(false); }
    else { await db.favorites.put({ trackId: current.id, track: current, at: Date.now() }); logEvent('like', current); setFav(true); }
  };
  const share = async () => {
    const data = { title: `${current.title} — ${current.artist}`, text: `${current.title} · ${current.artist}`, url: location.href };
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(`${data.text} ${data.url}`); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    } catch { /* dismissed */ }
  };
  const toggleMute = () => {
    if (volume > 0) { prevVolume.current = volume; setVolume(0); }
    else setVolume(prevVolume.current > 0 ? prevVolume.current : 1);
  };
  return <div className={`np ${playing ? 'playing' : ''}`}
    onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
    onTouchEnd={(e) => {
      if (!touch.current || view !== 'art') return;
      const dx = e.changedTouches[0].clientX - touch.current.x;
      const dy = e.changedTouches[0].clientY - touch.current.y;
      touch.current = null;
      if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.4) close();
      else if (dx < -64 && Math.abs(dx) > Math.abs(dy) * 1.4) next();
      else if (dx > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) prev();
    }}>
    <div className="np-bg" style={{ backgroundImage: current.cover ? `url(${current.cover})` : undefined }} />
    <div className="np-inner">
      <div className="np-top">
        {view === 'lyrics'
          ? <button className="np-top-track" onClick={() => setView('art')} aria-label={current.title}>
              <Cover src={current.cover} alt="" className="np-top-art" />
              <span className="np-top-meta">
                <span className="np-top-title" dir="auto">{current.title}</span>
                <span className="np-top-artist" dir="auto">{current.artist}</span>
              </span>
            </button>
          : <button className="icon-btn" onClick={close} aria-label={t.close}><Icon name="chevD" size={26} /></button>}
        <button className="icon-btn" onClick={() => openMenu(current)} aria-label={t.more}><Icon name="dots" size={24} /></button>
      </div>
      {view === 'art' && <Cover key={current.id} src={current.cover} alt={current.title} className={`np-art ${playing ? 'playing' : ''}`} />}
      {view === 'lyrics' && <div className="lyrics-wrap">
        <LyricsView lines={lines} t={t} seek={seek} scale={lyricScale} />
      </div>}
      {view === 'queue' && <div className="queue-list">
        <div className="queue-head"><h3>{t.queue}</h3></div>
        {queue.map((tr, i) => (
          <div key={tr.id + i} className={`row ${i === index ? 'playing' : ''}`}>
            <button type="button" className="row-hit" onClick={() => jumpTo(i)}
              aria-current={i === index ? 'true' : undefined}
              aria-label={`${t.playSong}: ${tr.title} — ${tr.artist}`}>
              <Cover src={tr.cover} alt="" className="row-art" />
              <span className="row-main"><span className="row-title">{tr.title}</span>
                <span className="row-sub">{tr.artist}</span></span>
            </button>
            <span className="row-end">{fmtTime(tr.duration)}</span>
          </div>))}
      </div>}
      {view !== 'lyrics' && <div className="np-meta">
        <div className="np-meta-text"><h2 className="np-title" dir="auto">{current.title}</h2>
          <button className="np-artist" onClick={() => { if (current.artistId) { close(); go({ name: 'artist', id: current.artistId }); } }}>
            <span dir="auto">{current.artist}</span></button></div>
        <button className={`icon-btn ${fav ? 'accent' : ''}`} onClick={() => void toggleFav()}
          aria-label={t.favorite} aria-pressed={fav}>
          <Icon name={fav ? 'heartFill' : 'heart'} size={24} /></button>
      </div>}
      <div className={`scrub ${scrubbing ? 'scrubbing' : ''}`} dir="ltr">
        <input type="range" min={0} max={duration || 0} step={0.1} value={Math.min(position, duration || 0)}
          style={{ '--pct': `${duration ? Math.min(100, (position / duration) * 100) : 0}%` } as React.CSSProperties}
          onChange={(e) => seek(Number(e.target.value))} aria-label="Seek"
          onPointerDown={() => setScrubbing(true)} onPointerUp={() => setScrubbing(false)}
          onPointerCancel={() => setScrubbing(false)} onBlur={() => setScrubbing(false)} />
        <div className="scrub-times" dir="ltr">
          <span className="scrub-elapsed">{fmtTime(position)}</span>
          <span className="np-badge">{`MJ · ${quality}`}</span>
          <span className="scrub-remaining">-{fmtTime(Math.max(0, duration - position))}</span>
        </div>
      </div>
      <div className="controls">
        <button className="icon-btn big" onClick={prev} aria-label="Previous"><Icon name="prev" size={34} /></button>
        <button className="icon-btn play-btn" onClick={toggle} aria-pressed={playing} aria-label={playing ? 'Pause' : 'Play'}>
          <Icon name={playing ? 'pause' : 'play'} size={52} /></button>
        <button className="icon-btn big" onClick={() => next()} aria-label="Next"><Icon name="next" size={34} /></button>
      </div>
      <div className="np-dock">
        <div className="np-volume" dir="ltr">
          <button className="np-mute" onClick={toggleMute}
            aria-label={volume > 0 ? t.mute : t.unmute} aria-pressed={volume === 0}>
            <Icon name="volume" size={17} /></button>
          <input type="range" min={0} max={1} step={0.01} value={volume} aria-label={t.volume}
            style={{ '--pct': `${volume * 100}%` } as React.CSSProperties}
            onChange={(e) => setVolume(Number(e.target.value))} />
          <span className="np-volume-pct">{Math.round(volume * 100)}%</span>
        </div>
        <div className="np-bottom">
          <button className={`np-bottom-btn ${view === 'lyrics' ? 'accent' : ''}`}
            aria-pressed={view === 'lyrics'} onClick={() => setView(view === 'lyrics' ? 'art' : 'lyrics')}>
            <Icon name="lyrics" size={22} /><span>{t.lyrics}</span></button>
          <button className={`np-bottom-btn ${shuffle ? 'accent' : ''}`}
            aria-pressed={shuffle} onClick={() => setShuffle(!shuffle)}>
            <Icon name="shuffle" size={22} /><span>{t.shuffle}</span></button>
          <button className={`np-bottom-btn ${copied ? 'accent' : ''}`} onClick={() => void share()}>
            <Icon name="share" size={22} /><span>{copied ? t.copied : t.share}</span></button>
          <button className={`np-bottom-btn ${repeat !== 'off' ? 'accent' : ''}`}
            aria-pressed={repeat !== 'off'} onClick={cycleRepeat}>
            <span className="np-action-icon"><Icon name="repeat" size={22} />{repeat === 'one' && <span className="repeat-one">1</span>}</span>
            <span>{t.repeat}</span></button>
          <button className={`np-bottom-btn ${view === 'queue' ? 'accent' : ''}`}
            aria-pressed={view === 'queue'} onClick={() => setView(view === 'queue' ? 'art' : 'queue')}>
            <Icon name="queue" size={22} /><span>{t.queueShort}</span></button>
        </div>
      </div>
    </div>
  </div>;
}

function TrackMenu({ t, track, go, close }: { t: Strings; track: Track; go: (r: Route) => void; close: () => void }) {
  const enqueueNext = usePlayer((s) => s.enqueueNext);
  const startRadio = usePlayer((s) => s.startRadio);
  const quality = usePlayer((s) => s.quality);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [dl, setDl] = useState<'idle' | 'busy' | 'done'>('idle');
  useEffect(() => { void db.playlists.toArray().then(setPlaylists); }, []);
  const item = (icon: string, label: string, fn: () => void) => (
    <button className="menu-item" onClick={() => { fn(); close(); }}><Icon name={icon} size={20} />{label}</button>);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  return <div className="sheet-backdrop" onClick={close}>
    <div className="sheet menu" role="dialog" aria-modal="true"
      aria-label={`${track.title} — ${track.artist}`}
      onClick={(e) => e.stopPropagation()}>
      <div className="menu-head"><Cover src={track.cover} alt="" className="row-art" />
        <div className="row-main"><span className="row-title">{track.title}</span>
          <span className="row-sub">{track.artist}</span></div></div>
      {item('queue', t.addQueue, () => enqueueNext(track))}
      {item('radio', t.startRadio, () => void startRadio(track))}
      <button className="menu-item" disabled={dl !== 'idle'} onClick={async () => {
        setDl('busy');
        try { await downloadTrack(track, quality); setDl('done'); setTimeout(close, 700); }
        catch { setDl('idle'); }
      }}>{dl === 'busy' ? <Spinner size={20} /> : <Icon name="download" size={20} />}{dl === 'done' ? t.downloaded : dl === 'busy' ? t.importing : t.download}</button>
      {track.artistId && item('compass', t.goArtist, () => go({ name: 'artist', id: track.artistId! }))}
      {track.albumId && item('disc', t.goAlbum, () => go({ name: 'album', id: track.albumId! }))}
      {playlists.length > 0 && <p className="menu-label">{t.addPlaylist}</p>}
      {playlists.map((p) => (
        <button key={p.id} className="menu-item" onClick={async () => {
          await db.playlists.put({ ...p, tracks: [...p.tracks, track] }); close();
        }}><Icon name="plus" size={20} />{p.name}</button>))}
      <button className="btn" onClick={close}>{t.cancel}</button>
    </div>
  </div>;
}

