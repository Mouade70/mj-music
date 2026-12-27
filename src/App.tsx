import {useEffect, useMemo, useRef, useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import type {Track} from './engine/types'
import {fmtTime} from './engine/types'
import {homeData, searchSongs, suggestions} from './engine/innertube'
import {usePlayer} from './engine/store'
import {library, type PlaylistRow} from './engine/db'
import {fetchLyrics, type Lyrics} from './engine/lyrics'
import * as I from './ui/icons'

type View = 'home' | 'search' | 'library'
type Lang = 'en' | 'ar'

const T = {
  en: {
    home: 'Home', search: 'Search', library: 'Library', goodMorning: 'Good morning',
    goodAfternoon: 'Good afternoon', goodEvening: 'Good evening',
    trending: 'Trending now', quickPicks: 'Quick picks', newReleases: 'New & hot',
    independent: 'Independent (Audius)', continueListening: 'Continue listening',
    searchPlaceholder: 'Search songs, artists…', recentSearches: 'Recent searches',
    liked: 'Liked songs', playlists: 'Playlists', recentlyPlayed: 'Recently played',
    newPlaylist: 'New playlist', create: 'Create', playlistName: 'Playlist name',
    emptyLibrary: 'Nothing here yet. Like a song or play something and it will show up.',
    noResults: 'No songs found. Try another search.',
    searching: 'Searching the full catalog…', loading: 'Loading…',
    playNext: 'Play next', addQueue: 'Add to queue', startRadio: 'Start radio',
    addPlaylist: 'Add to playlist', like: 'Like', unlike: 'Remove from liked',
    queue: 'Queue', lyrics: 'Lyrics', noLyrics: 'No lyrics found for this song.',
    settings: 'Settings', theme: 'Theme', dark: 'Dark', light: 'Light',
    accent: 'Accent', language: 'Language', fullSongs: 'Full songs only — no previews',
    addedQueue: 'Added to queue', willPlayNext: 'Will play next', addedPlaylist: 'Added to playlist',
    radioStarted: 'Radio started', songs: 'songs', back: 'Back', delete: 'Delete',
    sourceNote: 'Catalog: YouTube Music · Streams: Innertube / Piped / Audius',
  },
  ar: {
    home: 'الرئيسية', search: 'بحث', library: 'المكتبة', goodMorning: 'صباح الخير',
    goodAfternoon: 'نهارك سعيد', goodEvening: 'مساء الخير',
    trending: 'الأكثر رواجًا', quickPicks: 'اختيارات سريعة', newReleases: 'جديد ورائج',
    independent: 'مستقل (Audius)', continueListening: 'تابع الاستماع',
    searchPlaceholder: 'ابحث عن أغاني، فنانين…', recentSearches: 'عمليات بحث سابقة',
    liked: 'الأغاني المعجبة', playlists: 'قوائم التشغيل', recentlyPlayed: 'شُغّلت مؤخرًا',
    newPlaylist: 'قائمة جديدة', create: 'إنشاء', playlistName: 'اسم القائمة',
    emptyLibrary: 'لا شيء هنا بعد. أعجب بأغنية أو شغّل شيئًا وسيظهر هنا.',
    noResults: 'لا أغاني. جرّب بحثًا آخر.',
    searching: 'جارٍ البحث في الكتالوج الكامل…', loading: 'جارٍ التحميل…',
    playNext: 'تشغيل التالي', addQueue: 'إضافة إلى القائمة', startRadio: 'بدء الراديو',
    addPlaylist: 'إضافة إلى قائمة', like: 'إعجاب', unlike: 'إزالة من المعجبة',
    queue: 'قائمة التشغيل', lyrics: 'الكلمات', noLyrics: 'لا كلمات لهذه الأغنية.',
    settings: 'الإعدادات', theme: 'المظهر', dark: 'داكن', light: 'فاتح',
    accent: 'اللون', language: 'اللغة', fullSongs: 'أغاني كاملة فقط — بلا مقاطع تجريبية',
    addedQueue: 'أُضيفت إلى القائمة', willPlayNext: 'ستُشغّل تاليًا', addedPlaylist: 'أُضيفت إلى القائمة',
    radioStarted: 'بدأ الراديو', songs: 'أغنية', back: 'رجوع', delete: 'حذف',
    sourceNote: 'الكتالوج: YouTube Music · البث: Innertube / Piped / Audius',
  },
} as const

const CHIPS = ['Top hits', 'Arabic hits', 'Raï', 'Phonk', 'Lo-fi', 'Workout', 'Chill', '90s classics', 'Amapiano', 'French rap']

function useLocal<T extends string>(key: string, init: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (localStorage.getItem(key) as T) || init)
  return [v, (next: T) => { localStorage.setItem(key, next); setV(next) }]
}

export default function App() {
  const [view, setView] = useState<View>('home')
  const [npOpen, setNpOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [menuTrack, setMenuTrack] = useState<Track | null>(null)
  const [toast, setToast] = useState('')
  const [theme, setTheme] = useLocal<string>('mj-theme', 'dark')
  const [accent, setAccent] = useLocal<string>('mj-accent', 'teal')
  const [lang, setLang] = useLocal<Lang>('mj-lang', 'en')
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set())
  const [searchSeed, setSearchSeed] = useState('')
  const t = T[lang]
  const player = usePlayer()

  useEffect(() => { library.likedIds().then(setLikedIds).catch(() => {}) }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.accent = accent
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0b0f0e' : '#f4f6f5')
  }, [theme, accent])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(''), 2600)
    return () => clearTimeout(id)
  }, [toast])
  useEffect(() => {
    if (player.error) setToast(player.error)
  }, [player.error])

  const toggleLike = async (track: Track) => {
    const now = await library.toggleLike(track)
    setLikedIds(prev => {
      const next = new Set(prev)
      if (now) next.add(track.id); else next.delete(track.id)
      return next
    })
  }

  const openSearch = (q: string) => { setSearchSeed(q); setView('search') }
  const ctx = {t, lang, likedIds, toggleLike, setMenuTrack, setToast, openSearch}

  return (
    <div className="app" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><I.IconMusic size={20}/></span>MJ Music</div>
        <nav>
          <NavBtn active={view === 'home'} onClick={() => setView('home')} icon={<I.IconHome/>} label={t.home}/>
          <NavBtn active={view === 'search'} onClick={() => setView('search')} icon={<I.IconSearch/>} label={t.search}/>
          <NavBtn active={view === 'library'} onClick={() => setView('library')} icon={<I.IconLibrary/>} label={t.library}/>
        </nav>
        <button className="side-settings" onClick={() => setSettingsOpen(true)}>
          <I.IconSettings size={20}/> {t.settings}
        </button>
        <p className="side-note">{t.fullSongs}</p>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="brand mobile-only"><span className="brand-mark"><I.IconMusic size={18}/></span>MJ Music</div>
          <span className="topbar-note desktop-only">{t.fullSongs}</span>
          <button className="icon-btn" aria-label={t.settings} onClick={() => setSettingsOpen(true)}>
            <I.IconSettings size={21}/>
          </button>
        </header>

        {view === 'home' && <HomeView ctx={ctx}/>}
        {view === 'search' && <SearchView ctx={ctx} seed={searchSeed} key={searchSeed}/>}
        {view === 'library' && <LibraryView ctx={ctx}/>}
      </main>

      {player.current && !npOpen && (
        <MiniPlayer onOpen={() => setNpOpen(true)} liked={likedIds.has(player.current.id)}
          onLike={() => player.current && toggleLike(player.current)}/>
      )}

      <nav className="bottom-nav">
        <NavBtn active={view === 'home'} onClick={() => setView('home')} icon={<I.IconHome/>} label={t.home}/>
        <NavBtn active={view === 'search'} onClick={() => setView('search')} icon={<I.IconSearch/>} label={t.search}/>
        <NavBtn active={view === 'library'} onClick={() => setView('library')} icon={<I.IconLibrary/>} label={t.library}/>
      </nav>

      {player.embedMode && player.current && (
        <div className="yt-dock" aria-label="YouTube player">
          <div id="mj-yt-embed"/>
        </div>
      )}
      {npOpen && player.current && (
        <NowPlaying ctx={ctx} onClose={() => setNpOpen(false)}/>
      )}
      {menuTrack && (
        <TrackMenu ctx={ctx} track={menuTrack} onClose={() => setMenuTrack(null)}/>
      )}
      {settingsOpen && (
        <SettingsSheet t={t} theme={theme} setTheme={setTheme} accent={accent}
          setAccent={setAccent} lang={lang} setLang={setLang} onClose={() => setSettingsOpen(false)}/>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

interface Ctx {
  t: typeof T.en | typeof T.ar
  lang: Lang
  likedIds: Set<string>
  toggleLike: (t: Track) => void
  setMenuTrack: (t: Track | null) => void
  setToast: (s: string) => void
  openSearch: (q: string) => void
}

function NavBtn({active, onClick, icon, label}: {active: boolean; onClick: () => void; icon: React.ReactNode; label: string}) {
  return (
    <button className={`nav-btn ${active ? 'active' : ''}`} onClick={onClick} aria-current={active}>
      {icon}<span>{label}</span>
    </button>
  )
}

function Artwork({track, className}: {track: Track; className?: string}) {
  const [stage, setStage] = useState(0)
  if (!track.artwork || stage > 1) {
    return <div className={`art art-fallback ${className || ''}`}><I.IconMusic size={22}/></div>
  }
  const src = stage === 0 ? track.artwork : `/api/proxy?url=${encodeURIComponent(track.artwork)}`
  return <img className={`art ${className || ''}`} src={src} alt="" loading="lazy"
    onError={() => setStage(s => s + 1)} referrerPolicy="no-referrer"/>
}

function SongRow({ctx, track, list, rank}: {ctx: Ctx; track: Track; list: Track[]; rank?: number}) {
  const player = usePlayer()
  const isCurrent = player.current?.id === track.id
  return (
    <div className={`song-row ${isCurrent ? 'current' : ''}`}
      onClick={() => player.playTrack(track, list)}>
      {rank != null && <span className="rank">{rank}</span>}
      <Artwork track={track} className="art-row"/>
      <div className="song-meta">
        <div className="song-title">{track.title}</div>
        <div className="song-sub">{track.artist}{track.album ? ` · ${track.album}` : ''}</div>
      </div>
      {isCurrent && player.playing && (
        <span className="eq" aria-hidden="true"><i/><i/><i/></span>
      )}
      <span className="song-dur">{track.duration ? fmtTime(track.duration) : ''}</span>
      <button className={`icon-btn small ${ctx.likedIds.has(track.id) ? 'liked' : ''}`}
        aria-label={ctx.t.like}
        onClick={e => { e.stopPropagation(); ctx.toggleLike(track) }}>
        {ctx.likedIds.has(track.id) ? <I.IconHeartFill size={19}/> : <I.IconHeart size={19}/>}
      </button>
      <button className="icon-btn small" aria-label="More"
        onClick={e => { e.stopPropagation(); ctx.setMenuTrack(track) }}>
        <I.IconMore size={19}/>
      </button>
    </div>
  )
}

function Shelf({title, tracks, icon}: {ctx?: Ctx; title: string; tracks: Track[]; icon?: React.ReactNode}) {
  const player = usePlayer()
  if (!tracks.length) return null
  return (
    <section className="shelf">
      <h2 className="shelf-title">{icon}{title}</h2>
      <div className="shelf-scroll">
        {tracks.map(track => (
          <button key={track.id} className="card" onClick={() => player.playTrack(track, tracks)}>
            <Artwork track={track} className="art-card"/>
            <span className="card-play"><I.IconPlay size={18}/></span>
            <span className="card-title">{track.title}</span>
            <span className="card-sub">{track.artist}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

function HomeView({ctx}: {ctx: Ctx}) {
  const player = usePlayer()
  const {data, isLoading, isError} = useQuery({queryKey: ['home'], queryFn: homeData})
  const {data: recent = []} = useQuery({
    queryKey: ['recent', player.current?.id],
    queryFn: () => library.recentTracks(12),
  })
  const hour = new Date().getHours()
  const greeting = hour < 12 ? ctx.t.goodMorning : hour < 18 ? ctx.t.goodAfternoon : ctx.t.goodEvening
  const hero = data?.trending[0]

  return (
    <div className="view">
      <h1 className="greeting">{greeting}</h1>
      <div className="chips">
        {CHIPS.map(c => (
          <button key={c} className="chip" onClick={() => ctx.openSearch(c)}>{c}</button>
        ))}
      </div>

      {isLoading && <div className="skeleton-wrap"><div className="skeleton hero-sk"/><div className="skeleton row-sk"/><div className="skeleton row-sk"/></div>}
      {isError && <p className="empty">Could not load the catalog. Check your connection and reopen.</p>}

      {hero && (
        <button className="hero" onClick={() => player.playTrack(hero, data!.trending)}>
          <Artwork track={hero} className="hero-art"/>
          <span className="hero-shade"/>
          <span className="hero-text">
            <span className="hero-kicker"><I.IconFlame size={15}/> {ctx.t.trending}</span>
            <span className="hero-title">{hero.title}</span>
            <span className="hero-sub">{hero.artist}</span>
          </span>
          <span className="hero-play"><I.IconPlay size={22}/></span>
        </button>
      )}

      {recent.length > 0 && (
        <section className="shelf">
          <h2 className="shelf-title"><I.IconClock size={19}/>{ctx.t.continueListening}</h2>
          <div className="song-list">
            {recent.slice(0, 5).map(track => (
              <SongRow key={track.id} ctx={ctx} track={track} list={recent}/>
            ))}
          </div>
        </section>
      )}

      {data && data.trending.length > 1 && (
        <section className="shelf">
          <h2 className="shelf-title"><I.IconSpark size={19}/>{ctx.t.quickPicks}</h2>
          <div className="song-list two-col">
            {data.trending.slice(1, 9).map(track => (
              <SongRow key={track.id} ctx={ctx} track={track} list={data.trending}/>
            ))}
          </div>
        </section>
      )}

      {data && <Shelf ctx={ctx} title={ctx.t.trending} tracks={data.trending.slice(0, 16)} icon={<I.IconFlame size={19}/>}/>}
      {data && <Shelf ctx={ctx} title={ctx.t.newReleases} tracks={data.newReleases.slice(0, 16)}/>}
      {data && <Shelf ctx={ctx} title={ctx.t.independent} tracks={data.independent.slice(0, 16)}/>}
      <p className="source-note">{ctx.t.sourceNote}</p>
    </div>
  )
}

function SearchView({ctx, seed}: {ctx: Ctx; seed: string}) {
  const [q, setQ] = useState(seed)
  const [submitted, setSubmitted] = useState(seed)
  const [sugg, setSugg] = useState<string[]>([])
  const [focused, setFocused] = useState(false)
  const {data: recentSearches = []} = useQuery({queryKey: ['searches'], queryFn: () => library.recentSearches()})
  const {data, isFetching} = useQuery({
    queryKey: ['search', submitted],
    queryFn: () => searchSongs(submitted),
    enabled: submitted.trim().length > 1,
  })

  useEffect(() => {
    if (!focused || q.trim().length < 2 || q === submitted) { setSugg([]); return }
    const id = setTimeout(() => { suggestions(q).then(setSugg).catch(() => setSugg([])) }, 250)
    return () => clearTimeout(id)
  }, [q, focused, submitted])

  const run = (value: string) => {
    setQ(value); setSubmitted(value); setSugg([])
    library.addSearch(value).catch(() => {})
  }

  return (
    <div className="view">
      <h1 className="greeting">{ctx.t.search}</h1>
      <div className="search-box">
        <I.IconSearch size={20}/>
        <input value={q} autoFocus={!seed}
          placeholder={ctx.t.searchPlaceholder}
          onChange={e => setQ(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 180)}
          onKeyDown={e => { if (e.key === 'Enter') run(q) }}/>
        {q && <button className="icon-btn small" aria-label="Clear" onClick={() => { setQ(''); setSubmitted('') }}><I.IconX size={17}/></button>}
      </div>

      {sugg.length > 0 && (
        <div className="suggestions">
          {sugg.map(s => (
            <button key={s} onClick={() => run(s)}><I.IconSearch size={16}/>{s}</button>
          ))}
        </div>
      )}

      {!submitted && (
        <>
          <div className="chips">
            {CHIPS.map(c => <button key={c} className="chip" onClick={() => run(c)}>{c}</button>)}
          </div>
          {recentSearches.length > 0 && (
            <section className="shelf">
              <h2 className="shelf-title"><I.IconClock size={19}/>{ctx.t.recentSearches}</h2>
              <div className="chips">
                {recentSearches.map(s => <button key={s} className="chip ghost" onClick={() => run(s)}>{s}</button>)}
              </div>
            </section>
          )}
        </>
      )}

      {submitted && isFetching && <p className="empty">{ctx.t.searching}</p>}
      {submitted && !isFetching && data && data.tracks.length === 0 && <p className="empty">{ctx.t.noResults}</p>}
      {data && data.tracks.length > 0 && (
        <div className="song-list">
          {data.tracks.map((track, i) => (
            <SongRow key={track.id + i} ctx={ctx} track={track} list={data.tracks}/>
          ))}
        </div>
      )}
    </div>
  )
}

function LibraryView({ctx}: {ctx: Ctx}) {
  const player = usePlayer()
  const [refresh, setRefresh] = useState(0)
  const [openPlaylist, setOpenPlaylist] = useState<PlaylistRow | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const {data: liked = []} = useQuery({queryKey: ['liked', refresh, ctx.likedIds.size], queryFn: () => library.likedTracks()})
  const {data: recent = []} = useQuery({queryKey: ['recent-lib', refresh], queryFn: () => library.recentTracks(30)})
  const {data: playlists = []} = useQuery({queryKey: ['playlists', refresh], queryFn: () => library.playlists()})

  if (openPlaylist) {
    const pl = playlists.find(p => p.id === openPlaylist.id) || openPlaylist
    return (
      <div className="view">
        <button className="back-btn" onClick={() => setOpenPlaylist(null)}>‹ {ctx.t.back}</button>
        <h1 className="greeting">{pl.name}</h1>
        <p className="sub-note">{pl.tracks.length} {ctx.t.songs}</p>
        {pl.tracks.length > 0 && (
          <button className="primary-btn" onClick={() => player.playQueue(pl.tracks, 0)}>
            <I.IconPlay size={18}/> Play
          </button>
        )}
        <div className="song-list">
          {pl.tracks.map(track => <SongRow key={track.id} ctx={ctx} track={track} list={pl.tracks}/>)}
        </div>
        <button className="danger-btn" onClick={async () => {
          await library.deletePlaylist(pl.id); setOpenPlaylist(null); setRefresh(r => r + 1)
        }}><I.IconTrash size={17}/> {ctx.t.delete}</button>
      </div>
    )
  }

  const empty = !liked.length && !recent.length && !playlists.length
  return (
    <div className="view">
      <h1 className="greeting">{ctx.t.library}</h1>
      {empty && <p className="empty">{ctx.t.emptyLibrary}</p>}

      <section className="shelf">
        <h2 className="shelf-title">{ctx.t.playlists}
          <button className="icon-btn small add" aria-label={ctx.t.newPlaylist} onClick={() => setCreating(c => !c)}>
            <I.IconPlus size={19}/>
          </button>
        </h2>
        {creating && (
          <form className="create-row" onSubmit={async e => {
            e.preventDefault()
            if (!name.trim()) return
            await library.createPlaylist(name.trim())
            setName(''); setCreating(false); setRefresh(r => r + 1)
          }}>
            <input value={name} onChange={e => setName(e.target.value)} placeholder={ctx.t.playlistName} autoFocus/>
            <button className="primary-btn small" type="submit">{ctx.t.create}</button>
          </form>
        )}
        <div className="playlist-grid">
          {playlists.map(pl => (
            <button key={pl.id} className="playlist-card" onClick={() => setOpenPlaylist(pl)}>
              {pl.tracks[0]
                ? <Artwork track={pl.tracks[0]} className="art-card"/>
                : <div className="art art-card art-fallback"><I.IconMusic size={26}/></div>}
              <span className="card-title">{pl.name}</span>
              <span className="card-sub">{pl.tracks.length} {ctx.t.songs}</span>
            </button>
          ))}
        </div>
      </section>

      {liked.length > 0 && (
        <section className="shelf">
          <h2 className="shelf-title"><I.IconHeartFill size={18}/>{ctx.t.liked}</h2>
          <div className="song-list">
            {liked.map(track => <SongRow key={track.id} ctx={ctx} track={track} list={liked}/>)}
          </div>
        </section>
      )}
      {recent.length > 0 && (
        <section className="shelf">
          <h2 className="shelf-title"><I.IconClock size={19}/>{ctx.t.recentlyPlayed}</h2>
          <div className="song-list">
            {recent.map(track => <SongRow key={track.id} ctx={ctx} track={track} list={recent}/>)}
          </div>
        </section>
      )}
    </div>
  )
}

function MiniPlayer({onOpen, liked, onLike}: {onOpen: () => void; liked: boolean; onLike: () => void}) {
  const player = usePlayer()
  const track = player.current!
  const pct = player.duration ? Math.min(100, (player.position / player.duration) * 100) : 0
  return (
    <div className="mini-player" onClick={onOpen} role="button" aria-label={track.title}>
      <Artwork track={track} className="art-mini"/>
      <div className="song-meta">
        <div className="song-title">{track.title}</div>
        <div className="song-sub">{player.resolving ? 'Loading full song…' : track.artist}</div>
      </div>
      <button className={`icon-btn ${liked ? 'liked' : ''}`} aria-label="Like"
        onClick={e => { e.stopPropagation(); onLike() }}>
        {liked ? <I.IconHeartFill size={20}/> : <I.IconHeart size={20}/>}
      </button>
      <button className="mini-play" aria-label={player.playing ? 'Pause' : 'Play'}
        onClick={e => { e.stopPropagation(); player.toggle() }}>
        {player.resolving ? <span className="spinner"/> : player.playing ? <I.IconPause size={20}/> : <I.IconPlay size={20}/>}
      </button>
      <button className="icon-btn" aria-label="Next"
        onClick={e => { e.stopPropagation(); player.next(true) }}>
        <I.IconNext size={21}/>
      </button>
      <span className="mini-progress" style={{width: `${pct}%`}}/>
    </div>
  )
}

function NowPlaying({ctx, onClose}: {ctx: Ctx; onClose: () => void}) {
  const player = usePlayer()
  const track = player.current!
  const [panel, setPanel] = useState<'none' | 'queue' | 'lyrics'>('none')
  const [lyrics, setLyrics] = useState<Lyrics | null | 'loading'>('loading')
  const activeLineRef = useRef<HTMLParagraphElement | null>(null)

  useEffect(() => {
    setLyrics('loading')
    let live = true
    fetchLyrics(track).then(l => { if (live) setLyrics(l) })
    return () => { live = false }
  }, [track.id])

  const activeIdx = useMemo(() => {
    if (!lyrics || lyrics === 'loading' || !lyrics.synced.length) return -1
    let idx = -1
    lyrics.synced.forEach((line, i) => { if (player.position >= line.time) idx = i })
    return idx
  }, [lyrics, player.position])

  useEffect(() => {
    activeLineRef.current?.scrollIntoView({block: 'center', behavior: 'smooth'})
  }, [activeIdx])

  const liked = ctx.likedIds.has(track.id)
  return (
    <div className="now-playing">
      <div className="np-bg"><Artwork track={track} className="np-bg-art"/></div>
      <div className="np-content">
        <header className="np-head">
          <button className="icon-btn" aria-label="Close" onClick={onClose}><I.IconChevronDown size={26}/></button>
          <span className="np-kicker">MJ Music</span>
          <button className="icon-btn" aria-label="More" onClick={() => ctx.setMenuTrack(track)}><I.IconMore size={22}/></button>
        </header>

        <div className={`np-art-wrap ${player.playing ? 'playing' : ''}`}>
          <Artwork track={track} className="np-art"/>
        </div>

        <div className="np-meta">
          <div>
            <h2 className="np-title">{track.title}</h2>
            <p className="np-artist">{track.artist}{track.album ? ` · ${track.album}` : ''}</p>
            {player.via && <p className="np-via">{player.resolving ? 'Resolving full stream…' : player.via}</p>}
          </div>
          <button className={`icon-btn big ${liked ? 'liked' : ''}`} aria-label={ctx.t.like}
            onClick={() => ctx.toggleLike(track)}>
            {liked ? <I.IconHeartFill size={25}/> : <I.IconHeart size={25}/>}
          </button>
        </div>

        <div className="np-seek">
          <input type="range" min={0} max={player.duration || 0} step={0.1}
            value={Math.min(player.position, player.duration || 0)}
            onChange={e => player.seek(Number(e.target.value))}
            aria-label="Seek"
            style={{'--pct': `${player.duration ? (player.position / player.duration) * 100 : 0}%`} as React.CSSProperties}/>
          <div className="np-times"><span>{fmtTime(player.position)}</span><span>{fmtTime(player.duration)}</span></div>
        </div>

        <div className="np-controls">
          <button className={`icon-btn ${player.shuffle ? 'on' : ''}`} aria-label="Shuffle"
            onClick={player.toggleShuffle}><I.IconShuffle size={21}/></button>
          <button className="icon-btn big" aria-label="Previous" onClick={() => player.prev()}><I.IconPrev size={30}/></button>
          <button className="np-play" aria-label={player.playing ? 'Pause' : 'Play'} onClick={player.toggle}>
            {player.resolving ? <span className="spinner"/> : player.playing ? <I.IconPause size={30}/> : <I.IconPlay size={30}/>}
          </button>
          <button className="icon-btn big" aria-label="Next" onClick={() => player.next(true)}><I.IconNext size={30}/></button>
          <button className={`icon-btn ${player.repeat !== 'off' ? 'on' : ''}`} aria-label="Repeat"
            onClick={player.cycleRepeat}>
            <I.IconRepeat size={21}/>{player.repeat === 'one' && <span className="repeat-one">1</span>}
          </button>
        </div>

        <div className="np-actions">
          <button className={panel === 'lyrics' ? 'on' : ''} onClick={() => setPanel(panel === 'lyrics' ? 'none' : 'lyrics')}>
            <I.IconLyrics size={19}/> {ctx.t.lyrics}
          </button>
          <button className={panel === 'queue' ? 'on' : ''} onClick={() => setPanel(panel === 'queue' ? 'none' : 'queue')}>
            <I.IconQueue size={19}/> {ctx.t.queue} ({player.queue.length})
          </button>
          <button onClick={() => { player.startRadio(track); ctx.setToast(ctx.t.radioStarted) }}>
            <I.IconRadio size={19}/> Radio
          </button>
        </div>

        {panel === 'lyrics' && (
          <div className="np-panel lyrics-panel">
            {lyrics === 'loading' && <p className="empty">{ctx.t.loading}</p>}
            {lyrics === null && <p className="empty">{ctx.t.noLyrics}</p>}
            {lyrics && lyrics !== 'loading' && lyrics.synced.length > 0 && lyrics.synced.map((line, i) => (
              <p key={i} ref={i === activeIdx ? activeLineRef : undefined}
                className={`lyric-line ${i === activeIdx ? 'active' : ''}`}
                onClick={() => player.seek(line.time)}>
                {line.text || '♪'}
              </p>
            ))}
            {lyrics && lyrics !== 'loading' && !lyrics.synced.length && lyrics.plain && (
              <pre className="lyrics-plain">{lyrics.plain}</pre>
            )}
          </div>
        )}
        {panel === 'queue' && (
          <div className="np-panel">
            {player.queue.map((qt, i) => (
              <div key={qt.id + i} className={`queue-row ${i === player.index ? 'current' : ''}`}
                onClick={() => player.jumpTo(i)}>
                <Artwork track={qt} className="art-row"/>
                <div className="song-meta">
                  <div className="song-title">{qt.title}</div>
                  <div className="song-sub">{qt.artist}</div>
                </div>
                {i !== player.index && (
                  <button className="icon-btn small" aria-label="Remove"
                    onClick={e => { e.stopPropagation(); player.removeFromQueue(i) }}>
                    <I.IconX size={16}/>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function TrackMenu({ctx, track, onClose}: {ctx: Ctx; track: Track; onClose: () => void}) {
  const player = usePlayer()
  const {data: playlists = []} = useQuery({queryKey: ['playlists-menu'], queryFn: () => library.playlists()})
  const [showPlaylists, setShowPlaylists] = useState(false)
  const act = (fn: () => void, msg?: string) => { fn(); if (msg) ctx.setToast(msg); onClose() }
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={e => e.stopPropagation()}>
        <div className="sheet-head">
          <Artwork track={track} className="art-row"/>
          <div className="song-meta">
            <div className="song-title">{track.title}</div>
            <div className="song-sub">{track.artist}</div>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><I.IconX size={20}/></button>
        </div>
        <button className="sheet-item" onClick={() => act(() => player.playNextInQueue(track), ctx.t.willPlayNext)}>
          <I.IconNext size={20}/> {ctx.t.playNext}
        </button>
        <button className="sheet-item" onClick={() => act(() => player.addToQueue(track), ctx.t.addedQueue)}>
          <I.IconQueue size={20}/> {ctx.t.addQueue}
        </button>
        <button className="sheet-item" onClick={() => act(() => player.startRadio(track), ctx.t.radioStarted)}>
          <I.IconRadio size={20}/> {ctx.t.startRadio}
        </button>
        <button className="sheet-item" onClick={() => ctx.toggleLike(track)}>
          {ctx.likedIds.has(track.id) ? <I.IconHeartFill size={20}/> : <I.IconHeart size={20}/>}
          {ctx.likedIds.has(track.id) ? ctx.t.unlike : ctx.t.like}
        </button>
        <button className="sheet-item" onClick={() => setShowPlaylists(s => !s)}>
          <I.IconPlus size={20}/> {ctx.t.addPlaylist}
        </button>
        {showPlaylists && playlists.map(pl => (
          <button key={pl.id} className="sheet-item indent"
            onClick={() => act(() => { library.addToPlaylist(pl.id, track) }, ctx.t.addedPlaylist)}>
            <I.IconLibrary size={18}/> {pl.name}
          </button>
        ))}
        {showPlaylists && !playlists.length && (
          <button className="sheet-item indent" onClick={() => act(() => {
            library.createPlaylist('My playlist', track)
          }, ctx.t.addedPlaylist)}>
            <I.IconPlus size={18}/> {ctx.t.newPlaylist}
          </button>
        )}
      </div>
    </div>
  )
}

function SettingsSheet({t, theme, setTheme, accent, setAccent, lang, setLang, onClose}: {
  t: typeof T.en | typeof T.ar
  theme: string; setTheme: (v: string) => void
  accent: string; setAccent: (v: string) => void
  lang: Lang; setLang: (v: Lang) => void
  onClose: () => void
}) {
  const Seg = ({options, value, onChange}: {options: [string, string][]; value: string; onChange: (v: any) => void}) => (
    <div className="seg">
      {options.map(([v, label]) => (
        <button key={v} className={value === v ? 'active' : ''} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  )
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={e => e.stopPropagation()}>
        <div className="sheet-head">
          <h3>{t.settings}</h3>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><I.IconX size={20}/></button>
        </div>
        <div className="setting-row"><span>{theme === 'dark' ? <I.IconMoon size={19}/> : <I.IconSun size={19}/>} {t.theme}</span>
          <Seg options={[['dark', t.dark], ['light', t.light]]} value={theme} onChange={setTheme}/></div>
        <div className="setting-row"><span><I.IconSpark size={19}/> {t.accent}</span>
          <div className="accent-dots">
            <button aria-label="Teal" className={`dot teal ${accent === 'teal' ? 'active' : ''}`} onClick={() => setAccent('teal')}/>
            <button aria-label="Orange" className={`dot orange ${accent === 'orange' ? 'active' : ''}`} onClick={() => setAccent('orange')}/>
          </div></div>
        <div className="setting-row"><span><I.IconGlobe size={19}/> {t.language}</span>
          <Seg options={[['en', 'English'], ['ar', 'العربية']]} value={lang} onChange={setLang}/></div>
        <p className="source-note">{t.sourceNote}</p>
      </div>
    </div>
  )
}
