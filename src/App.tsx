import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons';
import { T, type Lang, type Strings } from './i18n';
import type { Track, Album, Artist, ArtistPage, AlbumPage, Quality } from './types';
import { fmtTime } from './types';
import { searchSongs, searchAlbums, searchArtists, getArtist, getAlbum, dedupe } from './engine/saavn';
import { searchAudius } from './engine/audius';
import { fetchLyrics, type LyricLine } from './engine/lyrics';
import { usePlayer, useCurrent } from './store';
import { db, type Playlist } from './db';

type Route =
  | { name: 'home' } | { name: 'search'; q?: string } | { name: 'library' }
  | { name: 'artist'; id: string } | { name: 'album'; id: string }
  | { name: 'playlist'; id: number } | { name: 'favorites' } | { name: 'history' };

const useLive = <T,>(fn: () => Promise<T>, deps: unknown[]) => {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { let on = true; setErr(false);
    fn().then((d) => on && setData(d)).catch(() => on && setErr(true));
    return () => { on = false; }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, err };
};

export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [stack, setStack] = useState<Route[]>([]);
  const [lang, setLang] = useState<Lang>((localStorage.getItem('mj-lang') as Lang) || 'en');
  const [theme, setTheme] = useState(localStorage.getItem('mj-theme') ||
    (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  const [nowOpen, setNowOpen] = useState(false);
  const [menuTrack, setMenuTrack] = useState<Track | null>(null);
  const t = T[lang];
  const current = useCurrent();
  const error = usePlayer((s) => s.error);
  const clearError = usePlayer((s) => s.clearError);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('mj-lang', lang);
  }, [lang]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('mj-theme', theme);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'dark' ? '#121110' : '#f5f1ea');
  }, [theme]);
  useEffect(() => { if (error) { const id = setTimeout(clearError, 5000); return () => clearTimeout(id); } }, [error, clearError]);

  const go = useCallback((r: Route) => { setStack((s) => [...s, route]); setRoute(r); window.scrollTo(0, 0); }, [route]);
  const tab = (r: Route) => { setStack([]); setRoute(r); window.scrollTo(0, 0); };
  const back = () => { const prev = stack[stack.length - 1]; setStack(stack.slice(0, -1)); setRoute(prev || { name: 'home' }); };

  const ctx = { t, lang, go, openMenu: setMenuTrack };
  const isTab = ['home', 'search', 'library'].includes(route.name);

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><Icon name="disc" size={26} /></span>
          <span className="brand-name">MJ <em>Music</em></span></div>
        <nav>
          {(['home', 'search', 'library'] as const).map((n) => (
            <button key={n} className={route.name === n ? 'nav-item active' : 'nav-item'} onClick={() => tab({ name: n })}>
              <Icon name={n} size={21} />{t[n]}
            </button>
          ))}
        </nav>
        <p className="side-note">{t.fullOnly}</p>
        <p className="side-note dim">{t.madeBy}</p>
      </aside>

      <main className="main">
        {!isTab && (
          <button className="back-btn" onClick={back} aria-label="Back">
            <Icon name="back" size={20} className="rtl-flip" />
          </button>
        )}
        {route.name === 'home' && <Home {...ctx} theme={theme} setTheme={setTheme} lang={lang} setLang={setLang} />}
        {route.name === 'search' && <SearchView key={route.q || ''} {...ctx} initial={route.q} />}
        {route.name === 'library' && <Library {...ctx} theme={theme} setTheme={setTheme} lang={lang} setLang={setLang} />}
        {route.name === 'artist' && <ArtistView {...ctx} id={route.id} />}
        {route.name === 'album' && <AlbumView {...ctx} id={route.id} />}
        {route.name === 'playlist' && <PlaylistView {...ctx} id={route.id} />}
        {route.name === 'favorites' && <CollectionView {...ctx} kind="favorites" />}
        {route.name === 'history' && <CollectionView {...ctx} kind="history" />}
        <footer className="footer">
          <span className="brand-name small">MJ <em>Music</em></span>
          <p>{t.fullOnly} {t.madeBy}.</p>
        </footer>
      </main>

      {error && <div className="toast" role="alert">{t.error}</div>}
      <div className="dock">
        {current && <MiniPlayer onOpen={() => setNowOpen(true)} />}
        <nav className="tabbar glass" aria-label="Main">
          {(['home', 'search', 'library'] as const).map((n) => (
            <button key={n} className={route.name === n ? 'tab active' : 'tab'} onClick={() => tab({ name: n })}>
              <Icon name={n} size={23} /><span>{t[n]}</span>
            </button>
          ))}
        </nav>
      </div>
      {nowOpen && current && <NowPlaying t={t} go={go} close={() => setNowOpen(false)} openMenu={setMenuTrack} />}
      {menuTrack && <TrackMenu t={t} track={menuTrack} go={go} close={() => setMenuTrack(null)} />}
    </div>
  );
}

type Ctx = { t: Strings; lang: Lang; go: (r: Route) => void; openMenu: (t: Track) => void };

/* ---------- shared bits ---------- */
function Cover({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  return src
    ? <img className={`cover ${className}`} src={src} alt={alt} loading="lazy" />
    : <span className={`cover cover-empty ${className}`}><Icon name="disc" size={28} /></span>;
}
function EqBars() { return <span className="eq" aria-hidden="true"><i /><i /><i /></span>; }

function TrackRow({ track, list, rank, ctx, onRemove }: {
  track: Track; list: Track[]; rank?: number; ctx: Ctx; onRemove?: () => void;
}) {
  const current = useCurrent();
  const playing = usePlayer((s) => s.playing);
  const playTrack = usePlayer((s) => s.playTrack);
  const toggle = usePlayer((s) => s.toggle);
  const isCurrent = current?.id === track.id;
  return (
    <div className={`row ${isCurrent ? 'row-current' : ''}`}>
      {rank != null && <span className="rank">{String(rank).padStart(2, '0')}</span>}
      <button className="row-main" onClick={() => (isCurrent ? toggle() : playTrack(track, list))}>
        <span className="row-art">
          <Cover src={track.cover} alt="" />
          <span className="row-play">{isCurrent && playing ? <EqBars /> : <Icon name="play" size={18} />}</span>
        </span>
        <span className="row-text">
          <span className="row-title">{track.title}{track.explicit && <span className="explicit">E</span>}</span>
          <span className="row-sub">{track.artist}{track.album ? ` · ${track.album}` : ''}</span>
        </span>
        <span className="row-dur">{fmtTime(track.duration)}</span>
      </button>
      {onRemove
        ? <button className="icon-btn" aria-label={ctx.t.remove} onClick={onRemove}><Icon name="trash" size={18} /></button>
        : <button className="icon-btn" aria-label="More" onClick={() => ctx.openMenu(track)}><Icon name="dots" size={19} /></button>}
    </div>
  );
}
function AlbumCard({ album, ctx, big }: { album: Album; ctx: Ctx; big?: boolean }) {
  return (
    <button className={`album-card ${big ? 'big' : ''}`} onClick={() => ctx.go({ name: 'album', id: album.id })}>
      <Cover src={album.cover} alt={album.name} />
      <span className="card-title">{album.name}</span>
      <span className="card-sub">{album.artist}{album.year ? ` · ${album.year}` : ''}</span>
    </button>
  );
}
function ArtistCard({ artist, ctx }: { artist: Artist; ctx: Ctx }) {
  return (
    <button className="artist-card" onClick={() => ctx.go({ name: 'artist', id: artist.id })}>
      <Cover src={artist.cover} alt={artist.name} className="round" />
      <span className="card-title center">{artist.name}</span>
    </button>
  );
}
function ShelfHead({ title, sub }: { title: string; sub?: string }) {
  return <div className="shelf-head"><h2>{title}</h2>{sub && <p>{sub}</p>}</div>;
}
function Skeletons({ n = 5, kind = 'row' }: { n?: number; kind?: string }) {
  return <div className={kind === 'row' ? 'skel-rows' : 'skel-cards'} aria-hidden="true">
    {Array.from({ length: n }).map((_, i) => <div key={i} className={`skel skel-${kind}`} />)}
  </div>;
}

/* ---------- Home ---------- */
const CHART_SEEDS = ['The Weeknd', 'Billie Eilish', 'Imagine Dragons', 'Ed Sheeran', 'Dua Lipa'];
const ARTIST_NAMES = ['Imagine Dragons', 'Billie Eilish', 'The Weeknd', 'Coldplay', 'Arijit Singh', 'Alan Walker'];
function interleave(lists: Track[][], per: number): Track[] {
  const out: Track[] = [];
  for (let i = 0; i < per; i++) for (const l of lists) if (l[i]) out.push(l[i]);
  return dedupe(out);
}
function Home({ t, go, openMenu, theme, setTheme, lang, setLang }: Ctx & {
  theme: string; setTheme: (s: string) => void; lang: Lang; setLang: (l: Lang) => void;
}) {
  const ctx = { t, lang, go, openMenu };
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t.goodMorning : hour < 18 ? t.goodAfternoon : t.goodEvening;
  const { data } = useLive(async () => {
    const chartLists = await Promise.all(CHART_SEEDS.map((q) => searchSongs(q, 6).catch(() => [] as Track[])));
    const [pop, bolly, anthems, albumsA, albumsB, artists, hist] = await Promise.all([
      searchSongs('Ariana Grande', 12).catch(() => [] as Track[]),
      searchSongs('Arijit Singh', 12).catch(() => [] as Track[]),
      searchSongs('Coldplay', 12).catch(() => [] as Track[]),
      searchAlbums('Imagine Dragons', 8).catch(() => [] as Album[]),
      searchAlbums('Billie Eilish', 8).catch(() => [] as Album[]),
      Promise.all(ARTIST_NAMES.map((n) => searchArtists(n, 1).then((r) => r[0]).catch(() => undefined))),
      db.history.orderBy('at').reverse().limit(10).toArray().catch(() => []),
    ]);
    const chart = interleave(chartLists, 3).slice(0, 10);
    return {
      chart, hero: chart[2] || chart[0], pop, bolly, anthems,
      albums: [...albumsA, ...albumsB].filter((a, i, arr) => arr.findIndex((x) => x.id === a.id) === i).slice(0, 12),
      artists: artists.filter(Boolean) as Artist[],
      history: hist.map((h) => h.track),
    };
  }, []);
  const playTracks = usePlayer((s) => s.playTracks);
  const moods: [string, string][] = [[t.moodFocus, 'lofi focus beats'], [t.moodDrive, 'The Weeknd'], [t.moodGym, 'Eminem'], [t.moodChill, 'Norah Jones']];

  return (
    <div className="page">
      <header className="masthead">
        <div className="mast-top">
          <p className="kicker">{new Date().toLocaleDateString(lang === 'ar' ? 'ar' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <div className="mast-actions">
          <button className="pill-btn" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')} aria-label={t.language}>
            <Icon name="globe" size={17} />{lang === 'en' ? 'العربية' : 'English'}
          </button>
          <button className="pill-btn icon-only" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={t.theme}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
          </button>
          </div>
        </div>
        <h1>{greeting}. <em>{t.tagline}</em></h1>
      </header>

      {!data && <><div className="skel skel-hero" /><Skeletons /></>}
      {data && !data.hero && <p className="hint">{t.error}</p>}
      {data?.hero && (
        <section className="hero" >
          <button className="hero-art" onClick={() => playTracks(data.chart, data.chart.indexOf(data.hero))} aria-label={`${t.play} ${data.hero.title}`}>
            <img src={data.hero.cover} alt={data.hero.album || data.hero.title} />
            <span className="hero-play"><Icon name="play" size={30} /></span>
          </button>
          <div className="hero-text">
            <p className="kicker accent">{t.featured} — {data.hero.album}</p>
            <h2 className="hero-title">{data.hero.title}</h2>
            <p className="hero-artist">{data.hero.artist}{data.hero.year ? ` · ${data.hero.year}` : ''} · {fmtTime(data.hero.duration)}</p>
            <div className="hero-actions">
              <button className="btn-primary" onClick={() => playTracks(data.chart, data.chart.indexOf(data.hero))}>
                <Icon name="play" size={18} />{t.play}
              </button>
              <button className="btn-ghost" onClick={() => playTracks(data.chart, 0, true)}>
                <Icon name="shuffle" size={18} />{t.shufflePlay}
              </button>
            </div>
          </div>
        </section>
      )}

      <div className="mood-row" aria-label={t.browse}>
        {moods.map(([label, q]) => (
          <button key={label} className="mood-chip" onClick={() => go({ name: 'search', q })}>{label}</button>
        ))}
      </div>

      {data && data.history.length > 0 && (
        <section><ShelfHead title={t.recently} />
          <div className="hscroll">{data.history.map((tr) => (
            <button key={tr.id} className="album-card" onClick={() => playTracks(data.history, data.history.indexOf(tr))}>
              <Cover src={tr.cover} alt={tr.title} /><span className="card-title">{tr.title}</span>
              <span className="card-sub">{tr.artist}</span></button>
          ))}</div>
        </section>
      )}

      {data && data.chart.length > 0 && (
        <section>
          <ShelfHead title={t.chart} sub={t.chartSub} />
          <div className="chart-grid">
            {data.chart.map((tr, i) => <TrackRow key={tr.id} track={tr} list={data.chart} rank={i + 1} ctx={ctx} />)}
          </div>
        </section>
      )}

      {data && data.artists.length > 0 && (
        <section><ShelfHead title={t.artists} />
          <div className="hscroll">{data.artists.map((a) => <ArtistCard key={a.id} artist={a} ctx={ctx} />)}</div>
        </section>
      )}
      {data && data.albums.length > 0 && (
        <section><ShelfHead title={t.albums} />
          <div className="hscroll">{data.albums.map((a) => <AlbumCard key={a.id} album={a} ctx={ctx} big />)}</div>
        </section>
      )}
      {data && ([[t.shelfPop, data.pop], [t.shelfRock, data.anthems], [t.shelfBollywood, data.bolly]] as const).map(([title, list]) => (
        list.length > 0 && (
          <section key={title}><ShelfHead title={title} />
            <div className="hscroll">
              {list.map((tr) => (
                <button key={tr.id} className="album-card" onClick={() => playTracks(list, list.indexOf(tr))}>
                  <Cover src={tr.cover} alt={tr.title} /><span className="card-title">{tr.title}</span>
                  <span className="card-sub">{tr.artist}</span></button>
              ))}
            </div>
          </section>
        )
      ))}
    </div>
  );
}

/* ---------- Search ---------- */
function SearchView({ t, lang, go, openMenu, initial }: Ctx & { initial?: string }) {
  const ctx = { t, lang, go, openMenu };
  const [q, setQ] = useState(initial || '');
  const [debounced, setDebounced] = useState(initial || '');
  const [tab, setTab] = useState<'songs' | 'albums' | 'artists'>('songs');
  useEffect(() => { const id = setTimeout(() => setDebounced(q.trim()), 380); return () => clearTimeout(id); }, [q]);
  const { data, err } = useLive(async () => {
    if (!debounced) return null;
    const [songs, albums, artists] = await Promise.all([
      searchSongs(debounced, 30).catch(() => [] as Track[]),
      searchAlbums(debounced, 18).catch(() => [] as Album[]),
      searchArtists(debounced, 12).catch(() => [] as Artist[]),
    ]);
    let merged = songs;
    if (songs.length < 6) { // Audius fills catalogue gaps, clearly still full songs
      const extra = await searchAudius(debounced, 10).catch(() => [] as Track[]);
      const have = new Set(songs.map((s) => s.title.toLowerCase()));
      merged = [...songs, ...extra.filter((x) => !have.has(x.title.toLowerCase()))];
    }
    return { songs: merged, albums, artists };
  }, [debounced]);
  const chips = ['Believer', 'Shape of You', 'Kesariya', 'Blinding Lights', 'Perfect', 'Starboy'];
  return (
    <div className="page">
      <h1 className="page-title">{t.search}</h1>
      <label className="search-box">
        <Icon name="search" size={20} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.searchPh}
          autoFocus={!initial} enterKeyHint="search" aria-label={t.search} />
        {q && <button onClick={() => setQ('')} aria-label="Clear"><Icon name="x" size={17} /></button>}
      </label>
      {!debounced && <>
        <p className="hint">{t.searchHint}</p>
        <div className="mood-row">{chips.map((c) => <button key={c} className="mood-chip" onClick={() => setQ(c)}>{c}</button>)}</div>
      </>}
      {debounced && !data && !err && <Skeletons n={7} />}
      {err && <p className="hint">{t.error}</p>}
      {data && <>
        <div className="segmented" role="tablist">
          {(['songs', 'albums', 'artists'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'seg active' : 'seg'} onClick={() => setTab(k)}>
              {k === 'songs' ? t.songs : k === 'albums' ? t.albums.split(' ')[0] : t.artists}
            </button>
          ))}
        </div>
        {tab === 'songs' && (data.songs.length
          ? <div className="rows">{data.songs.map((tr) => <TrackRow key={tr.id} track={tr} list={data.songs} ctx={ctx} />)}</div>
          : <p className="hint">{t.noResults}</p>)}
        {tab === 'albums' && (data.albums.length
          ? <div className="album-grid">{data.albums.map((a) => <AlbumCard key={a.id} album={a} ctx={ctx} />)}</div>
          : <p className="hint">{t.noResults}</p>)}
        {tab === 'artists' && (data.artists.length
          ? <div className="artist-grid">{data.artists.map((a) => <ArtistCard key={a.id} artist={a} ctx={ctx} />)}</div>
          : <p className="hint">{t.noResults}</p>)}
      </>}
    </div>
  );
}

/* ---------- Artist / Album ---------- */
function ArtistView({ t, lang, go, openMenu, id }: Ctx & { id: string }) {
  const ctx = { t, lang, go, openMenu };
  const { data, err } = useLive<ArtistPage>(() => getArtist(id), [id]);
  const playTracks = usePlayer((s) => s.playTracks);
  if (!data) return <div className="page">{err ? <p className="hint">{t.error}</p> : <><div className="skel skel-hero" /><Skeletons /></>}</div>;
  const a = data.artist;
  return (
    <div className="page">
      <header className="detail-head">
        <Cover src={a.cover} alt={a.name} className="detail-art round" />
        <div>
          <p className="kicker accent">{t.artists}</p>
          <h1 className="detail-title">{a.name}</h1>
          {a.followers ? <p className="detail-sub">{Intl.NumberFormat(lang === 'ar' ? 'ar' : 'en', { notation: 'compact' }).format(a.followers)} {t.followers}</p> : null}
          <div className="hero-actions">
            <button className="btn-primary" onClick={() => playTracks(data.topSongs, 0)}><Icon name="play" size={18} />{t.play}</button>
            <button className="btn-ghost" onClick={() => playTracks(data.topSongs, 0, true)}><Icon name="shuffle" size={18} />{t.shufflePlay}</button>
          </div>
        </div>
      </header>
      <section><ShelfHead title={t.topSongs} />
        <div className="rows">{data.topSongs.map((tr, i) => <TrackRow key={tr.id} track={tr} list={data.topSongs} rank={i + 1} ctx={ctx} />)}</div>
      </section>
      {data.topAlbums.length > 0 && <section><ShelfHead title={t.discography} />
        <div className="hscroll">{data.topAlbums.map((al) => <AlbumCard key={al.id} album={al} ctx={ctx} big />)}</div></section>}
      {data.singles.length > 0 && <section><ShelfHead title={t.singles} />
        <div className="hscroll">{data.singles.slice(0, 12).map((al) => <AlbumCard key={al.id} album={al} ctx={ctx} />)}</div></section>}
      {data.similar.length > 0 && <section><ShelfHead title={t.similar} />
        <div className="hscroll">{data.similar.map((s) => <ArtistCard key={s.id} artist={s} ctx={ctx} />)}</div></section>}
    </div>
  );
}
function AlbumView({ t, lang, go, openMenu, id }: Ctx & { id: string }) {
  const ctx = { t, lang, go, openMenu };
  const { data, err } = useLive<AlbumPage>(() => getAlbum(id), [id]);
  const playTracks = usePlayer((s) => s.playTracks);
  if (!data) return <div className="page">{err ? <p className="hint">{t.error}</p> : <><div className="skel skel-hero" /><Skeletons /></>}</div>;
  const a = data.album;
  const total = data.songs.reduce((s, x) => s + x.duration, 0);
  return (
    <div className="page">
      <header className="detail-head">
        <Cover src={a.cover} alt={a.name} className="detail-art" />
        <div>
          <p className="kicker accent">{a.year || ''}{a.language ? ` · ${a.language}` : ''}</p>
          <h1 className="detail-title">{a.name}</h1>
          <button className="detail-artist" onClick={() => a.artistId && go({ name: 'artist', id: a.artistId })}>{a.artist}</button>
          <p className="detail-sub">{data.songs.length} {t.tracks} · {fmtTime(total)}</p>
          <div className="hero-actions">
            <button className="btn-primary" onClick={() => playTracks(data.songs, 0)}><Icon name="play" size={18} />{t.play}</button>
            <button className="btn-ghost" onClick={() => playTracks(data.songs, 0, true)}><Icon name="shuffle" size={18} />{t.shufflePlay}</button>
          </div>
        </div>
      </header>
      <div className="rows">{data.songs.map((tr, i) => <TrackRow key={tr.id} track={tr} list={data.songs} rank={i + 1} ctx={ctx} />)}</div>
    </div>
  );
}

/* ---------- Library ---------- */
function useFavorites() {
  const [favs, setFavs] = useState<Track[]>([]);
  const reload = useCallback(() => { void db.favorites.orderBy('at').reverse().toArray().then((r) => setFavs(r.map((x) => x.track))); }, []);
  useEffect(reload, [reload]);
  return { favs, reload };
}
function Library({ t, lang, go, theme, setTheme, setLang }: Ctx & {
  theme: string; setTheme: (s: string) => void; setLang: (l: Lang) => void;
}) {
  const { favs } = useFavorites();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [histCount, setHistCount] = useState(0);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const quality = usePlayer((s) => s.quality);
  const setQuality = usePlayer((s) => s.setQuality);
  const reload = useCallback(() => {
    void db.playlists.orderBy('createdAt').reverse().toArray().then(setPlaylists);
    void db.history.count().then(setHistCount);
  }, []);
  useEffect(reload, [reload]);
  const create = async () => {
    if (!name.trim()) return;
    await db.playlists.add({ name: name.trim(), createdAt: Date.now(), tracks: [] });
    setName(''); setCreating(false); reload();
  };
  return (
    <div className="page">
      <h1 className="page-title">{t.library}</h1>
      <div className="lib-cards">
        <button className="lib-card accent-card" onClick={() => go({ name: 'favorites' })}>
          <Icon name="heartFill" size={26} /><span className="lib-card-title">{t.favorites}</span>
          <span className="lib-card-sub">{favs.length} {t.tracks}</span>
        </button>
        <button className="lib-card" onClick={() => go({ name: 'history' })}>
          <Icon name="disc" size={26} /><span className="lib-card-title">{t.history}</span>
          <span className="lib-card-sub">{histCount} {t.tracks}</span>
        </button>
      </div>
      <div className="shelf-head row-head"><h2>{t.playlists}</h2>
        <button className="pill-btn" onClick={() => setCreating(!creating)}><Icon name="plus" size={16} />{t.newPlaylist}</button></div>
      {creating && (
        <div className="create-row">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.name} autoFocus
            onKeyDown={(e) => e.key === 'Enter' && void create()} aria-label={t.name} />
          <button className="btn-primary sm" onClick={() => void create()}>{t.create}</button>
        </div>
      )}
      {playlists.length === 0 && !creating && <p className="hint">{t.emptyPl}</p>}
      <div className="rows">
        {playlists.map((p) => (
          <button key={p.id} className="pl-row" onClick={() => go({ name: 'playlist', id: p.id! })}>
            <span className="pl-art">{p.tracks[0] ? <Cover src={p.tracks[0].cover} alt="" /> : <Icon name="queue" size={24} />}</span>
            <span className="row-text"><span className="row-title">{p.name}</span>
              <span className="row-sub">{p.tracks.length} {t.tracks}</span></span>
            <Icon name="chevR" size={19} className="rtl-flip dim" />
          </button>
        ))}
      </div>

      <section className="settings">
        <ShelfHead title={t.quality} />
        <div className="segmented">
          {(['96kbps', '160kbps', '320kbps'] as Quality[]).map((q) => (
            <button key={q} className={quality === q ? 'seg active' : 'seg'} onClick={() => setQuality(q)}>{q.replace('kbps', ' kbps')}</button>
          ))}
        </div>
        <ShelfHead title={t.theme} />
        <div className="segmented">
          <button className={theme === 'light' ? 'seg active' : 'seg'} onClick={() => setTheme('light')}><Icon name="sun" size={16} />{t.light}</button>
          <button className={theme === 'dark' ? 'seg active' : 'seg'} onClick={() => setTheme('dark')}><Icon name="moon" size={16} />{t.dark}</button>
        </div>
        <ShelfHead title={t.language} />
        <div className="segmented">
          <button className={lang === 'en' ? 'seg active' : 'seg'} onClick={() => setLang('en')}>English</button>
          <button className={lang === 'ar' ? 'seg active' : 'seg'} onClick={() => setLang('ar')}>العربية</button>
        </div>
      </section>
    </div>
  );
}
function PlaylistView({ t, lang, go, openMenu, id }: Ctx & { id: number }) {
  const ctx = { t, lang, go, openMenu };
  const [pl, setPl] = useState<Playlist | null>(null);
  const playTracks = usePlayer((s) => s.playTracks);
  const reload = useCallback(() => { void db.playlists.get(id).then((p) => setPl(p || null)); }, [id]);
  useEffect(reload, [reload]);
  if (!pl) return <div className="page"><Skeletons /></div>;
  const removeAt = async (i: number) => {
    const tracks = pl.tracks.filter((_, x) => x !== i);
    await db.playlists.update(id, { tracks }); reload();
  };
  return (
    <div className="page">
      <header className="detail-head">
        <span className="detail-art pl-big">{pl.tracks[0] ? <Cover src={pl.tracks[0].cover} alt="" className="fill" /> : <Icon name="queue" size={54} />}</span>
        <div><p className="kicker accent">{t.playlists}</p><h1 className="detail-title">{pl.name}</h1>
          <p className="detail-sub">{pl.tracks.length} {t.tracks}</p>
          {pl.tracks.length > 0 && <div className="hero-actions">
            <button className="btn-primary" onClick={() => playTracks(pl.tracks, 0)}><Icon name="play" size={18} />{t.play}</button>
            <button className="btn-ghost" onClick={() => playTracks(pl.tracks, 0, true)}><Icon name="shuffle" size={18} />{t.shufflePlay}</button>
          </div>}
        </div>
      </header>
      {pl.tracks.length === 0 ? <p className="hint">{t.emptyPl}</p>
        : <div className="rows">{pl.tracks.map((tr, i) => (
          <TrackRow key={`${tr.id}-${i}`} track={tr} list={pl.tracks} ctx={ctx} onRemove={() => void removeAt(i)} />))}</div>}
    </div>
  );
}
function CollectionView({ t, lang, go, openMenu, kind }: Ctx & { kind: 'favorites' | 'history' }) {
  const ctx = { t, lang, go, openMenu };
  const [tracks, setTracks] = useState<Track[]>([]);
  const playTracks = usePlayer((s) => s.playTracks);
  useEffect(() => {
    const table = kind === 'favorites' ? db.favorites : db.history;
    void table.orderBy('at').reverse().toArray().then((r) => setTracks(r.map((x) => x.track)));
  }, [kind]);
  return (
    <div className="page">
      <h1 className="page-title">{kind === 'favorites' ? t.favorites : t.history}</h1>
      {tracks.length > 0 && <div className="hero-actions" style={{ marginBottom: 22 }}>
        <button className="btn-primary" onClick={() => playTracks(tracks, 0)}><Icon name="play" size={18} />{t.play}</button>
        <button className="btn-ghost" onClick={() => playTracks(tracks, 0, true)}><Icon name="shuffle" size={18} />{t.shufflePlay}</button>
      </div>}
      {tracks.length === 0
        ? <p className="hint">{kind === 'favorites' ? t.emptyFav : t.emptyHist}</p>
        : <div className="rows">{tracks.map((tr) => <TrackRow key={tr.id} track={tr} list={tracks} ctx={ctx} />)}</div>}
    </div>
  );
}

/* ---------- Player chrome ---------- */
function Progress({ big }: { big?: boolean }) {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const seek = usePlayer((s) => s.seek);
  const [scrub, setScrub] = useState<number | null>(null); // preview while dragging, commit on release
  const value = scrub ?? position;
  const pct = duration ? Math.min(100, (value / duration) * 100) : 0;
  return (
    <div className={big ? 'progress big' : 'progress'}>
      <input type="range" min={0} max={duration || 0} step={0.1} value={value}
        aria-label="Seek"
        style={{ '--pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => setScrub(Number(e.target.value))}
        onPointerUp={() => { if (scrub != null) { seek(scrub); setScrub(null); } }}
        onKeyUp={() => { if (scrub != null) { seek(scrub); setScrub(null); } }} />
      {big && <div className="times"><span>{fmtTime(value)}</span><span>-{fmtTime(Math.max(0, duration - value))}</span></div>}
    </div>
  );
}
function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const current = useCurrent()!;
  const playing = usePlayer((s) => s.playing);
  const loading = usePlayer((s) => s.loading);
  const toggle = usePlayer((s) => s.toggle);
  const next = usePlayer((s) => s.next);
  return (
    <div className="mini glass">
      <Progress />
      <button className="mini-main" onClick={onOpen}>
        <Cover src={current.cover} alt="" className={playing ? 'spin-slow' : ''} />
        <span className="row-text">
          <span className="row-title">{current.title}</span>
          <span className="row-sub">{current.artist}</span>
        </span>
      </button>
      <button className="mini-btn" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
        {loading ? <span className="spinner" /> : <Icon name={playing ? 'pause' : 'play'} size={26} />}
      </button>
      <button className="mini-btn" onClick={() => next()} aria-label="Next"><Icon name="next" size={24} /></button>
    </div>
  );
}

function NowPlaying({ t, go, close, openMenu }: { t: Strings; go: (r: Route) => void; close: () => void; openMenu: (t: Track) => void }) {
  const current = useCurrent()!;
  const playing = usePlayer((s) => s.playing);
  const loading = usePlayer((s) => s.loading);
  const { toggle, next, prev, shuffle, setShuffle, repeat, cycleRepeat, queue, index, jumpTo } = usePlayer();
  const position = usePlayer((s) => s.position);
  const [panel, setPanel] = useState<'none' | 'lyrics' | 'queue'>('none');
  const [lyrics, setLyrics] = useState<LyricLine[] | null | 'loading'>('loading');
  const [fav, setFav] = useState(false);
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef<number | null>(null);
  const lyricsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLyrics('loading');
    void fetchLyrics(current.title, current.artist, current.duration).then(setLyrics);
    void db.favorites.get(current.id).then((r) => setFav(!!r));
  }, [current.id, current.title, current.artist, current.duration]);
  const activeLine = useMemo(() => {
    if (!Array.isArray(lyrics)) return -1;
    let idx = -1;
    lyrics.forEach((l, i) => { if (l.time >= 0 && l.time <= position) idx = i; });
    return idx;
  }, [lyrics, position]);
  useEffect(() => {
    lyricsRef.current?.querySelector('.lyric.active')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeLine, panel]);
  const toggleFav = async () => {
    if (fav) await db.favorites.delete(current.id);
    else await db.favorites.put({ trackId: current.id, track: current, at: Date.now() });
    setFav(!fav);
  };
  return (
    <div className="now" role="dialog" aria-label={t.nowPlaying}
      style={{ transform: dragY ? `translateY(${dragY}px)` : undefined }}>
      <div className="now-bg" style={{ backgroundImage: current.cover ? `url(${current.cover})` : undefined }} />
      <div className="now-inner">
        <div className="now-top"
          onPointerDown={(e) => { dragStart.current = e.clientY; }}
          onPointerMove={(e) => { if (dragStart.current != null) setDragY(Math.max(0, e.clientY - dragStart.current)); }}
          onPointerUp={() => { if (dragY > 110) close(); setDragY(0); dragStart.current = null; }}>
          <button className="icon-btn light" onClick={close} aria-label="Close"><Icon name="chevD" size={26} /></button>
          <span className="now-kicker">{t.nowPlaying}{current.album ? ` · ${current.album}` : ''}</span>
          <button className="icon-btn light" onClick={() => openMenu(current)} aria-label="More"><Icon name="dots" size={22} /></button>
        </div>

        {panel === 'none' && (
          <div className="now-art-wrap">
            <img className={`now-art ${playing ? 'playing' : ''}`} src={current.cover} alt={current.album || current.title} />
          </div>
        )}
        {panel === 'lyrics' && (
          <div className="lyrics" ref={lyricsRef}>
            {lyrics === 'loading' && <p className="lyric dim">…</p>}
            {lyrics === null && <p className="lyric dim">{t.noLyrics}</p>}
            {Array.isArray(lyrics) && lyrics.map((l, i) => (
              <p key={i} className={`lyric ${i === activeLine ? 'active' : ''} ${l.time >= 0 && l.time < position && i !== activeLine ? 'past' : ''}`}>{l.text || '♪'}</p>
            ))}
          </div>
        )}
        {panel === 'queue' && (
          <div className="now-queue">
            <h3>{t.upNext}</h3>
            {queue.map((tr, i) => (
              <button key={`${tr.id}-${i}`} className={`queue-row ${i === index ? 'current' : ''}`} onClick={() => jumpTo(i)}>
                <Cover src={tr.cover} alt="" />
                <span className="row-text"><span className="row-title">{tr.title}</span>
                  <span className="row-sub">{tr.artist}</span></span>
                {i === index && playing ? <EqBars /> : <span className="row-dur">{fmtTime(tr.duration)}</span>}
              </button>
            ))}
          </div>
        )}

        <div className="now-meta">
          <div className="row-text">
            <h2 className="now-title">{current.title}</h2>
            <button className="now-artist" onClick={() => { if (current.artistId) { close(); go({ name: 'artist', id: current.artistId }); } }}>
              {current.artist}
            </button>
          </div>
          <button className={`icon-btn light ${fav ? 'fav-on' : ''}`} onClick={() => void toggleFav()} aria-label={t.favorites}>
            <Icon name={fav ? 'heartFill' : 'heart'} size={26} />
          </button>
        </div>
        <Progress big />
        <div className="now-controls">
          <button className={`ctl small ${shuffle ? 'on' : ''}`} onClick={() => setShuffle(!shuffle)} aria-label="Shuffle"><Icon name="shuffle" size={21} /></button>
          <button className="ctl" onClick={prev} aria-label="Previous"><Icon name="prev" size={34} /></button>
          <button className="ctl play-big" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
            {loading ? <span className="spinner dark" /> : <Icon name={playing ? 'pause' : 'play'} size={36} />}
          </button>
          <button className="ctl" onClick={() => next()} aria-label="Next"><Icon name="next" size={34} /></button>
          <button className={`ctl small ${repeat !== 'off' ? 'on' : ''}`} onClick={cycleRepeat} aria-label="Repeat">
            <Icon name="repeat" size={21} />{repeat === 'one' && <span className="repeat-one">1</span>}
          </button>
        </div>
        <div className="now-panels">
          <button className={panel === 'lyrics' ? 'panel-btn on' : 'panel-btn'} onClick={() => setPanel(panel === 'lyrics' ? 'none' : 'lyrics')}>
            <Icon name="lyrics" size={20} />{t.lyrics}
          </button>
          <button className={panel === 'queue' ? 'panel-btn on' : 'panel-btn'} onClick={() => setPanel(panel === 'queue' ? 'none' : 'queue')}>
            <Icon name="queue" size={20} />{t.queue}
          </button>
          <button className="panel-btn" onClick={() => {
            const url = location.href;
            if (navigator.share) void navigator.share({ title: `${current.title} — ${current.artist}`, url }).catch(() => {});
            else void navigator.clipboard?.writeText(url);
          }}><Icon name="share" size={20} /></button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Track menu sheet ---------- */
function TrackMenu({ t, track, go, close }: { t: Strings; track: Track; go: (r: Route) => void; close: () => void }) {
  const [fav, setFav] = useState(false);
  const [picking, setPicking] = useState(false);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [added, setAdded] = useState<number | null>(null);
  const enqueueNext = usePlayer((s) => s.enqueueNext);
  const startRadio = usePlayer((s) => s.startRadio);
  useEffect(() => {
    void db.favorites.get(track.id).then((r) => setFav(!!r));
    void db.playlists.orderBy('createdAt').reverse().toArray().then(setPlaylists);
  }, [track.id]);
  const toggleFav = async () => {
    if (fav) await db.favorites.delete(track.id);
    else await db.favorites.put({ trackId: track.id, track, at: Date.now() });
    setFav(!fav);
  };
  const addTo = async (p: Playlist) => {
    if (!p.tracks.some((x) => x.id === track.id))
      await db.playlists.update(p.id!, { tracks: [...p.tracks, track] });
    setAdded(p.id!); setTimeout(close, 650);
  };
  const item = (icon: string, label: string, fn: () => void) => (
    <button className="sheet-item" onClick={fn}><Icon name={icon} size={21} />{label}</button>
  );
  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet glass-strong" role="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <Cover src={track.cover} alt="" />
          <span className="row-text"><span className="row-title">{track.title}</span>
            <span className="row-sub">{track.artist} · {fmtTime(track.duration)}</span></span>
          <button className="icon-btn" onClick={close} aria-label="Close"><Icon name="x" size={20} /></button>
        </div>
        {!picking ? <>
          {item(fav ? 'heartFill' : 'heart', t.favorites, () => void toggleFav())}
          {item('queue', t.addQueue, () => { enqueueNext(track); close(); })}
          {item('radio', t.startRadio, () => { void startRadio(track); close(); })}
          {item('plus', t.addPlaylist, () => setPicking(true))}
          {track.artistId && item('search', t.goArtist, () => { close(); go({ name: 'artist', id: track.artistId! }); })}
          {track.albumId && item('disc', t.goAlbum, () => { close(); go({ name: 'album', id: track.albumId! }); })}
        </> : <>
          {playlists.length === 0 && <p className="hint">{t.emptyPl}</p>}
          {playlists.map((p) => (
            <button key={p.id} className="sheet-item" onClick={() => void addTo(p)}>
              <Icon name={added === p.id ? 'check' : 'queue'} size={21} />{p.name}
              <span className="row-sub" style={{ marginInlineStart: 'auto' }}>{p.tracks.length}</span>
            </button>
          ))}
        </>}
      </div>
    </div>
  );
}
