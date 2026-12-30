import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from './icons';
import { GlassSurface } from './Glass';
import { T, LANGUAGES, detectLang, ensureLang, getLangVersion, isRtlLang, localizedTerm, localizeError, subscribeLang, type Lang, type Strings } from './i18n';
import type { Track, Album, Artist, Quality } from './types';
import { fmtTime, decode } from './types';
import { searchSongs, searchAlbums, searchArtists, getArtist, getAlbum, getPlaylistTracks, mapSong, mapAlbum, mapArtist, dedupe } from './engine/saavn';
import { fetchLyrics, lyricIndexAt, leadFor, newEmbedClock, tickEmbedClock, type LyricLine } from './engine/lyrics';
import { enrichArtwork, enrichAlbumArtwork, enrichArtistArtwork, stripYouTubeThumb } from './engine/artwork';
import { madeForYou } from './engine/recommend';
import type { ImportedList } from './engine/importer';
import { countryChartTracks } from './engine/global';
import { downloadTrack, listDownloads, deleteDownload, downloadsSize, formatBytes } from './engine/downloads';
import { searchAll, searchSuggestions } from './engine/search';
import { COUNTRIES, countryName, flagUrl, guessCountry, detectCountryByIp, loadProfile, saveProfile, loadRecentSearches, pushRecentSearch, clearRecentSearches, type Profile } from './engine/profile';
import { applyFilters, facetCounts, sortTracks, type ExplicitFilter, type SortKey } from './engine/filters';
import { usePlayer, useCurrent, audio } from './store';
import { Logo } from './components/Logo';
import { BrandIcon, type ServiceId } from './brands';
import { Spinner } from './components/anim';
import { StateView, useBackOverlay, useFocusTrap } from './components/ui';
import { backStep, matchesQuery, searchOutcome } from './ui-helpers';
import { LegalLinks } from './components/LegalLinks';
// Secondary screens load on demand: Legal texts alone are 75KB source
// across 9 languages and were in the first-paint bundle for everyone.
const LegalPage = lazy(() => import('./components/Legal').then((m) => ({ default: m.LegalPage })));
const AccountPanel = lazy(() => import('./components/Account').then((m) => ({ default: m.AccountPanel })));
const DeleteAccountGate = lazy(() => import('./components/Account').then((m) => ({ default: m.DeleteAccountGate })));
const TuneMyMusicWizard = lazy(() => import('./components/Wizard').then((m) => ({ default: m.TuneMyMusicWizard })));
import { AuthGate } from './components/AuthGate';
import { OtaUpdateBanner } from './components/OtaUpdate';
import { getOtaAutoDownload, otaAvailable, setOtaAutoDownload } from './engine/ota';
import { startNativeIntents } from './engine/nativeIntents';
const CollabSection = lazy(() => import('./components/Collab').then((m) => ({ default: m.CollabSection })));
import { captureOAuthRedirect, checkMyBan, currentSession, fetchAppConfig, fetchMyProfile, handleAuthCallbackUrl, libraryPending, pullLibrary, recordMyDevice, runLibrarySync, scheduleLibrarySync, signOut, syncStatus } from './engine/supabase';
import { initNativeAuthCallback } from './native';
import { keepOriginals, isVerifiedArtist, nonOriginalReason } from './engine/originals';
import { filterToRegistry } from './engine/registry';
import { db, logEvent, type Playlist } from './db';
import { addTrackToPlaylist, cleanupPlaylists, createPlaylist, listPlaylists, mergeRemotePlaylists, playlistCoverArtworks, setPlaylistCover, trackKey, upsertImportedPlaylist } from './engine/playlists';
import { swrPeek, swrRevalidate, swrWarm } from './engine/swr';
import { sizedArt } from './engine/artwork';
import { getLowDataState, isLowDataActive, subscribeLowData, type LowDataMode } from './engine/lowdata';
import { applyUpdate, canInstall, consumeLaunchIntent, consumeLaunchedFiles, isUpdateApplying, isUpdateReady, notificationPermission, onPwaChange, promptInstall, registerBackgroundSync, requestNotifications, setBadge, wasInstalled } from './pwa';

/* Secondary engines load on first use, not on app open: import /
   export / TuneMyMusic / local-file parsing / lyrics alignment are
   ~90KB of the first-paint bundle nobody needs to see Home. */
const AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.webm,.mp4';
const loadLocal = () => import('./engine/local');
const loadMirror = () => import('./engine/mirror');
const loadTmm = () => import('./engine/tunemymusic');
const downloadTextLazy = (name: string, text: string) =>
  void loadMirror().then((m) => m.downloadText(name, text));

type SettingsScreen = 'main' | 'account' | 'profile' | 'appearance'
  | 'playback' | 'lyrics' | 'downloads' | 'library' | 'about' | 'admin';
type Route =
  | { name: 'listen' } | { name: 'browse' } | { name: 'radio' } | { name: 'library' }
  | { name: 'search'; q?: string } | { name: 'artist'; id: string } | { name: 'album'; id: string }
  | { name: 'playlist'; id: number } | { name: 'favorites' } | { name: 'history' }
  | { name: 'downloads' } | { name: 'local' } | { name: 'settings'; screen?: SettingsScreen } | { name: 'import' } | { name: 'shelf'; title: string; tracks: Track[] }
  | { name: 'legal'; doc: 'terms' | 'privacy' } | { name: 'notifications' };

// Stale-while-revalidate data hook. With a cache key the view renders
// the persisted copy instantly (tab switch / reload = no skeleton, no
// waiting on the network) and revalidates in the background, swapping
// only when the fresh copy actually differs. Within freshMs the
// network is skipped entirely. Without a key it behaves as before.
const useLive = <T,>(fn: () => Promise<T>, deps: unknown[], opts?: { key?: string; freshMs?: number }) => {
  const key = opts?.key;
  const [box, setBox] = useState<{ key?: string; data: T | null }>(
    () => ({ key, data: key ? (swrPeek<T>(key)?.data ?? null) : null }));
  if (box.key !== key) setBox({ key, data: key ? (swrPeek<T>(key)?.data ?? null) : null });
  const [err, setErr] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let on = true; setErr(false); setLoading(true);
    // swrRevalidate owns the semantics: fresh = no fetch, stale =
    // fetch and swap only on change, network failure/empty keeps
    // the stale copy, expired/missing failure surfaces as err.
    const job = key
      ? swrRevalidate(key, fn, { freshMs: opts?.freshMs }).then((r) => r.data)
      : fn();
    job.then((d) => {
      if (!on) return;
      setLoading(false);
      setBox((b) => {
        if (b.key !== key) return b;
        // Skip the re-render when revalidation returned the same data.
        try { if (b.data !== null && JSON.stringify(b.data) === JSON.stringify(d)) return b; } catch { /* fall through */ }
        return { key, data: d };
      });
    }).catch(() => { if (on) { setErr(true); setLoading(false); } });
    return () => { on = false; }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data: box.key === key ? box.data : null, err, loading };
};
// One chart loader for home/browse/search/prefetch: they share the
// SWR key `chart:<cc>:20`, so they must share the fallback too —
// a prefetch rejection must never poison the view's own load.
const loadChart = async (country: string): Promise<Track[]> => {
  try { const t = await countryChartTracks(country, 20); if (t.length) return t; throw new Error('empty chart'); } catch {
    const f = await (await fetch('/data/fallback.json')).json();
    const rows = dedupe((f.chart || []).map(mapSong).filter(Boolean) as Track[]);
    return [...rows.filter((tr) => tr.language !== 'hindi'), ...rows.filter((tr) => tr.language === 'hindi')];
  }
};
type Ctx = { t: Strings; lang: Lang; go: (r: Route) => void; openMenu: (t: Track) => void; profile: Profile | null; setProfile: (p: Profile) => void; announcement: string };


const isTabRoute = (r: Route) => ['listen', 'browse', 'radio', 'library'].includes(r.name);
const homeLabel = (t: Strings) => t.home;
const newLabel = (t: Strings) => t.new;
const shelfTitle = (title: string, lang: Lang) => localizedTerm(title, lang);


type NavSnapshot = {
  route: Route; stack: Route[]; nowOpen: boolean;
  menuTrack: Track | null; prevTab: Route; searchQ: string; scrollY: number;
};

export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'listen' });
  const [stack, setStack] = useState<Route[]>([]);
  const [lang, setLang] = useState<Lang>(() => detectLang());
  const [theme, setTheme] = useState(localStorage.getItem('mj-theme') || 'light');
  const [nowOpen, setNowOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [minimized, setMinimized] = useState(false);
  const prevTab = useRef<Route>({ name: 'listen' });
  const searchInput = useRef<HTMLInputElement>(null);
  const [menuTrack, setMenuTrack] = useState<Track | null>(null);
  const lowDataActive = useSyncExternalStore(subscribeLowData,
    () => getLowDataState().active, () => false);
  /* Android/browser back: every forward navigation (route, tab, search,
     Now Playing, track menu, settings sub-screen) pushes one history
     entry whose snapshot lives here; popstate restores it, so back
     closes the innermost layer instead of leaving the app. Snapshots
     stay in memory (shelf routes carry track lists too big for
     history.state); the entry itself only carries the snapshot id. */
  const routeRef = useRef(route); const stackRef = useRef(stack);
  const nowRef = useRef(false); const menuRef = useRef<Track | null>(null);
  const searchQRef = useRef('');
  const navSnaps = useRef(new Map<number, NavSnapshot>());
  const navId = useRef(0); const navSeq = useRef(0);
  const snapshotNow = useCallback((): NavSnapshot => ({
    route: routeRef.current, stack: stackRef.current, nowOpen: nowRef.current,
    menuTrack: menuRef.current, prevTab: prevTab.current,
    searchQ: searchQRef.current, scrollY: window.scrollY,
  }), []);
  const applySnapshot = useCallback((snap: NavSnapshot, restoreScroll: boolean) => {
    routeRef.current = snap.route; stackRef.current = snap.stack;
    nowRef.current = snap.nowOpen; menuRef.current = snap.menuTrack;
    prevTab.current = snap.prevTab; searchQRef.current = snap.searchQ;
    setRoute(snap.route); setStack(snap.stack); setNowOpen(snap.nowOpen);
    setMenuTrack(snap.menuTrack); setSearchQ(snap.searchQ);
    if (snap.route.name !== 'search') setMinimized(false);
    requestAnimationFrame(() => window.scrollTo(0, restoreScroll ? snap.scrollY : 0));
  }, []);
  const navigate = useCallback((next: Partial<NavSnapshot>, mode: 'push' | 'replace' = 'push') => {
    const cur = snapshotNow();
    navSnaps.current.set(navId.current, cur); // remember scroll/query we leave
    const snap: NavSnapshot = { ...cur, scrollY: 0, ...next };
    // Forward from an overlay (menu/Now Playing/local sheet) replaces its
    // entry: back from the destination must not resurrect the overlay.
    const fromOverlay = (cur.menuTrack || cur.nowOpen) && !snap.menuTrack && !snap.nowOpen;
    const sheetEntry = !!(history.state as { mjOverlay?: string } | null)?.mjOverlay;
    if (mode === 'push' && !fromOverlay && !sheetEntry) {
      navId.current = ++navSeq.current;
      history.pushState({ mjNav: navId.current }, '', location.href);
    } else {
      history.replaceState({ mjNav: navId.current }, '', location.href);
    }
    navSnaps.current.set(navId.current, snap);
    applySnapshot(snap, false);
  }, [applySnapshot, snapshotNow]);
  const navigateRef = useRef(navigate); navigateRef.current = navigate;
  useEffect(() => {
    navSnaps.current.set(0, {
      route: { name: 'listen' }, stack: [], nowOpen: false, menuTrack: null,
      prevTab: { name: 'listen' }, searchQ: '', scrollY: 0,
    });
    if ((history.state as { mjNav?: number } | null)?.mjNav == null)
      history.replaceState({ mjNav: 0 }, '', location.href);
    const onPop = (e: PopStateEvent) => {
      const id = (e.state as { mjNav?: number } | null)?.mjNav;
      const snap = id != null ? navSnaps.current.get(id) : undefined;
      if (snap && id != null) {
        if (id === navId.current) return; // local sheet entry: its hook closes it
        navId.current = id;
        applySnapshot(snap, true);
        return;
      }
      // Entry without our id (OAuth/launch cleanup rewrote state, or a
      // restored session): walk one layer back from where we are.
      const cur: NavSnapshot = {
        route: routeRef.current, stack: stackRef.current, nowOpen: nowRef.current,
        menuTrack: menuRef.current, prevTab: prevTab.current,
        searchQ: searchQRef.current, scrollY: 0,
      };
      const step = backStep({
        menuOpen: !!cur.menuTrack, nowOpen: cur.nowOpen,
        stackLength: cur.stack.length, routeName: cur.route.name,
        isTabRoute: isTabRoute(cur.route),
      });
      if (step === 'exit') return;
      const next: NavSnapshot =
        step === 'menu' ? { ...cur, menuTrack: null }
        : step === 'now-playing' ? { ...cur, nowOpen: false }
        : step === 'stack' ? { ...cur, route: cur.stack[cur.stack.length - 1], stack: cur.stack.slice(0, -1) }
        : step === 'search' ? { ...cur, route: cur.prevTab, stack: [] }
        : { ...cur, route: { name: 'listen' }, stack: [] };
      navSnaps.current.set(navId.current, next);
      applySnapshot(next, true);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [applySnapshot]);
  const updateSearchQ = useCallback((v: string) => {
    searchQRef.current = v; setSearchQ(v);
    const snap = navSnaps.current.get(navId.current);
    if (snap) snap.searchQ = v;
  }, []);
  const [toast, setToast] = useState<{ msg: string; cover?: string } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const onToast = (e: Event) => {
      setToast((e as CustomEvent).detail);
      clearTimeout(timer); timer = setTimeout(() => setToast(null), 2800);
    };
    window.addEventListener('mj-toast', onToast);
    return () => { window.removeEventListener('mj-toast', onToast); clearTimeout(timer); };
  }, []);
  const [, setPwaTick] = useState(0);
  const [installDismissed, setInstallDismissed] = useState(() => sessionStorage.getItem('mj-install-dismissed') === '1');
  useEffect(() => onPwaChange(() => setPwaTick((x) => x + 1)), []);
  // PWA launch: shortcuts (?tab=), share target (playlist link/text),
  // file handler (audio files opened with the installed app).
  useEffect(() => {
    const intent = consumeLaunchIntent();
    if (intent?.sharedUrl) sessionStorage.setItem('mj-shared-url', intent.sharedUrl);
    if (intent?.search)
      navigateRef.current({ route: { name: 'search', q: intent.search }, searchQ: intent.search }, 'replace');
    else if (intent?.tab)
      navigateRef.current({ route: { name: intent.tab } as Route }, 'replace');
    else if ((history.state as { mjNav?: number } | null)?.mjNav == null)
      history.replaceState({ mjNav: navId.current }, '', location.href);
    consumeLaunchedFiles((files) => {
      void loadLocal().then((m) => m.importAudioFiles(files)).then((res) => {
        if (res.added.length) {
          navigateRef.current({ route: { name: 'local' }, stack: [routeRef.current] });
          scheduleLibrarySync();
        }
      }).catch(() => {});
    });
    // Android shortcuts (Search/Library/Downloads) + share target.
    const stopNativeIntents = startNativeIntents((intent) => {
      if (intent.sharedUrl) {
        sessionStorage.setItem('mj-shared-url', intent.sharedUrl);
        navigateRef.current({ route: { name: 'import' }, stack: [routeRef.current] });
      } else if (intent.search)
        navigateRef.current({ route: { name: 'search', q: intent.search }, searchQ: intent.search });
      else if (intent.tab)
        navigateRef.current({ route: { name: intent.tab } as Route, stack: [] });
    });
    const onSync = () => { if (libraryPending()) scheduleLibrarySync(300); };
    window.addEventListener('mj-background-sync', onSync);
    return () => { stopNativeIntents(); window.removeEventListener('mj-background-sync', onSync); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Merge duplicate playlists left by the old sync bug (union of
  // tracks, nothing lost), then push the cleaned library.
  useEffect(() => { void cleanupPlaylists().then(() => scheduleLibrarySync(1500)).catch(() => {}); }, []);
  const [profile, setProfileState] = useState<Profile | null>(() => loadProfile());
  /* No guest mode: the app mounts only with a real session whose
     profile AuthGate has finished syncing (authedUserId). A stored
     profile alone (legacy guest / signed-out account) is not enough,
     and signing out drops straight back to the gate. */
  const [session, setSessionState] = useState(() => currentSession());
  const [authedUserId, setAuthedUserId] = useState(() =>
    currentSession() && loadProfile() ? currentSession()!.userId : '');
  const [announcement, setAnnouncement] = useState('');
  // App badge = unseen announcement.
  useEffect(() => {
    setBadge(announcement && localStorage.getItem('mj-announcement-seen') !== announcement ? 1 : 0);
  }, [announcement]);

  const [banned, setBanned] = useState<{ reason: string } | null>(null);
  const setProfile = useCallback((p: Profile) => setProfileState(saveProfile(p)), []);
  const gateDone = useCallback((p: Profile) => {
    setProfile(p);
    setSessionState(currentSession());
    setAuthedUserId(currentSession()?.userId || '');
  }, [setProfile]);
  useEffect(() => {
    // APK Google return: Custom Tab -> app.mjmusic.android://auth-callback
    // deep link (warm appUrlOpen, cold getLaunchUrl). No-op on web.
    initNativeAuthCallback((url) => { void handleAuthCallbackUrl(url); });
    void (async () => {
      await captureOAuthRedirect().catch(() => 'error');
      setSessionState(currentSession());
      // Signed in (e.g. just back from Google) but no local profile yet:
      // create it from the account so the login gate closes.
      if (currentSession()) {
        const me = await fetchMyProfile().catch(() => null);
        if (me?.banned) setBanned({ reason: me.banReason || '' });
        const local = loadProfile();
        const emailName = (currentSession()?.email || '').split('@')[0];
        if (me || !local) setProfile({
          name: me?.name || local?.name || emailName,
          country: me?.country && me.country !== 'global' ? me.country : local?.country || guessCountry(),
          countrySet: local?.countrySet,
          avatarUrl: me?.avatarUrl || local?.avatarUrl,
        });
        await pullLibrary().catch(() => false);
        scheduleLibrarySync(800); // upload existing/imported local library
      }
    })();
    void fetchAppConfig().then((c) => setAnnouncement(c?.announcement || '')).catch(() => {});
    const onAccount = () => {
      const sess = currentSession();
      setSessionState(sess);
      if (!sess) {
        // Signed out (here, or in another tab): back to the gate,
        // playback stopped, no stale ban verdict over the login form.
        setAuthedUserId('');
        setBanned(null);
        usePlayer.getState().pause();
        return;
      }
      scheduleLibrarySync(800);
    };
    window.addEventListener('mj-account', onAccount);
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'mj-supabase-session') onAccount();
    };
    window.addEventListener('storage', onStorage);
    const onOnline = () => { if (libraryPending()) { scheduleLibrarySync(600); void registerBackgroundSync(); } };
    window.addEventListener('online', onOnline);
    // Country auto-detect by IP until the user picks one themselves.
    const stored = loadProfile();
    if (stored && !stored.countrySet)
      void detectCountryByIp().then((code) => {
        const cur = loadProfile();
        if (cur && !cur.countrySet && code !== cur.country)
          setProfile({ ...cur, country: code, countrySet: false });
      }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Ban enforcement: the old code checked once on mount, so an account
  // banned while signed in (or in another tab) kept working until a
  // full reload. Re-check the live profile row every 30s, on focus /
  // visibility return / reconnect, and whenever the session changes.
  useEffect(() => {
    let alive = true;
    const check = () => {
      if (!currentSession()) return;
      void checkMyBan().then((r) => {
        if (!alive || !r) return;
        if (r.banned) {
          usePlayer.getState().pause();
          setBanned({ reason: r.reason });
        } else setBanned(null);
      }).catch(() => { /* offline/auth blip: keep previous verdict */ });
    };
    check();
    const id = setInterval(check, 30_000);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    window.addEventListener('mj-account', check);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false; clearInterval(id);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      window.removeEventListener('mj-account', check);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  // Signed-in device record (Admin-visible only, RLS): type/model/OS/
  // browser/last-seen, refreshed on sign-in and return to the app.
  useEffect(() => {
    const record = () => { if (currentSession()) void recordMyDevice(); };
    record();
    const onVisible = () => { if (document.visibilityState === 'visible') record(); };
    window.addEventListener('mj-account', record);
    window.addEventListener('focus', record);
    window.addEventListener('online', record);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('mj-account', record);
      window.removeEventListener('focus', record);
      window.removeEventListener('online', record);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  // Non-en/ar dictionaries are lazy chunks: load on selection and
  // re-render when they land (English shows only until then).
  useSyncExternalStore(subscribeLang, getLangVersion, getLangVersion);
  useEffect(() => { void ensureLang(lang); }, [lang]);
  const t = T[lang];
  const current = useCurrent();
  const error = usePlayer((s) => s.error);
  const clearError = usePlayer((s) => s.clearError);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = isRtlLang(lang) ? 'rtl' : 'ltr'; localStorage.setItem('mj-lang', lang); }, [lang]);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('mj-theme', theme);
    document.querySelectorAll('meta[name=theme-color]').forEach((m) => m.setAttribute('content', theme === 'dark' ? '#000000' : '#ffffff')); }, [theme]);
  useEffect(() => { if (error) { const id = setTimeout(clearError, 4000); return () => clearTimeout(id); } }, [error, clearError]);
  // Account connect was removed — erase anything it stored in this browser.
  useEffect(() => {
    localStorage.removeItem('mj-player-layout');
    for (const k of Object.keys(localStorage)) if (k.startsWith('mj-connect-')) localStorage.removeItem(k);
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('mj-connect-')) sessionStorage.removeItem(k);
  }, []);
  const go = useCallback((r: Route) => {
    navigate({
      route: r, stack: [...stackRef.current, routeRef.current],
      nowOpen: false, menuTrack: null,
      searchQ: r.name === 'search' && r.q ? r.q : searchQRef.current,
    });
  }, [navigate]);
  const openNow = useCallback(() => navigate({ nowOpen: true }), [navigate]);
  const openMenu = useCallback((track: Track) => navigate({ menuTrack: track }), [navigate]);
  /* Standalone overlay close = one history step back, so the entry the
     overlay pushed is consumed instead of resurrecting it later.
     Guarded: a delayed close (add-to-playlist timeout) after the user
     already backed out must not navigate again. */
  const closeOverlay = useCallback((which: 'menu' | 'now') => {
    if (which === 'menu' ? !menuRef.current : !nowRef.current) return;
    if (navId.current > 0 && (history.state as { mjNav?: number } | null)?.mjNav === navId.current)
      history.back();
    else navigate(which === 'menu' ? { menuTrack: null } : { nowOpen: false }, 'replace');
  }, [navigate]);
  const closeMenu = useCallback(() => closeOverlay('menu'), [closeOverlay]);
  const openLyrics = useCallback(() => {
    navigate({ nowOpen: true, menuTrack: null });
    setTimeout(() => window.dispatchEvent(new CustomEvent('mj-open-lyrics')), 60);
  }, [navigate]);
  const closeNow = useCallback(() => closeOverlay('now'), [closeOverlay]);
  // Prefetch the other tabs at idle so the first tap is instant.
  // Skipped entirely in low-data mode (Data Saver, slow effectiveType
  // / downlink, runtime-slow evidence, or the manual On setting).
  useEffect(() => {
    if (!profile || !session || lowDataActive) return;
    const country = profile.country || 'global';
    const warm = () => {
      if (isLowDataActive() || document.hidden) return; // flipped on while waiting for idle
      // Prefetch budget: at most two idle jobs, staggered so they
      // never compete with first paint / the playing stream. The old
      // fan-out (chart + albums + 4 radio searches, each enriched)
      // fired ~10 requests at once on every open. Radio stations
      // load on tab open through the same SWR cache instead.
      swrWarm(`chart:${country}:20`, 300_000, () => loadChart(country));
      setTimeout(() => {
        if (isLowDataActive() || document.hidden) return;
        swrWarm('new-albums', 1_800_000, () => searchAlbums('new album 2026', 14)
          .then((a) => enrichAlbumArtwork(a.filter((x) => !nonOriginalReason({ title: x.name, artist: x.artist })))));
      }, 6_000);
    };
    const w = window as { requestIdleCallback?: (cb: () => void, o?: object) => number;
      cancelIdleCallback?: (id: number) => void };
    const id = w.requestIdleCallback ? w.requestIdleCallback(warm, { timeout: 4000 })
      : window.setTimeout(warm, 2500);
    return () => { if (w.cancelIdleCallback) w.cancelIdleCallback(id); else clearTimeout(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.country, lowDataActive]);
  const searching = route.name === 'search';
  const tab = (r: Route) => {
    setMinimized(false);
    // Tapping a tab while searching goes to THAT tab (it used to ignore
    // the tap and return to the previous tab); the search entry is
    // replaced so back does not reopen search.
    navigate({ route: r, stack: [], nowOpen: false, menuTrack: null },
      searching ? 'replace' : 'push');
  };
  useEffect(() => { if (route.name === 'search' && route.q) updateSearchQ(route.q); }, [route, updateSearchQ]);
  const openSearch = useCallback(() => {
    if (routeRef.current.name === 'search') { searchInput.current?.focus(); return; }
    const from = routeRef.current;
    navigate({
      route: { name: 'search' }, stack: [...stackRef.current, from],
      nowOpen: false, menuTrack: null,
      prevTab: isTabRoute(from) ? from : prevTab.current,
    });
    setMinimized(false);
    setTimeout(() => searchInput.current?.focus(), 380);
  }, [navigate]);
  const back = useCallback(() => {
    if (navId.current > 0 && (history.state as { mjNav?: number } | null)?.mjNav === navId.current) {
      history.back();
      return;
    }
    const cur = snapshotNow();
    const step = backStep({
      menuOpen: !!cur.menuTrack, nowOpen: cur.nowOpen, stackLength: cur.stack.length,
      routeName: cur.route.name, isTabRoute: isTabRoute(cur.route),
    });
    if (step === 'menu') navigate({ menuTrack: null }, 'replace');
    else if (step === 'now-playing') navigate({ nowOpen: false }, 'replace');
    else if (step === 'stack')
      navigate({ route: cur.stack[cur.stack.length - 1], stack: cur.stack.slice(0, -1) }, 'replace');
    else if (step === 'search') navigate({ route: cur.prevTab, stack: [] }, 'replace');
    else if (step === 'home') navigate({ route: { name: 'listen' }, stack: [] }, 'replace');
  }, [navigate, snapshotNow]);
  const closeSearch = back;
  /* Keyboard shortcuts (discoverable in Settings): Ctrl/Cmd+K or /
     search, Ctrl/Cmd+, settings, Alt+1..4 tabs, Escape leaves search.
     Dialogs handle their own Escape/Tab via the focus trap. */
  const shortcutRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutRef.current = (e: KeyboardEvent) => {
    if (!profile || !session || banned) return;
    const target = e.target as HTMLElement | null;
    const editable = !!target && (target.isContentEditable
      || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    if (e.key === 'Escape') {
      if (searching && !menuTrack && !nowOpen) { e.preventDefault(); closeSearch(); }
      return;
    }
    if (editable) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
    else if (mod && e.key === ',') { e.preventDefault(); go({ name: 'settings' }); }
    else if (e.key === '/' && !mod && !e.altKey) {
      e.preventDefault();
      if (route.name === 'settings' && (route.screen || 'main') === 'main')
        document.getElementById('settings-search')?.focus();
      else if (route.name === 'settings') go({ name: 'settings', screen: 'main' });
      else openSearch();
    } else if (e.altKey && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault();
      tab({ name: (['listen', 'browse', 'radio', 'library'] as const)[Number(e.key) - 1] });
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => shortcutRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Dock stays put while scrolling: the old scroll-minimize collapsed
  // the tab bar to a single circle mid-scroll, which read as a glitch
  // (tabs vanishing, layout jumping) on the phone. Stable chrome wins.
  const ctx: Ctx = { t, lang, go, openMenu, profile, setProfile, announcement };
  const tabs = [
    { name: 'listen' as const, icon: 'home', iconFill: 'homeFill', label: homeLabel(t) },
    { name: 'browse' as const, icon: 'grid', iconFill: 'gridFill', label: newLabel(t) },
    { name: 'radio' as const, icon: 'radio', iconFill: 'radioFill', label: t.radio },
    { name: 'library' as const, icon: 'stack', iconFill: 'stackFill', label: t.library },
  ];
  const isTab = isTabRoute(route) || searching;
  const activeTab = Math.max(0, tabs.findIndex((x) => x.name ===
    (searching ? prevTab.current.name : route.name)));
  // Signed out (or profile not yet synced for this session): render
  // ONLY the auth gate — the app behind an overlay was still reachable
  // (keyboard, player, dock), so it must not mount. No guest mode.
  if (!session || !profile || authedUserId !== session.userId) return (
    <div className="app notranslate" translate="no">
      <AuthGate t={t} lang={lang} setLang={setLang} onDone={gateDone} />
      <Suspense fallback={null}><DeleteAccountGate lang={lang} /></Suspense>
    </div>
  );
  // Banned: render ONLY the ban screen, for the same reason.
  if (banned) return <BanScreen t={t} reason={banned.reason} />;
  return (
    <div className="app notranslate" translate="no">
      <a className="skip-link" href="#main-content">{t.skipToContent}</a>
      <aside className="sidebar">
        <div className="brand"><Logo size={34} /></div>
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
      <main className="main page-transition" id="main-content" tabIndex={-1} key={route.name}>
        {!isTab && route.name !== 'settings' && <button className="icon-btn back-btn" onClick={back} aria-label={t.back}><Icon name="back" size={20} className="rtl-flip" /></button>}
        {route.name === 'listen' && <ListenNow {...ctx} />}
        {route.name === 'browse' && <Browse {...ctx} />}
        {route.name === 'radio' && <RadioView {...ctx} />}
        {route.name === 'library' && <Library {...ctx} />}
        {route.name === 'search' && <SearchView {...ctx} q={searchQ} setQ={updateSearchQ} />}
        {route.name === 'artist' && <ArtistView {...ctx} id={route.id} />}
        {route.name === 'album' && <AlbumView {...ctx} id={route.id} />}
        {route.name === 'playlist' && <PlaylistView {...ctx} id={route.id} />}
        {route.name === 'favorites' && <CollectionView {...ctx} kind="favorites" />}
        {route.name === 'history' && <CollectionView {...ctx} kind="history" />}
        {route.name === 'downloads' && <DownloadsView {...ctx} />}
        {route.name === 'local' && <LocalView {...ctx} />}
        {route.name === 'settings' && <SettingsView {...ctx} theme={theme} setTheme={setTheme} lang={lang} setLang={setLang}
          screen={route.screen || 'main'} onExit={back}
          onOpenScreen={(sc) => (sc === 'main' ? back() : go({ name: 'settings', screen: sc }))} />}
        {route.name === 'import' && <ImportView {...ctx} />}
        {route.name === 'legal' && <Suspense fallback={<div className="page"><StateView kind="loading" title={t.loading} /></div>}><LegalPage lang={lang} doc={route.doc} /></Suspense>}
        {route.name === 'notifications' && <NotificationsView {...ctx} />}
        {route.name === 'shelf' && <ShelfPage {...ctx} title={route.title} tracks={route.tracks} />}
      </main>
      {error && <div className="toast" role="alert">{t.error}</div>}
      {toast && <div className="toast toast-success" role="status" aria-live="polite">
        {toast.cover && <Cover src={toast.cover} alt="" className="toast-art" />}
        <span className="toast-check" aria-hidden="true"><Icon name="check" size={16} /></span>
        <span className="toast-msg">{toast.msg}</span></div>}
      <OtaUpdateBanner t={t} />
      {isUpdateReady() && <div className="pwa-banner" role="status">
        <span className="pwa-banner-text"><strong>{t.updateAvailable}</strong></span>
        <button type="button" className="btn btn-primary pwa-banner-btn" disabled={isUpdateApplying()} onClick={applyUpdate}>{isUpdateApplying() ? '…' : t.updateNow}</button>
      </div>}
      {!installDismissed && canInstall() && profile && !nowOpen && !isUpdateReady() && <div className="pwa-banner" role="status">
        <Logo size={36} wordmark={false} />
        <span className="pwa-banner-text"><strong>{t.installApp}</strong><small>{t.installAppSub}</small></span>
        <button type="button" className="btn btn-primary pwa-banner-btn" onClick={() => void promptInstall()}>{t.install}</button>
        <button type="button" className="icon-btn pwa-banner-x" aria-label={t.later}
          onClick={() => { sessionStorage.setItem('mj-install-dismissed', '1'); setInstallDismissed(true); }}>
          <Icon name="x" size={16} /></button>
      </div>}
      {!nowOpen && <div className={`dock ${minimized && !searching ? 'minimized' : ''} ${searching ? 'searching' : ''} ${current ? 'has-mini' : ''}`}>
        {current && <MiniPlayer t={t} onOpen={openNow} />}
        <div className="tabrow">
          <GlassSurface as="nav" className="tabbar" contentClassName="tabbar-content" aria-label={t.mainNavigation}>
            <span className="tab-lens" aria-hidden="true"
              style={{ transform: `translateX(${(isRtlLang(lang) ? -1 : 1) * activeTab * 100}%)` }} />
            {tabs.map((x, i) => (
              <button key={x.name} aria-current={i === activeTab && !searching ? 'page' : undefined}
                className={`tab ${i === activeTab ? 'active' : ''} ${i === activeTab ? 'tab-current' : ''}`}
                onClick={() => {
                  if (minimized && !searching) return setMinimized(false);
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
                  onChange={(e) => updateSearchQ(e.target.value)} placeholder={t.search}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                  aria-label={t.search} />
                {searchQ
                  ? <button className="search-clear" aria-label={t.clearSearch}
                      onClick={() => { updateSearchQ(''); searchInput.current?.focus(); }}>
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
      {nowOpen && current && <NowPlaying t={t} go={go} close={closeNow} openMenu={openMenu} />}
      <YtEmbedPlayer nowOpen={nowOpen} />
      <Suspense fallback={null}><DeleteAccountGate lang={lang} /></Suspense>
      {menuTrack && <TrackMenu t={t} track={menuTrack} go={go} close={closeMenu} onOpenLyrics={openLyrics} />}
    </div>
  );
}

/* Official YouTube embed surface (last playback rung). Always in the
   DOM so the IFrame API can attach; visible only while embed playback
   is active — large over Now Playing, small floating otherwise.
   Never hidden while playing: the embed terms require visibility. */
function YtEmbedPlayer({ nowOpen }: { nowOpen: boolean }) {
  const embedVideoId = usePlayer((s) => s.embedVideoId);
  const playing = usePlayer((s) => s.playing);
  const loading = usePlayer((s) => s.loading);
  const [mini, setMini] = useState(false);
  const [npView, setNpView] = useState<'art' | 'lyrics' | 'queue'>('art');
  useEffect(() => {
    const on = (e: Event) => setNpView((e as CustomEvent<'art' | 'lyrics' | 'queue'>).detail);
    window.addEventListener('mj-np-view', on);
    return () => window.removeEventListener('mj-np-view', on);
  }, []);
  /* Hysteresis: playing/loading flap during buffering and track
     changes, and the wrap used to pop in/out with every flap —
     the "YouTube screen appears and disappears" flash. Once shown
     for a video it stays shown until the embed truly ends or the
     user pauses outside Now Playing for a beat. */
  const wantVisible = !!embedVideoId && (nowOpen || playing || loading);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (wantVisible) { setVisible(true); return; }
    const id = setTimeout(() => setVisible(false), embedVideoId ? 900 : 0);
    return () => clearTimeout(id);
  }, [wantVisible, embedVideoId]);
  // In lyrics/queue the large embed covered the words; shrink to a
  // small PiP above the player dock instead (still visible, per
  // embed terms, never over the lyrics).
  const pip = nowOpen && npView !== 'art';
  return (
    <div className={`yt-embed-wrap${visible ? ' active' : ''}${nowOpen && !pip ? ' large' : ''}${pip ? ' lyrics-pip' : ''}${mini && !nowOpen ? ' mini' : ''}`}
      aria-hidden={!visible}>
      <div id="mj-yt-embed" />
      {visible && !nowOpen && (
        <button type="button" className="yt-embed-toggle"
          aria-label={mini ? 'Expand video' : 'Minimize video'}
          onClick={() => setMini((m) => !m)}>{mini ? '+' : '−'}</button>
      )}
    </div>
  );
}

function BanScreen({ t, reason }: { t: Strings; reason: string }) {
  const ref = useFocusTrap<HTMLDivElement>();
  return (
    <div className="app notranslate" translate="no">
      <div ref={ref} tabIndex={-1} className="ban-screen" role="alertdialog" aria-modal="true"
        aria-label={t.bannedTitle}>
        <Logo size={64} />
        <h1>{t.bannedTitle}</h1>
        <p>{t.bannedSupport}</p>
        {reason && <p className="dim">{reason}</p>}
        <a className="btn btn-primary ban-support" data-autofocus
          href="mailto:djallelmouade06@gmail.com?subject=MJ%20Music%20ban%20appeal">
          {t.contactSupport}<span dir="ltr">djallelmouade06@gmail.com</span></a>
        <button type="button" className="btn btn-ghost" onClick={() => void signOut().then(() => location.reload())}>
          {t.signOut}</button>
      </div>
    </div>
  );
}

/* ---------- shared ---------- */
/** Country flag image (flagcdn); globe icon for Global. No flag emoji. */
function CountryFlag({ code, className = 'flag-img' }: { code: string; className?: string }) {
  const [bad, setBad] = useState(false);
  const src = flagUrl(code);
  useEffect(() => setBad(false), [code]);
  if (!src || bad) return <span className={`${className} flag-global`} aria-hidden="true"><Icon name="globe" size={16} /></span>;
  return <img className={className} src={src} srcSet={`${src} 1x, ${flagUrl(code, 80)} 2x`}
    alt="" aria-hidden="true" loading="lazy" onError={() => setBad(true)} />;
}
function Avatar({ profile, className = '' }: { profile: Profile | null; className?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [profile?.avatarUrl]);
  if (profile?.avatarUrl && !bad)
    return <img className={`avatar-img ${className}`} src={profile.avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setBad(true)} />;
  return <span aria-hidden="true">{(profile?.name || 'MJ').slice(0, 2).toUpperCase()}</span>;
}
/** Verified seal (TikTok-style scalloped badge, small, next to the name).
 *  Means: artist is in the verified registry (iTunes/Deezer/MusicBrainz)
 *  or this recording matched the official catalogue/chart. */
const SEAL_PATH = "M22.65 12.00 L22.24 12.90 L21.38 13.65 L20.84 14.37 L20.95 15.26 L21.31 16.34 L21.22 17.32 L20.42 17.89 L19.30 18.12 L18.47 18.47 L18.12 19.30 L17.89 20.42 L17.33 21.22 L16.34 21.31 L15.26 20.95 L14.37 20.84 L13.65 21.38 L12.90 22.24 L12.00 22.65 L11.10 22.24 L10.35 21.38 L9.63 20.84 L8.74 20.95 L7.66 21.31 L6.68 21.22 L6.11 20.42 L5.88 19.30 L5.53 18.47 L4.70 18.12 L3.58 17.89 L2.78 17.33 L2.69 16.34 L3.05 15.26 L3.16 14.37 L2.62 13.65 L1.76 12.90 L1.35 12.00 L1.76 11.10 L2.62 10.35 L3.16 9.63 L3.05 8.74 L2.69 7.66 L2.78 6.67 L3.58 6.11 L4.70 5.88 L5.53 5.53 L5.88 4.70 L6.11 3.58 L6.67 2.78 L7.66 2.69 L8.74 3.05 L9.63 3.16 L10.35 2.62 L11.10 1.76 L12.00 1.35 L12.90 1.76 L13.65 2.62 L14.37 3.16 L15.26 3.05 L16.34 2.69 L17.32 2.78 L17.89 3.58 L18.12 4.70 L18.47 5.53 L19.30 5.88 L20.42 6.11 L21.22 6.68 L21.31 7.66 L20.95 8.74 L20.84 9.63 L21.38 10.35 L22.24 11.10 Z";
function VerifiedBadge({ track }: { track: Track }) {
  if (!isVerifiedArtist(track)) return null;
  const label = T[detectLang()].verifiedArtist;
  return <span className="verified-badge" role="img" aria-label={label} title={label}>
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <path fill="#1d9bf0" d={SEAL_PATH} />
      <path fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" d="M8.2 12.4l2.5 2.5 5-5.4" />
    </svg></span>;
}
function PageHeader({ ctx, title }: { ctx: Ctx; title: string }) {
  const unseen = !!ctx.announcement && localStorage.getItem('mj-announcement-seen') !== ctx.announcement;
  return <header className="page-head">
    <h1 className="large-title">{title}</h1>
    <span className="page-head-actions">
      <button className="bell-btn" aria-label={ctx.t.notifications}
        onClick={() => ctx.go({ name: 'notifications' })}>
        <Icon name="bell" size={22} />
        {unseen && <span className="bell-dot" aria-hidden="true" />}
      </button>
      <button className="profile-btn" aria-label={ctx.t.settings}
        onClick={() => ctx.go({ name: 'settings' })}>
        <Avatar profile={ctx.profile} />
        {ctx.profile && <span className="profile-flag"><CountryFlag code={ctx.profile.country} className="flag-img flag-badge" /></span>}
      </button>
    </span>
  </header>;
}
function NotificationsView(ctx: Ctx) {
  const { t } = ctx;
  const [sync, setSync] = useState(syncStatus());
  useEffect(() => {
    if (ctx.announcement) localStorage.setItem('mj-announcement-seen', ctx.announcement);
    const on = (e: Event) => setSync((e as CustomEvent).detail);
    window.addEventListener('mj-sync', on);
    return () => window.removeEventListener('mj-sync', on);
  }, [ctx.announcement]);
  // Real logic: newest original songs by artists you actually listen to
  // (favorites + history + starred), deduped, AI/cover filtered, and
  // only tracks you have not already played. No generic "new album
  // 2026" search junk, no duplicate/glitched rows.
  const followed = useLive(async () => {
    const [hist, favs] = await Promise.all([
      db.history.orderBy('at').reverse().limit(80).toArray(),
      db.favorites.toArray(),
    ]);
    const heard = new Set(hist.map((h) => h.trackId));
    const names = [...new Set([...favs.map((f) => f.track.artist), ...hist.map((h) => h.track.artist)]
      .map((a) => a.split(',')[0].trim()).filter(Boolean))].slice(0, 4);
    const out: Track[] = [];
    for (const name of names) {
      const found = (await filterToRegistry(keepOriginals(await searchSongs(name, 10).catch(() => [] as Track[])), { query: name, explicitArtistQuery: true }))
        .filter((tr) => tr.artist.toLowerCase().includes(name.toLowerCase().split(' ')[0])
          && !heard.has(tr.id))
        .sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0)
          || (b.playCount || 0) - (a.playCount || 0));
      out.push(...found.slice(0, 2));
    }
    const seen = new Set<string>();
    return enrichArtwork(out.filter((tr) => !seen.has(tr.id) && seen.add(tr.id)).slice(0, 8));
  }, [], { key: 'notifications', freshMs: 120_000 });
  const play = usePlayer((s) => s.playTrack);
  const empty = !ctx.announcement && !(followed.data?.length) && !followed.loading && sync.state !== 'error';
  const [, setPermTick] = useState(0);
  const perm = notificationPermission();
  return <div className="page">
    <h1 className="large-title">{t.notifications}</h1>
    {perm === 'default' && <section className="section"><div className="notif-card">
      <Icon name="bell" size={20} /><p>{t.enableNotifications}</p>
      <button type="button" className="btn btn-primary" onClick={() => void requestNotifications().then(() => setPermTick((x) => x + 1))}>{t.enableNotifications}</button>
    </div></section>}
    {perm === 'denied' && <section className="section"><div className="notif-card">
      <Icon name="bell" size={20} /><p>{t.notificationsBlocked}</p></div></section>}
    {ctx.announcement && <section className="section"><h2 className="notif-heading">{t.fromAdmin}</h2>
      <div className="notif-card"><Icon name="bell" size={20} /><p dir="auto">{ctx.announcement}</p></div></section>}
    {sync.state === 'error' && <section className="section">
      <div className="notif-card"><Icon name="bell" size={20} />
        <p>{t.libraryUploadFailed}</p></div></section>}
    {sync.state === 'ok' && currentSession() && <section className="section">
      <div className="notif-card"><Icon name="check" size={20} />
        <p>{t.librarySaved}.</p></div></section>}
    {!!followed.data?.length && <section className="section"><h2 className="notif-heading">{t.followedArtists}</h2>
      <div className="notif-list">{followed.data.map((tr) => (
        <button key={tr.id} className="notif-row" onClick={() => play(tr, followed.data || [tr])}>
          <Cover src={tr.cover} alt="" className="notif-art" />
          <span className="notif-main"><strong dir="auto">{tr.title}</strong>
            <span className="dim" dir="auto">{tr.artist}<VerifiedBadge track={tr} />{tr.year ? ` · ${tr.year}` : ''}</span></span>
          <Icon name="play" size={18} />
        </button>))}</div></section>}
    {followed.loading && !followed.data && <StateView kind="loading" title={t.loading} compact />}
    {empty && <StateView kind="empty" compact title={t.noNotifications} hint={t.noNotificationsSub} />}
  </div>;
}
// Display-size artwork: stored covers are 1000px, but rows/cards only
// show 44-160px. Decoding 1000px JPEGs per row was the scroll jank.
const ART_PX: [string, number][] = [
  ['row-art', 144], ['mini-art', 144], ['notif-art', 144], ['card-art', 320],
  ['pick-art', 600], ['hero-art', 600], ['detail-art', 500], ['np-art', 800],
  ['np-bg', 320], ['artist-bg', 500], ['artist-portrait', 320],
  ['artist-latest-art', 200], ['top-art', 200], ['stat-art', 256], ['tile-art', 256],
  ['collage-cell', 200], ['discography-art', 320],
];
const Cover = memo(function Cover({ src: rawSrc, alt, className = '' }: { src: string; alt: string; className?: string }) {
  // Re-render on low-data flips so already-mounted covers swap to the
  // light tier (sizedArt applies it) instead of keeping heavy URLs.
  const lowActive = useSyncExternalStore(subscribeLowData,
    () => getLowDataState().active, () => false);
  const px = ART_PX.find(([c]) => className.includes(c))?.[1] ?? 400;
  const original = stripYouTubeThumb(rawSrc || '');
  const sized = sizedArt(original, px);
  // A sized variant can 404 (CDN size rules); retry the original URL
  // once before giving up to the placeholder.
  const [failed, setFailed] = useState('');
  const src = failed === sized && original !== sized ? original : sized;
  // Only the single Now Playing / detail hero is eager+high priority;
  // a shelf of pick cards all claiming high priority starved the
  // first real cover and the audio stream on slow connections.
  const hero = (className.includes('np-art') || className.includes('detail-art')) && !lowActive;
  return src && failed !== src
    ? <img className={className} src={src} alt={alt} decoding="async"
        loading={hero ? 'eager' : 'lazy'} fetchPriority={hero ? 'high' : lowActive ? 'low' : 'auto'}
        onError={() => setFailed(src)} />
    : <span className={`${className} cover-empty`}><Icon name="disc" size={28} /></span>;
});
/** Visible + haptic confirmation (add-to-playlist used to be silent,
    so users tapped again and thought nothing happened). */
export function showToast(msg: string, cover?: string) {
  try { navigator.vibrate?.(18); } catch { /* unsupported */ }
  window.dispatchEvent(new CustomEvent('mj-toast', { detail: { msg, cover } }));
}
const fillName = (tpl: string, name: string) => tpl.replace('{name}', decode(name));
/** Playlist cover: custom photo, else auto collage of up to 4 track
    artworks, else a designed gradient — never a blank gray square. */
function PlaylistCover({ playlist, className = '' }: { playlist: Playlist; className?: string }) {
  const arts = playlist.cover ? [playlist.cover] : playlistCoverArtworks(playlist);
  if (!arts.length) return (
    <span className={`${className} playlist-cover playlist-cover-empty`} aria-hidden="true">
      <Icon name="disc" size={34} />
      <span className="playlist-cover-initial">{decode(playlist.name).trim().slice(0, 1).toUpperCase()}</span>
    </span>);
  return (
    <span className={`${className} playlist-cover collage-${Math.min(arts.length, 4)}`} aria-hidden="true">
      {arts.slice(0, 4).map((src, i) => <Cover key={src + i} src={src} alt="" className="collage-cell" />)}
    </span>);
}
function Section({ title, children, onSeeAll, t }: { title: string; children: React.ReactNode; onSeeAll?: () => void; t?: Strings }) {
  return <section className="section"><div className="section-head"><h2>{title}</h2>
    {onSeeAll && <button className="see-all" onClick={onSeeAll}>{t?.seeAll}<Icon name="chevR" size={14} className="rtl-flip" /></button>}
  </div>{children}</section>;
}
const TrackCard = memo(function TrackCard({ track, list }: { track: Track; list: Track[] }) {
  const play = usePlayer((s) => s.playTrack);
  return <button className="card" onClick={() => play(track, list)}>
    <Cover src={track.cover} alt={track.title} className="card-art" />
    <span className="card-title">{track.title}</span><span className="card-sub">{track.artist}<VerifiedBadge track={track} /></span>
  </button>;
});
function Shelf({ tracks }: { tracks: Track[]; ctx: Ctx }) {
  if (!tracks.length) return <div className="shelf" aria-busy="true">{[1,2,3,4].map((i) => <div key={i} className="card skeleton" aria-hidden="true" />)}</div>;
  return <div className="shelf">{tracks.map((tr) => <TrackCard key={tr.id} track={tr} list={tracks} />)}</div>;
}
// Track.explicit is becoming a tri-state ('explicit' | 'clean' | 'unknown');
// read it through unknown so this compiles before and after that change.
const isExplicit = (tr: Track) => {
  const v = tr.explicit as unknown;
  return v === 'explicit' || v === true;
};
const Row = memo(function Row({ tr, i, tracks, t, openMenu, numbered, isCurrent, playing }: {
  tr: Track; i: number; tracks: Track[]; t: Strings;
  openMenu: (t: Track) => void; numbered?: boolean; isCurrent: boolean; playing: boolean;
}) {
  const play = usePlayer((s) => s.playTrack);
  return <div className={`row ${isCurrent ? 'playing' : ''}`}>
    <button type="button" className="row-hit" onClick={() => play(tr, tracks)}
      aria-current={isCurrent ? 'true' : undefined}
      aria-label={`${t.playSong}: ${tr.title} — ${tr.artist}${isExplicit(tr) ? ` (${t.explicit})` : ''}`}>
      {numbered && <span className="row-num" aria-hidden="true">{i + 1}</span>}
      <Cover src={tr.cover} alt="" className="row-art" />
      <span className="row-main"><span className="row-title">{tr.title}
        {isExplicit(tr) && <span className="explicit" aria-hidden="true">E</span>}</span>
        <span className="row-sub">{tr.artist}<VerifiedBadge track={tr} />{tr.album ? ` · ${tr.album}` : ''}</span></span>
      {isCurrent && playing && <span className="eq" aria-hidden="true"><i /><i /><i /></span>}
    </button>
    <span className="row-end">{fmtTime(tr.duration)}
      <button type="button" className="icon-btn small" aria-label={`${t.more}: ${tr.title}`}
        onClick={() => openMenu(tr)}>
        <Icon name="dots" size={18} /></button></span>
  </div>;
});
function Rows({ tracks, ctx, numbered }: { tracks: Track[]; ctx: Ctx; numbered?: boolean }) {
  const currentId = usePlayer((s) => s.queue[s.index]?.id);
  const playing = usePlayer((s) => s.playing);
  // Windowed rendering: history/playlists can hold hundreds of rows;
  // mounting them all (each with artwork) janks the first paint.
  const lowActive = useSyncExternalStore(subscribeLowData,
    () => getLowDataState().active, () => false);
  const pageSize = lowActive ? 36 : 60;
  const [limit, setLimit] = useState(pageSize);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => { setLimit(pageSize); }, [tracks, pageSize]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || limit >= tracks.length) return;
    const io = new IntersectionObserver(
      (es) => { if (es[0].isIntersecting) setLimit((n) => n + (lowActive ? 36 : 80)); },
      // Shorter lookahead in low-data: artwork for off-screen rows is
      // data spent before the user ever scrolls to it.
      { rootMargin: lowActive ? '200px' : '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [limit, tracks.length, lowActive]);
  return <div className="rows">{tracks.slice(0, limit).map((tr, i) => (
    <Row key={tr.id + i} tr={tr} i={i} tracks={tracks} t={ctx.t}
      openMenu={ctx.openMenu} numbered={numbered}
      isCurrent={currentId === tr.id} playing={currentId === tr.id && playing} />))}
    {limit < tracks.length && <div ref={sentinel} className="rows-sentinel" aria-hidden="true" />}
  </div>;
}
function AlbumShelf({ albums, ctx, loading = true, err = false, onRetry }: {
  albums: Album[]; ctx: Ctx; loading?: boolean; err?: boolean; onRetry?: () => void;
}) {
  if (!albums.length) return loading
    ? <div className="shelf" aria-busy="true">{[1,2,3,4].map((i) => <div key={i} className="card skeleton" aria-hidden="true" />)}</div>
    : <StateView kind={err ? 'error' : 'empty'} compact
        title={err ? ctx.t.genericError : ctx.t.noResults}
        actionLabel={err && onRetry ? ctx.t.retry : undefined} onAction={onRetry} />;
  return <div className="shelf">{albums.map((a) => (
    <button key={a.id} className="card" onPointerEnter={() => a.id && swrWarm(`album:v3:${a.id}`, 600_000, () => getAlbum(a.id))} onClick={() => ctx.go({ name: 'album', id: a.id })}>
      <Cover src={a.cover} alt={a.name} className="card-art" />
      <span className="card-title">{a.name}</span><span className="card-sub">{a.artist}</span>
    </button>))}</div>;
}
/** Artist discography: a clear grid (not a buried horizontal shelf) with
    official artwork, year and track count; every card opens its album. */
function DiscographyGrid({ albums, ctx }: { albums: Album[]; ctx: Ctx }) {
  return <div className="discography-grid">{albums.map((a) => (
    <button key={a.id + a.name} className="discography-card"
      onPointerEnter={() => a.id && swrWarm(`album:v3:${a.id}`, 600_000, () => getAlbum(a.id))}
      onClick={() => ctx.go({ name: 'album', id: a.id })}>
      <Cover src={a.cover} alt={a.name} className="discography-art" />
      <span className="card-title">{a.name}</span>
      <span className="card-sub">{[a.year, a.songCount ? `${a.songCount} ${ctx.t.tracks}` : ''].filter(Boolean).join(' · ') || a.artist}</span>
    </button>))}</div>;
}
function ArtistShelf({ artists, ctx, loading = true, err = false, onRetry }: {
  artists: Artist[]; ctx: Ctx; loading?: boolean; err?: boolean; onRetry?: () => void;
}) {
  if (!artists.length) return loading
    ? <div className="shelf" aria-busy="true">{[1,2,3,4].map((i) => <div key={i} className="card skeleton" aria-hidden="true" />)}</div>
    : <StateView kind={err ? 'error' : 'empty'} compact
        title={err ? ctx.t.genericError : ctx.t.noResults}
        actionLabel={err && onRetry ? ctx.t.retry : undefined} onAction={onRetry} />;
  return <div className="shelf artist-shelf">{artists.map((a) => (
    <button key={a.id} className="card artist-card" onPointerEnter={() => a.id && swrWarm(`artist:v4:${a.id}`, 600_000, () => getArtist(a.id))} onClick={() => ctx.go({ name: 'artist', id: a.id })}>
      <Cover src={a.cover} alt={a.name} className="card-art round" />
      <span className="card-title center">{a.name}</span>
    </button>))}</div>;
}
// Home chart = real global chart (iTunes US/FR + Deezer world) matched to
// full streams; see engine/global.ts. No hardcoded/Bollywood defaults.


/* ---------- Listen Now ---------- */
function ListenNow(ctx: Ctx) {
  const { t } = ctx;
  const country = ctx.profile?.country || 'global';
  const [retryKey, setRetryKey] = useState(0);
  const retry = () => setRetryKey((k) => k + 1);
  const chart = useLive(() => loadChart(country), [country, retryKey],
    { key: `chart:${country}:20`, freshMs: retryKey ? 0 : 300_000 });
  const made = useLive(() => madeForYou(), [], { key: 'home-made', freshMs: 1_800_000 });
  const recent = useLive(async () => enrichArtwork((await db.history.orderBy('at').reverse().limit(12).toArray()).map((r) => r.track)), [], { key: 'home-recent', freshMs: 300_000 });
  const albums = useLive(() => searchAlbums('new album 2026', 14).then((a) => enrichAlbumArtwork(a.filter((x) => !nonOriginalReason({ title: x.name, artist: x.artist })))).catch(async () =>
    ((await (await fetch('/data/fallback.json')).json()).albums || []).map(mapAlbum)),
    [retryKey], { key: 'new-albums', freshMs: retryKey ? 0 : 1_800_000 });
  const artists = useLive(async () => {
    const junk = /publishing|universal|\bobo\b|\binc\.?\b|records|entertainment/i;
    const fromChart = [...new Map((chart.data || []).map((tr) => [tr.artist.split(',')[0].trim().toLowerCase(), tr])).values()]
      .filter((tr) => !junk.test(tr.artist))
      .map((tr) => ({ id: tr.artistId || tr.artist, name: tr.artist.split(',')[0], cover: tr.cover }));
    if (fromChart.length >= 4) return enrichArtistArtwork(fromChart.slice(0, 12));
    const found = await searchArtists(chart.data?.[0]?.artist || 'Imagine Dragons', 12).catch(async () =>
      ((await (await fetch('/data/fallback.json')).json()).artists || []).map(mapArtist));
    const seen = new Set<string>();
    return enrichArtistArtwork(found.filter((x: Artist) => { const k = x.name.toLowerCase(); if (junk.test(x.name) || seen.has(k)) return false; seen.add(k); return true; }));
  }, [chart.data, retryKey], { key: `home-artists:${country}`, freshMs: retryKey ? 0 : 1_800_000 });
  const hero = chart.data?.[0];
  const play = usePlayer((s) => s.playTrack);
  const hour = new Date().getHours();
  const greet = hour < 12 ? t.goodMorning : hour < 18 ? t.goodAfternoon : t.goodEvening;
  return <div className="page">
    <PageHeader ctx={ctx} title={homeLabel(t)} />
    {ctx.profile?.name && <p className="greeting">{greet}, {ctx.profile.name}</p>}
    <Section title={t.topPicks} t={t}>
      {!hero && (chart.loading
        ? <div className="shelf" aria-busy="true"><div className="pick-card skeleton" aria-hidden="true" /></div>
        : <StateView kind="error" compact title={t.genericError}
            actionLabel={t.retry} onAction={retry} />)}
      {hero && <div className="shelf pick-shelf">{(chart.data || []).slice(0, 6).map((tr) => (
        <button key={tr.id} className="pick-card" onClick={() => play(tr, chart.data || [tr])}>
          <Cover src={tr.cover} alt={tr.title} className="pick-art" />
          <span className="pick-meta"><span className="pick-kicker">{t.topCharts}</span>
            <span className="pick-title">{tr.title}</span>
            <span className="pick-sub">{tr.artist}<VerifiedBadge track={tr} /></span></span>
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
        : chart.loading
          ? <div className="rows" aria-busy="true">{[1,2,3,4,5].map((i) => <div key={i} className="row skeleton" aria-hidden="true" />)}</div>
          : <StateView kind="error" compact title={t.genericError}
              actionLabel={t.retry} onAction={retry} />}</Section>
    <Section title={t.newReleases} t={t}>
      <AlbumShelf albums={albums.data || []} ctx={ctx}
        loading={albums.loading} err={albums.err} onRetry={retry} /></Section>
    <Section title={t.popularArtists} t={t}>
      <ArtistShelf artists={artists.data || []} ctx={ctx}
        loading={artists.loading} err={artists.err} onRetry={retry} /></Section>
  </div>;
}

/* ---------- Browse ---------- */
const GENRES = ['Pop', 'Rock', 'Hip-Hop', 'R&B', 'Electronic', 'Arabic', 'Jazz', 'Classical', 'Latin', 'K-Pop', 'Indie', 'Bollywood'];
const MOODS = ['Chill', 'Workout', 'Focus', 'Party', 'Romance', 'Sleep', 'Drive', 'Acoustic'];
const BROWSE_COUNTRIES = ['global', 'dz', 'fr', 'us', 'gb', 'in', 'eg', 'ma', 'sa', 'tr', 'kr'];
function Browse(ctx: Ctx) {
  const { t } = ctx;
  const [country, setCountry] = useState(ctx.profile?.country || 'global');
  const [retryKey, setRetryKey] = useState(0);
  const retry = () => setRetryKey((k) => k + 1);
  const chart = useLive(() => loadChart(country), [country, retryKey],
    { key: `chart:${country}:20`, freshMs: retryKey ? 0 : 300_000 });
  const albums = useLive(() => searchAlbums('new album 2026', 14).then((a) => enrichAlbumArtwork(a.filter((x) => !nonOriginalReason({ title: x.name, artist: x.artist })))),
    [retryKey], { key: 'new-albums', freshMs: retryKey ? 0 : 1_800_000 });
  return <div className="page">
    <PageHeader ctx={ctx} title={newLabel(t)} />
    <Section title={t.newReleases} t={t}>
      <AlbumShelf albums={albums.data || []} ctx={ctx}
        loading={albums.loading} err={albums.err} onRetry={retry} /></Section>
    <Section title={t.genres} t={t}><div className="grid">
      {GENRES.map((g) => <button key={g} className="tile" onClick={() => ctx.go({ name: 'search', q: `${g} hits` })}>{localizedTerm(g, ctx.lang)}</button>)}
    </div></Section>
    <Section title={t.moods} t={t}><div className="chip-row">
      {MOODS.map((m) => <button key={m} className="chip" onClick={() => ctx.go({ name: 'search', q: `${m} playlist` })}>{localizedTerm(m, ctx.lang)}</button>)}
    </div></Section>
    <Section title={t.topCharts} t={t}>
      <div className="chip-row">{BROWSE_COUNTRIES.map((c) => (
        <button key={c} aria-pressed={country === c} className={`chip ${country === c ? 'active' : ''}`} onClick={() => setCountry(c)}><CountryFlag code={c} className="flag-img flag-chip" />{countryName(c, ctx.lang)}</button>))}</div>
      {chart.data?.length
        ? <Rows tracks={chart.data.slice(0, 10)} ctx={ctx} numbered />
        : chart.loading
          ? <StateView kind="loading" title={t.loading} compact />
          : <StateView kind="error" compact title={t.genericError}
              actionLabel={t.retry} onAction={retry} />}
    </Section>
  </div>;
}

/* ---------- Radio ---------- */
function RadioView(ctx: Ctx) {
  const { t } = ctx;
  const recent = useLive(async () => { const tr = (await db.history.orderBy('at').reverse().limit(1).toArray())[0]?.track; return tr ? (await enrichArtwork([tr]))[0] : tr; }, [], { key: 'radio-recent' });
  const [retryKey, setRetryKey] = useState(0);
  const stations = useLive(() => Promise.all(['Pop', 'Rock', 'Arabic', 'Chill'].map(async (g) => ({
    name: `${localizedTerm(g, ctx.lang)} ${t.radio}`, tracks: await enrichArtwork(await filterToRegistry(keepOriginals(await searchSongs(`${g} radio hits`, 16)))),
  }))), [retryKey], { key: `radio-stations:${ctx.lang}`, freshMs: retryKey ? 0 : 600_000 });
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
    <Section title={t.stations} t={t}>
      {stations.data?.some((s) => s.tracks.length) ? <div className="grid">
        {stations.data.map((s) => (
          <button key={s.name} className="tile station-tile" disabled={!s.tracks.length}
            onClick={() => play(s.tracks, 0, true)}>
            {s.tracks[0] && <Cover src={s.tracks[0].cover} alt="" className="tile-art" />}{s.name}
          </button>))}
      </div>
      : stations.loading ? <StateView kind="loading" title={t.loading} compact />
      : <StateView kind="error" compact title={t.genericError}
          actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />}
    </Section>
  </div>;
}

/* ---------- Search ---------- */
function SearchView(ctx: Ctx & { q: string; setQ: (v: string) => void }) {
  const { t, q, setQ } = ctx;
  const [deb, setDeb] = useState(q);
  // Low-data: longer debounce = fewer full searches per typed word.
  useEffect(() => { const id = setTimeout(() => setDeb(q.trim()), isLowDataActive() ? 650 : 350); return () => clearTimeout(id); }, [q]);
  useEffect(() => { if (deb) logEvent('search', undefined, deb); }, [deb]);
  const [genre,setGenre]=useState(''); const [explicit,setExplicit]=useState<ExplicitFilter>('all'); const [sort,setSort]=useState<SortKey>('relevance');
  const [retryKey,setRetryKey]=useState(0);
  const [cat,setCat]=useState<'all'|'songs'|'artists'|'albums'|'playlists'>('all');
  const [recent,setRecent]=useState<string[]>(() => loadRecentSearches());
  // Instant suggestions while typing (Spotify instant search), light fetch.
  const [sugg,setSugg]=useState<string[]>([]);
  useEffect(() => {
    const v=q.trim(); if (v.length<2 || v===deb) { setSugg([]); return; }
    let on=true; const id=setTimeout(() => { void searchSuggestions(v).then((x)=>{ if(on) setSugg(x); }).catch(()=>{}); }, isLowDataActive() ? 700 : 180);
    return () => { on=false; clearTimeout(id); };
  }, [q, deb]);
  const res = useLive(async () => {
    if (!deb) return null;
    const hist = await db.history.orderBy('at').reverse().limit(30).toArray().catch(() => []);
    const boostArtists = [...new Set(hist.map((h) => h.track.artist))];
    const r=await searchAll(deb, { boostArtists });
    return r;
  }, [deb, retryKey], deb ? { key: `search:${deb.toLowerCase()}`, freshMs: retryKey ? 0 : 120_000 } : undefined);
  useEffect(() => { if (deb && res.data) setRecent(pushRecentSearch(deb)); }, [deb, res.data]);
  const playTop = usePlayer((s) => s.playTrack);
  const failedSources = res.data
    ? (Object.entries(res.data.sources) as [string, string][]).filter(([, v]) => v === 'failed').map(([k]) => k)
    : [];
  const facets = res.data ? facetCounts([...res.data.official,...res.data.more] as never, deb) : null;
  const filt = (xs: Track[]) => sortTracks(applyFilters(xs as never,{genres:genre?[genre]:undefined,explicit}) as never, sort) as unknown as Track[];
  const [browseRetry, setBrowseRetry] = useState(0);
  const browseQ = useLive(() => loadChart(ctx.profile?.country || 'global'),
    [ctx.profile?.country, browseRetry],
    { key: `chart:${ctx.profile?.country || 'global'}:20`, freshMs: browseRetry ? 0 : 300_000 });
  const desktopInput = useRef<HTMLInputElement>(null);
  const [openingPlaylist, setOpeningPlaylist] = useState<string | null>(null);
  /* Visible vs raw counts drive the state: a category/filter that hides
     everything is an empty state with a way out, an all-empty result
     with failed sources is an error with retry — never a blank page
     and never "no results" for an artist-only match. */
  const visibleSongs = res.data ? filt(res.data.official).length + filt(res.data.more).length : 0;
  const rawTotal = res.data
    ? res.data.official.length + res.data.more.length + res.data.artists.length
      + res.data.albums.length + res.data.playlists.length + (res.data.topResult ? 1 : 0)
    : 0;
  const visible = !res.data ? 0
    : cat === 'songs' ? visibleSongs
    : cat === 'artists' ? res.data.artists.length
    : cat === 'albums' ? res.data.albums.length
    : cat === 'playlists' ? res.data.playlists.length
    : visibleSongs + res.data.artists.length + res.data.albums.length
      + res.data.playlists.length + (res.data.topResult ? 1 : 0);
  const outcome = searchOutcome(visible, rawTotal, failedSources.length);
  const typing = q.trim() !== deb;
  const busy = typing || (!!deb && res.loading);
  const clearFilters = () => { setGenre(''); setExplicit('all'); setSort('relevance'); setCat('all'); };
  return <div className="page">
    <PageHeader ctx={ctx} title={t.search} />
    {/* desktop only — on iPhone the morphing glass field in the dock is the input */}
    <div className="searchbox big search-top"><Icon name="search" size={18} />
      <input ref={desktopInput} value={q} type="search" enterKeyHint="search"
        onChange={(e) => setQ(e.target.value)} placeholder={t.searchPh} aria-label={t.search}
        onKeyDown={(e) => { if (e.key === 'Enter') setDeb(q.trim()); }} />
      {q && <button type="button" className="icon-btn small" aria-label={t.clearSearch}
        onClick={() => { setQ(''); desktopInput.current?.focus(); }}><Icon name="x" size={16} /></button>}
    </div>
    <p className="sr-only" role="status" aria-live="polite">
      {busy && deb ? t.searching
        : deb && res.data ? (outcome === 'results' ? `${visible} ${t.tracks}` : t.noResults)
        : ''}
    </p>
    {busy && deb && res.data && (
      <p className="search-busy" role="status" aria-busy="true">
        <Spinner size={16} />{t.searching}</p>)}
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
        <button key={g} className="chip" onClick={() => setQ(`${g} hits`)}>{localizedTerm(g, ctx.lang)}</button>))}</div>
      <Section title={`${t.topIn} ${countryName(ctx.profile?.country || 'global', ctx.lang)}`} t={t}>
        {browseQ.data?.length
          ? <Rows tracks={browseQ.data.slice(0, 10)} ctx={ctx} numbered />
          : browseQ.loading
            ? <StateView kind="loading" title={t.loading} compact />
            : <StateView kind="error" title={t.searchError} compact
                actionLabel={t.retry} onAction={() => setBrowseRetry((k) => k + 1)} />}
      </Section>
    </>}
    {sugg.length > 0 && <div className="sugg-list" aria-label={t.search}
      onKeyDown={(e) => { if (e.key === 'Escape') setSugg([]); }}>
      {sugg.map((x) => <button type="button" key={x} className="sugg-row" onClick={() => { setQ(x.split(' — ')[0]); setSugg([]); }}>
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
      {cat==='artists' && res.data.artists.length > 0 && <Section title={t.artists} t={t}><ArtistShelf artists={res.data.artists} ctx={ctx} /></Section>}
      {facets && <div className="chip-row">
      <button aria-pressed={!genre} className={'chip'+(!genre?' active':'')} onClick={()=>setGenre('')}>{t.all}</button>
      {facets.genres.slice(0,8).map(({value:g,count:n})=><button key={g} aria-pressed={genre===g} className={'chip'+(genre===g?' active':'')} onClick={()=>setGenre(genre===g?'':g)}>{localizedTerm(g, ctx.lang)} {n}</button>)}
      <button aria-pressed={explicit==='clean'} className={'chip'+(explicit==='clean'?' active':'')} onClick={()=>setExplicit(explicit==='clean'?'all':'clean')}>{t.cleanOnly}</button>
      <button aria-pressed={sort==='popularity'} className={'chip'+(sort==='popularity'?' active':'')} onClick={()=>setSort(sort==='popularity'?'relevance':'popularity')}>{t.popular}</button>
      <button aria-pressed={sort==='newest'} className={'chip'+(sort==='newest'?' active':'')} onClick={()=>setSort(sort==='newest'?'relevance':'newest')}>{t.newest}</button>
    </div>}
      {explicit==='clean' && <p className="filter-note">{t.cleanNote}</p>}
      {failedSources.length > 0 && outcome === 'results' && (
        <p className="partial-banner" role="status">
          {t.partialResults}
          <button type="button" className="partial-retry" disabled={res.loading}
            onClick={() => setRetryKey((k) => k + 1)}>{t.retry}</button>
        </p>)}
    {res.data.correctedQuery && res.data.correctedQuery.toLowerCase()!==deb.toLowerCase() && <p className="empty">{t.didYouMean}: <button className="link-btn" onClick={() => setQ(res.data!.correctedQuery!)}>{res.data.correctedQuery}</button></p>}
    {(cat==='all'||cat==='songs') && filt(res.data.official).length > 0 && <Section title={t.songs} t={t}><Rows tracks={filt(res.data.official)} ctx={ctx} /></Section>}
      {cat==='all' && res.data.artists.length > 0 && <Section title={t.artists} t={t}><ArtistShelf artists={res.data.artists} ctx={ctx} /></Section>}
      {(cat==='all'||cat==='albums') && res.data.albums.length > 0 && <Section title={t.albums} t={t}><AlbumShelf albums={res.data.albums} ctx={ctx} /></Section>}
      {(cat==='all'||cat==='songs') && filt(res.data.more).length > 0 && <Section title={t.moreResults} t={t}><Rows tracks={filt(res.data.more)} ctx={ctx} /></Section>}
      {(cat==='all'||cat==='playlists') && res.data.playlists.length > 0 && <Section title={t.playlists} t={t}>
        <div className="shelf">{res.data.playlists.map((pl) => (
          <button key={pl.id} className="card" disabled={openingPlaylist === pl.id}
            aria-busy={openingPlaylist === pl.id}
            onClick={() => {
              setOpeningPlaylist(pl.id);
              void getPlaylistTracks(pl.id)
                .then((tracks) => {
                  if (tracks.length) ctx.go({ name: 'shelf', title: pl.name, tracks });
                  else showToast(t.noResults);
                })
                .catch(() => showToast(t.error))
                .finally(() => setOpeningPlaylist(null));
            }}>
            <Cover src={pl.cover} alt={pl.name} className="card-art" />
            <span className="card-title">{pl.name}</span>
            <span className="card-sub">{openingPlaylist === pl.id ? t.loading
              : pl.songCount ? `${pl.songCount} ${t.tracks}` : t.playlists}</span>
          </button>))}</div></Section>}
      {outcome === 'error' && (
        <StateView kind="error" title={t.searchError}
          actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />)}
      {outcome === 'empty' && (
        <StateView kind="empty" title={t.noResults} hint={t.noResultsHint}
          actionLabel={rawTotal > 0 ? t.clearAll : undefined}
          onAction={rawTotal > 0 ? clearFilters : undefined} />)}
    </>}
    {deb && res.err && !res.data && (
      <StateView kind="error" title={t.searchError}
        actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />)}
    {deb && !res.data && !res.err && (
      <StateView kind="loading" title={t.searching} />)}
  </div>;
}

/* ---------- Library ---------- */
function Library(ctx: Ctx) {
  const { t } = ctx;
  const [refresh, setRefresh] = useState(0);
  const playlists = useLive(async () => {
    const pls = await listPlaylists(); // deduped + merged
    // Enrich the first 4 tracks of each playlist for the collage.
    const heads = pls.flatMap((x) => x.tracks.slice(0, 4));
    const enriched = await enrichArtwork(heads);
    const byId = new Map(enriched.map((tr) => [tr.id, tr]));
    return pls.map((x) => ({ ...x,
      tracks: x.tracks.map((tr, i) => (i < 4 && byId.get(tr.id)) || tr) }));
  }, [refresh], { key: 'library-playlists' });
  const recent = useLive(async () => enrichArtwork((await db.history.orderBy('at').reverse().limit(10).toArray()).map((r) => r.track)), [], { key: 'home-recent', freshMs: 300_000 });
  const [creating, setCreating] = useState(false);
  const items = [
    { icon: 'heart', label: t.favorites, go: () => ctx.go({ name: 'favorites' }) },
    { icon: 'download', label: t.downloads, go: () => ctx.go({ name: 'downloads' }) },
    { icon: 'folder', label: t.localFiles, go: () => ctx.go({ name: 'local' }) },
    { icon: 'clock', label: t.history, go: () => ctx.go({ name: 'history' }) },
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
    <button className="btn library-import-btn" onClick={() => ctx.go({ name: 'import' })}><Icon name="import" size={18} />{t.importLib}</button>
    <UploadLibraryButton t={t} />
    <Section title={t.playlists} t={t}>
      <div className="shelf">
        <button className="card" onClick={() => setCreating(true)}>
          <span className="card-art cover-empty"><Icon name="plus" size={30} /></span>
          <span className="card-title">{t.newPlaylist}</span>
        </button>
        {(playlists.data || []).map((p) => (
          <button key={p.uid || p.id} className="card" onClick={() => ctx.go({ name: 'playlist', id: p.id! })}>
            <PlaylistCover playlist={p} className="card-art" />
            <span className="card-title">{decode(p.name) || t.playlists}</span>
            <span className="card-sub">{p.tracks.length} {t.tracks}</span>
          </button>))}
      </div>
      {playlists.loading && !playlists.data && <StateView kind="loading" title={t.loading} compact />}
      {playlists.err && !playlists.data && <StateView kind="error" title={t.genericError} compact
        actionLabel={t.retry} onAction={() => setRefresh((r) => r + 1)} />}
    </Section>
    {recent.data && recent.data.length > 0 && <Section title={t.recently} t={t}><Shelf tracks={recent.data} ctx={ctx} /></Section>}
    <Suspense fallback={null}><CollabSection lang={ctx.lang} /></Suspense>
    <footer className="library-footer">
      <LegalLinks t={t} go={(doc) => ctx.go({ name: 'legal', doc })} />
      <p className="credits-note">{t.creditsNote}</p>
    </footer>
    {creating && <CreatePlaylistSheet t={t} onClose={() => setCreating(false)}
      onCreate={async (name) => {
        const { playlist, created } = await createPlaylist(name);
        scheduleLibrarySync();
        setRefresh((r) => r + 1);
        showToast(fillName(created ? t.playlistCreated : t.playlistExists, playlist.name));
        if (!created && playlist.id != null) {
          setCreating(false);
          ctx.go({ name: 'playlist', id: playlist.id });
          return true; // navigated: sheet entry was replaced by go()
        }
        return false;
      }} />}
  </div>;
}

/** Create-playlist sheet: focus trap + return, Escape/backdrop/Android
 *  back close, busy state while creating, error stays in the sheet. */
function CreatePlaylistSheet({ t, onClose, onCreate }: {
  t: Strings; onClose: () => void; onCreate: (name: string) => Promise<boolean>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const close = useBackOverlay(true, onClose);
  const ref = useFocusTrap<HTMLFormElement>(() => { if (!busy) close(); });
  return <div className="sheet-backdrop" onClick={() => { if (!busy) close(); }}>
    <form ref={ref} tabIndex={-1} className="sheet" role="dialog" aria-modal="true"
      aria-label={t.newPlaylist} aria-busy={busy}
      onClick={(e) => e.stopPropagation()}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !name.trim()) return;
        setBusy(true); setErr('');
        try {
          const navigated = await onCreate(name.trim());
          if (!navigated) close();
        } catch { setErr(t.genericError); setBusy(false); }
      }}>
      <h3>{t.newPlaylist}</h3>
      <input className="text-input" value={name} disabled={busy}
        onChange={(e) => setName(e.target.value)} placeholder={t.name}
        aria-label={t.playlistName} autoFocus />
      {err && <p className="sheet-error" role="alert">{err}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
        {busy ? <Spinner size={18} /> : null}{t.create}</button>
      <button type="button" className="btn" disabled={busy} onClick={close}>{t.cancel}</button>
    </form></div>;
}

/** Edit-cover sheet: same dialog contract, upload/apply busy + error. */
function EditCoverSheet({ t, playlist, onClose, onApply }: {
  t: Strings; playlist: Playlist; onClose: () => void;
  onApply: (cover: string | undefined, source?: 'custom' | 'track') => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const close = useBackOverlay(true, onClose);
  const ref = useFocusTrap<HTMLDivElement>(() => { if (!busy) close(); });
  const apply = async (cover: string | undefined, source?: 'custom' | 'track') => {
    if (busy) return;
    setBusy(true); setErr('');
    try { await onApply(cover, source); close(); }
    catch { setErr(t.genericError); setBusy(false); }
  };
  return <div className="sheet-backdrop" onClick={() => { if (!busy) close(); }}>
    <div ref={ref} tabIndex={-1} className="sheet" role="dialog" aria-modal="true"
      aria-label={t.editCover} aria-busy={busy}
      onClick={(e) => e.stopPropagation()}>
      <h3>{t.editCover}</h3>
      <label className="btn btn-primary file-btn" aria-disabled={busy}>
        {busy ? <Spinner size={18} /> : null}{t.uploadCover}
        <input type="file" accept="image/*" hidden disabled={busy} onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = '';
          if (!f) return;
          try { await apply(await fileToCoverDataUrl(f), 'custom'); }
          catch { setErr(t.genericError); }
        }} /></label>
      {playlistCoverArtworks(playlist).length > 0 && <>
        <p className="menu-label">{t.chooseFromSongs}</p>
        <div className="cover-choices">
          {[...new Set(playlist.tracks.map((tr) => tr.cover).filter(Boolean))].slice(0, 12).map((src) => (
            <button key={src} type="button" disabled={busy}
              aria-label={t.chooseFromSongs} aria-pressed={playlist.cover === src}
              className={playlist.cover === src ? 'cover-choice selected' : 'cover-choice'}
              onClick={() => void apply(src, 'track')}>
              <Cover src={src} alt="" className="cover-choice-art" />
              {playlist.cover === src && <span className="cover-choice-check"><Icon name="check" size={16} /></span>}
            </button>))}
        </div></>}
      {err && <p className="sheet-error" role="alert">{err}</p>}
      <button type="button" className="btn" disabled={busy} onClick={() => void apply(undefined)}>
        {t.autoCover}</button>
      <button type="button" className="btn" disabled={busy} onClick={close}>{t.cancel}</button>
    </div></div>;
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
    const { created } = await upsertImportedPlaylist(plName, tracks, `tmm:${url}`);
    const existing = !created;
    scheduleLibrarySync();
    const uploaded = currentSession() ? await runLibrarySync() : false;
    setSaved(`${existing ? t.tmmAlreadyMj : t.tmmAddedMj} “${plName}” · ${tracks.length} ${t.tracks} · ${uploaded ? t.librarySaved : t.libraryUploadFailed}`);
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
  const [retryKey, setRetryKey] = useState(0);
  const data = useLive(async () => enrichArtwork(ctx.kind === 'favorites'
    ? (await db.favorites.orderBy('at').reverse().toArray()).map((r) => r.track)
    : (await db.history.orderBy('at').reverse().toArray()).map((r) => r.track)),
    [ctx.kind, retryKey], { key: `collection:${ctx.kind}` });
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
          try { setTmm(await (await loadTmm()).createTuneMyMusicLiked(tracks)); } catch { setTmm(t.error); }
          setTmmBusy(false); }}>
        {tmmBusy ? <Spinner size={16} /> : <BrandIcon id="tunemymusic" size={20} />}{tmmBusy ? t.tmmCreating : t.tmmSend}</button>}
    </div>}
    {tmm && (tmm.startsWith('http')
      ? <TuneMyMusicPanel {...ctx} url={tmm} name={t.favorites} tracks={tracks} />
      : <p className="import-result" role="status">{tmm}</p>)}
    {tracks.length ? <Rows tracks={tracks} ctx={ctx} />
      : data.loading ? <StateView kind="loading" title={t.loading} compact />
      : data.err ? <StateView kind="error" title={t.genericError} compact
          actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />
      : <StateView kind="empty" compact
          title={ctx.kind === 'favorites' ? t.favorites : t.history}
          hint={ctx.kind === 'favorites' ? t.emptyFav : t.emptyHist} />}
  </div>;
}
/** Downscale an uploaded cover to a 600px JPEG data URL so it can
    live in IndexedDB and sync with the library JSON. */
async function fileToCoverDataUrl(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  try {
    const size = Math.min(600, Math.max(bmp.width, bmp.height));
    const scale = size / Math.max(bmp.width, bmp.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally { bmp.close(); }
}
function PlaylistView(ctx: Ctx & { id: number }) {
  const { t } = ctx;
  const [pl, setPl] = useState<Playlist | null>(null);
  const [tmm, setTmm] = useState<string | null>(null);
  const [tmmBusy, setTmmBusy] = useState(false);
  const [editingCover, setEditingCover] = useState(false);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [retryKey, setRetryKey] = useState(0);
  useEffect(() => {
    let on = true; setLoadState('loading');
    void cleanupPlaylists().then(() => db.playlists.get(ctx.id))
      .then(async (p) => {
        if (!on) return;
        if (!p) { setPl(null); setLoadState('missing'); return; }
        setPl({ ...p, tracks: await enrichArtwork(p.tracks) });
        setLoadState('ready');
      })
      .catch(() => { if (on) setLoadState('error'); });
    return () => { on = false; };
  }, [ctx.id, retryKey]);
  const applyCover = async (cover: string | undefined, source?: 'custom' | 'track') => {
    if (!pl?.id) return;
    const next = await setPlaylistCover(pl.id, cover, source);
    if (next) setPl({ ...next, tracks: pl.tracks });
    scheduleLibrarySync();
    showToast(t.coverUpdated, cover);
  };
  const play = usePlayer((s) => s.playTracks);
  if (!pl) return <div className="page">
    {loadState === 'loading' && <StateView kind="loading" title={t.loading} />}
    {loadState === 'missing' && <StateView kind="empty" title={t.noResults} hint={t.emptyPl} />}
    {loadState === 'error' && <StateView kind="error" title={t.genericError}
      actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />}
  </div>;
  const move = async (i: number, d: number) => {
    const tracks = [...pl.tracks]; const j = i + d;
    if (j < 0 || j >= tracks.length) return;
    [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    const next = { ...pl, tracks }; setPl(next); await db.playlists.put(next); scheduleLibrarySync();
  };
  return <div className="page">
    <div className="detail-head playlist-head">
      <button type="button" className="playlist-cover-btn" aria-label={t.editCover}
        onClick={() => setEditingCover(true)}>
        <PlaylistCover playlist={pl} className="detail-art" />
        <span className="playlist-cover-edit"><Icon name="plus" size={15} />{t.editCover}</span>
      </button>
      {editingCover && <EditCoverSheet t={t} playlist={pl}
        onClose={() => setEditingCover(false)} onApply={applyCover} />}
      <div className="detail-meta"><h1 className="detail-title">{decode(pl.name)}</h1>
        <p className="detail-sub">{pl.tracks.length} {t.tracks}</p>
        <div className="play-row">
          <button className="btn btn-primary" disabled={!pl.tracks.length} onClick={() => play(pl.tracks)}><Icon name="play" size={16} />{t.play}</button>
          <button className="btn" disabled={!pl.tracks.length} onClick={() => play(pl.tracks, 0, true)}><Icon name="shuffle" size={16} />{t.shufflePlay}</button>
        </div>
        <div className="play-row export-row">
          {(['CSV', 'JSON', 'M3U8'] as const).map((label) => (
            <button key={label} className="btn btn-small" disabled={!pl.tracks.length}
              onClick={async () => { const m = await loadMirror();
                const fn = label === 'CSV' ? m.exportCSV : label === 'JSON' ? m.exportJSON : m.exportM3U8;
                const file = fn(decode(pl.name), pl.tracks); m.downloadText(file.filename, file.text); }}>
              <Icon name="download" size={14} />{label}</button>
          ))}
          <button className="btn btn-small" disabled={!pl.tracks.length || tmmBusy}
            onClick={async () => {
              setTmmBusy(true); setTmm(null);
              try { setTmm(await (await loadTmm()).createTuneMyMusicLink(decode(pl.name), pl.tracks)); }
              catch { setTmm(t.error); }
              setTmmBusy(false);
            }}>
            {tmmBusy ? <Spinner size={14} /> : <BrandIcon id="tunemymusic" size={18} />}{tmmBusy ? t.tmmCreating : t.tmmSend}</button>
        </div>
        {tmm && (tmm.startsWith('http')
          ? <TuneMyMusicPanel {...ctx} url={tmm} name={decode(pl.name)} tracks={pl.tracks} />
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
          <button className="icon-btn small" aria-label={t.moveUp} onClick={(e) => { e.stopPropagation(); void move(i, -1); }}>↑</button>
          <button className="icon-btn small" aria-label={t.moveDown} onClick={(e) => { e.stopPropagation(); void move(i, 1); }}>↓</button>
          <button className="icon-btn small" aria-label={t.remove} onClick={async (e) => { e.stopPropagation();
            const next = { ...pl, tracks: pl.tracks.filter((_, x) => x !== i) }; setPl(next); await db.playlists.put(next); scheduleLibrarySync(); }}>
            <Icon name="trash" size={16} /></button>
        </span>
      </div>))}</div>
    {!pl.tracks.length && <StateView kind="empty" compact title={decode(pl.name)} hint={t.emptyPl} />}
  </div>;
}
function ArtistView(ctx: Ctx & { id: string }) {
  const { t } = ctx;
  const [retryKey, setRetryKey] = useState(0);
  const data = useLive(() => getArtist(ctx.id), [ctx.id, retryKey],
    { key: `artist:v4:${ctx.id}`, freshMs: retryKey ? 0 : 600_000 });
  const play = usePlayer((s) => s.playTracks);
  const [showAllTop, setShowAllTop] = useState(false);
  const [starred, setStarred] = useState(() => {
    try { return (JSON.parse(localStorage.getItem('mj-fav-artists') || '[]') as string[]).includes(ctx.id); }
    catch { return false; }
  });
  if (!data.data) return <div className="page">
    {data.err
      ? <StateView kind="error" title={t.genericError}
          actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />
      : <StateView kind="loading" title={t.loading} />}
  </div>;
  const { artist, topSongs, topAlbums, singles, similar } = data.data;
  const heroCover = artist.cover || topSongs[0]?.cover || topAlbums[0]?.cover || '';
  const latest = artist.latest || [...topAlbums, ...singles].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0))[0];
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
    {heroCover && <Cover src={heroCover} alt="" className="artist-bg" />}
    <div className="artist-chrome">
      <span className="artist-chrome-spacer" />
      <div className="artist-chrome-pill">
        <button aria-label={t.share} onClick={() => void shareArtist()}><Icon name="share" size={19} /></button>
        <span className="artist-chrome-sep" aria-hidden="true" />
        <button aria-label={t.more} onClick={() => topSongs[0] && ctx.openMenu(topSongs[0])}><Icon name="dots" size={20} /></button>
      </div>
    </div>
    <div className="artist-hero">
      {heroCover && <Cover src={heroCover} alt={artist.name} className="artist-portrait" />}
      {artist.followers ? <p className="artist-chip">{Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(artist.followers)} {t.followers}</p> : null}
      <h1 className="artist-name">{artist.name}{topSongs[0] && <VerifiedBadge track={topSongs[0]} />}</h1>
      <div className="artist-controls">
        <button className="artist-side" aria-label={t.artistInfo}
          onClick={() => document.getElementById('artist-latest')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
          <Icon name="info" size={21} /></button>
        <button className="artist-play" aria-label={t.play} disabled={!topSongs.length} onClick={() => play(topSongs)}><Icon name="play" size={26} /></button>
        <button className={`artist-side ${starred ? 'starred' : ''}`} aria-label={t.favorite} aria-pressed={starred}
          onClick={toggleStar}><Icon name="star" size={21} /></button>
      </div>
    </div>
    {!topSongs.length && !topAlbums.length && !singles.length &&
      <StateView kind="empty" compact title={t.noResults} hint={t.noResultsHint}
        actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />}
    {latest && <button id="artist-latest" className="artist-latest" onClick={() => latest.id && ctx.go({ name: 'album', id: latest.id })}>
      <Cover src={latest.cover} alt="" className="artist-latest-art" />
      <span className="artist-latest-meta">
        <span className="artist-latest-kicker">{t.latestRelease}{latest.year ? ` · ${latest.year}` : ''}</span>
        <span className="artist-latest-title">{latest.name}</span>
        <span className="artist-latest-sub">{latest.artist}</span>
      </span>
      <span className="artist-latest-plus" aria-hidden="true"><Icon name="plus" size={20} /></span>
    </button>}
    {topSongs.length > 0 && <Section title={t.topSongs} t={t}
      onSeeAll={topSongs.length > 10 && !showAllTop ? () => setShowAllTop(true) : undefined}>
      <Rows tracks={showAllTop ? topSongs : topSongs.slice(0, 10)} ctx={ctx} numbered /></Section>}
    {topAlbums.length > 0 && <Section title={t.discography} t={t}><DiscographyGrid albums={topAlbums} ctx={ctx} /></Section>}
    {singles.length > 0 && <Section title={t.singles} t={t}><DiscographyGrid albums={singles} ctx={ctx} /></Section>}
    {similar.length > 0 && <Section title={t.similar} t={t}><ArtistShelf artists={similar} ctx={ctx} /></Section>}
  </div>;
}
function AlbumView(ctx: Ctx & { id: string }) {
  const { t } = ctx;
  const [retryKey, setRetryKey] = useState(0);
  const data = useLive(() => getAlbum(ctx.id), [ctx.id, retryKey],
    { key: `album:v3:${ctx.id}`, freshMs: retryKey ? 0 : 600_000 });
  const play = usePlayer((s) => s.playTracks);
  const currentId = usePlayer((s) => s.queue[s.index]?.id);
  const playing = usePlayer((s) => s.playing);
  if (!data.data) return <div className="page">
    {data.err
      ? <StateView kind="error" title={t.genericError}
          actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />
      : <StateView kind="loading" title={t.loading} />}
  </div>;
  const { album, songs, tracklist } = data.data;
  const total = tracklist?.length || songs.length;
  const titleKey = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const playableByTitle = new Map(songs.map((tr) => [titleKey(tr.title), tr]));
  return <div className="page">
    <div className="detail-head">
      <Cover src={album.cover} alt={album.name} className="detail-art" />
      <div><h1 className="detail-title">{album.name}</h1>
        <p className="detail-sub accent">{album.artist}</p>
        <p className="detail-sub">{[album.year, `${total} ${t.tracks}`].filter(Boolean).join(' · ')}</p>
        <div className="play-row">
          <button className="btn btn-primary" disabled={!songs.length} onClick={() => play(songs)}><Icon name="play" size={16} />{t.play}</button>
          <button className="btn" disabled={!songs.length} onClick={() => play(songs, 0, true)}><Icon name="shuffle" size={16} />{t.shufflePlay}</button>
        </div></div>
    </div>
    {tracklist?.length
      ? <div className="rows">{tracklist.map((tr, i) => {
          const hit = playableByTitle.get(titleKey(tr.title));
          return hit
            ? <Row key={hit.id + i} tr={hit} i={i} tracks={songs} t={t}
                openMenu={ctx.openMenu} numbered isCurrent={currentId === hit.id} playing={currentId === hit.id && playing} />
            : <div key={tr.title + i} className="row row-unavailable">
                <span className="row-num">{i + 1}</span>
                <Cover src={album.cover} alt="" className="row-art" />
                <span className="row-main"><span className="row-title">{tr.title}</span>
                  <span className="row-sub">{album.artist} · {t.error}</span></span>
                <span className="row-end">{fmtTime(tr.duration)}</span>
              </div>;
        })}</div>
      : songs.length > 0
        ? <Rows tracks={songs} ctx={ctx} numbered />
        : <StateView kind="empty" compact title={t.noResults} hint={t.noResultsHint}
            actionLabel={t.retry} onAction={() => setRetryKey((k) => k + 1)} />}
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

/** Add-audio-files button: multi-select from the device, stored in
    IndexedDB, with progress + toast. Used in Local Files and Import. */
function AudioImportButton({ t, onDone, primary }: {
  t: Strings; onDone?: () => void; primary?: boolean;
}) {
  const [busy, setBusy] = useState('');
  return <label className={`btn file-btn ${primary ? 'btn-primary' : ''}`}>
    {busy ? <Spinner size={16} /> : <Icon name="folder" size={18} />}
    {busy || t.importAudio}
    <input type="file" accept={AUDIO_ACCEPT} multiple hidden disabled={!!busy}
      onChange={async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        setBusy(`${t.importing} 0/${files.length}`);
        const { added, failed } = await (await loadLocal()).importAudioFiles(files,
          (done, total) => setBusy(`${t.importing} ${done}/${total}`));
        setBusy('');
        if (added.length) showToast(`${t.localImported} · ${added.length}`, added[0].cover);
        if (failed.length) showToast(`${t.localFailed} · ${failed.length}`);
        onDone?.();
      }} /></label>;
}

/* ---------- Local Files (user's own audio, offline) ---------- */
function LocalView(ctx: Ctx) {
  const { t } = ctx;
  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const play = usePlayer((s) => s.playTracks);
  const setRepeat = usePlayer((s) => s.setRepeat);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const load = useCallback(async () => {
    try {
      const m = await loadLocal();
      setTracks(await m.listLocalTracks());
      setTotal(await m.localFilesSize().catch(() => 0));
      setLoadState('ready');
    } catch { setLoadState('error'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const on = () => void load();
    window.addEventListener('mj-local-changed', on);
    return () => window.removeEventListener('mj-local-changed', on);
  }, [load]);
  const toggleLoop = async (tr: Track) => {
    const next = { ...tr, loop: !tr.loop };
    await (await loadLocal()).updateLocalTrack(next);
    setTracks((list) => list.map((x) => (x.id === tr.id ? next : x)));
    if (next.loop) { play([next]); setRepeat('one'); }
    showToast(`${t.loopTrack} · ${next.title}`, next.cover);
  };
  return <div className="page">
    <h1 className="large-title">{t.localFiles}</h1>
    <p className="detail-sub">{tracks.length} {t.tracks} · {formatBytes(total)}</p>
    <p className="detail-sub">{t.localHint}</p>
    <div className="play-row">
      <AudioImportButton t={t} primary onDone={() => void load()} />
    </div>
    {tracks.length > 0 && <div className="play-row">
      <button className="btn btn-primary" onClick={() => play(tracks)}><Icon name="play" size={16} />{t.play}</button>
      <button className="btn" onClick={() => play(tracks, 0, true)}><Icon name="shuffle" size={16} />{t.shufflePlay}</button>
    </div>}
    <div className="rows">{tracks.map((tr, i) => (
      <div key={tr.id} className="row">
        <button type="button" className="row-hit" onClick={() => play(tracks, i)}
          aria-label={`${t.playSong}: ${tr.title} — ${tr.artist}`}>
          <Cover src={tr.cover} alt="" className="row-art" />
          <span className="row-main"><span className="row-title">{tr.title}</span>
            <span className="row-sub">{[tr.artist, fmtTime(tr.duration), tr.size ? formatBytes(tr.size) : '']
              .filter(Boolean).join(' · ')}</span></span>
        </button>
        <span className="row-end">
          <button className={`icon-btn small ${tr.loop ? 'accent' : ''}`} aria-label={t.loopTrack}
            aria-pressed={!!tr.loop} onClick={(e) => { e.stopPropagation(); void toggleLoop(tr); }}>
            <Icon name="repeat" size={16} /></button>
          <button className="icon-btn small" aria-label={t.more}
            onClick={(e) => { e.stopPropagation(); ctx.openMenu(tr); }}>
            <Icon name="dots" size={16} /></button>
        </span>
      </div>))}</div>
    {!tracks.length && (loadState === 'loading'
      ? <StateView kind="loading" title={t.loading} compact />
      : loadState === 'error'
        ? <StateView kind="error" title={t.genericError} compact
            actionLabel={t.retry} onAction={() => void load()} />
        : <StateView kind="empty" title={t.localFiles} hint={t.localEmpty} />)}
  </div>;
}

function DownloadsView(ctx: Ctx) {
  const { t } = ctx;
  const quality = usePlayer((s) => s.effectiveQuality); // 96kbps cap in low-data
  const [bulk, setBulk] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const downloadLibrary = async () => {
    if (bulkBusy) return;
    setBulkBusy(true);
    try { await downloadLibraryInner(); } finally { setBulkBusy(false); }
  };
  const downloadLibraryInner = async () => {
    const [pls, favs, done] = await Promise.all([db.playlists.toArray(), db.favorites.toArray(), listDownloads().catch(() => [])]);
    const have = new Set(done.map((d) => d.track.id));
    const all = new Map<string, Track>();
    for (const pl of pls) for (const tr of pl.tracks) if (!have.has(tr.id) && tr.source !== 'local') all.set(tr.id, tr);
    for (const f of favs as unknown as { track?: Track }[]) if (f.track && !have.has(f.track.id) && f.track.source !== 'local') all.set(f.track.id, f.track);
    const list = [...all.values()];
    let ok = 0;
    for (let i = 0; i < list.length; i++) {
      setBulk(`${t.downloadingLibrary} ${i + 1}/${list.length}`);
      try { await downloadTrack(list[i], quality); ok++; } catch { /* skip failed */ }
    }
    setBulk(`${t.downloaded} ${ok}/${list.length}`);
    void load();
  };
  const [rows, setRows] = useState<{ track: Track; size: number }[]>([]);
  const [total, setTotal] = useState(0);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const load = useCallback(async () => {
    try {
      const list = await listDownloads();
      const art = await enrichArtwork(list.map((d: { track: Track }) => d.track));
      setRows(list.map((d: { track: Track; size: number }, i: number) => ({ track: art[i] || d.track, size: d.size })));
      setTotal(await downloadsSize().catch(() => 0));
      setLoadState('ready');
    } catch { setLoadState('error'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const play = usePlayer((s) => s.playTracks);
  const tracks = rows.map((r) => r.track);
  return <div className="page">
    <h1 className="large-title">{t.downloads}</h1>
    <p className="detail-sub">{rows.length} {t.tracks} · {(total / 1048576).toFixed(1)} MB</p>
    <div className="play-row"><button type="button" className="btn" disabled={bulkBusy}
      aria-busy={bulkBusy}
      onClick={() => void downloadLibrary()}>
      {bulkBusy ? <Spinner size={16} /> : <Icon name="download" size={16} />}
      {t.downloadLibraryOffline}</button></div>
    {bulk && <p className="import-result" role="status">{bulk}</p>}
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
        <span className="row-end"><button type="button" className="icon-btn small"
          aria-label={`${t.delete}: ${tr.title}`} disabled={deletingId === tr.id}
          aria-busy={deletingId === tr.id}
          onClick={async (e) => {
            e.stopPropagation();
            setDeletingId(tr.id);
            try { await deleteDownload(tr.id); await load(); }
            catch { showToast(t.error); }
            finally { setDeletingId(null); }
          }}>
          {deletingId === tr.id ? <Spinner size={16} /> : <Icon name="trash" size={16} />}</button></span>
      </div>))}</div>
    {!rows.length && (loadState === 'loading'
      ? <StateView kind="loading" title={t.loading} compact />
      : loadState === 'error'
        ? <StateView kind="error" title={t.genericError} compact
            actionLabel={t.retry} onAction={() => void load()} />
        : <StateView kind="empty" title={t.downloads} hint={t.emptyPl} />)}
  </div>;
}

/** Manual "Upload to Account" with live status (auto-upload also runs
 *  on import/sign-in/reconnect; this is the visible retry). */
function UploadLibraryButton({ t }: { t: Strings }) {
  const [sync, setSync] = useState(syncStatus());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setSync((e as CustomEvent).detail);
    window.addEventListener('mj-sync', on);
    return () => window.removeEventListener('mj-sync', on);
  }, []);
  if (!currentSession()) return null;
  return <div className="play-row upload-library-row">
    <button type="button" className="btn" disabled={busy || sync.state === 'syncing'}
      onClick={() => { setBusy(true); void runLibrarySync().finally(() => setBusy(false)); }}>
      <Icon name="backup" size={16} />{sync.state === 'syncing' || busy ? t.libraryUploading : t.uploadToAccount}
    </button>
    {sync.state === 'ok' && <span className="dim" role="status">{t.librarySaved} ✓</span>}
    {sync.state === 'error' && <span className="dim" role="status">{t.libraryUploadFailed}</span>}
  </div>;
}
function ImportView(ctx: Ctx) {
  const { t } = ctx;
  const [url, setUrl] = useState(() => sessionStorage.getItem('mj-shared-url') || '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  useEffect(() => { sessionStorage.removeItem('mj-shared-url'); }, []);
  const runImport = async (list: ImportedList) => {
    setBusy(true); setResult(null); setSuccess(false);
    const { tracks, missed } = await (await import('./engine/match')).matchItems(list.items,
      (done, total) => setResult(`${t.importing} ${done}/${total}`));
    // Re-importing the same Spotify/Apple/... playlist updates it in
    // place (union by track id) instead of piling up duplicates.
    const name = list.name || t.importLib;
    await upsertImportedPlaylist(name, tracks);
    scheduleLibrarySync();
    // Upload the transferred library to the account right now and say
    // so; if the upload fails it stays pending and retries on sync.
    const uploaded = currentSession() ? await runLibrarySync() : false;
    setBusy(false); setSuccess(true);
    setResult(`${t.importDone} · ${tracks.length} ${t.matched} · ${missed} ${t.unmatched} · ${uploaded ? t.importSavedToAccount : t.libraryUploadFailed}`);
  };
  const fromUrl = async () => {
    setBusy(true); setResult(null);
    setSuccess(false);
    try {
      const list = await (await import('./engine/importer')).fetchPlaylistFromUrl(url);
      await runImport(list);
    } catch (e) { setBusy(false); setResult(localizeError(e, t)); }
  };
  const fromFile = async (f: File) => {
    try { await runImport((await import('./engine/importer')).detectAndParse(f.name, await f.text())); }
    catch (e) { setBusy(false); setResult(localizeError(e, t)); }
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
    <section className="local-import-box">
      <h2 className="settings-heading">{t.localFiles}</h2>
      <p className="detail-sub">{t.localHint}</p>
      <div className="play-row">
        <AudioImportButton t={t} primary onDone={() => ctx.go({ name: 'local' })} />
        <button type="button" className="btn" onClick={() => ctx.go({ name: 'local' })}>
          <Icon name="folder" size={16} />{t.localFiles}</button>
      </div>
    </section>
    <UploadLibraryButton t={t} />
    <Suspense fallback={null}><TuneMyMusicWizard t={t} lang={ctx.lang} url={url} setUrl={setUrl} busy={busy}
      result={result} success={success}
      onImportUrl={() => void fromUrl()} onImportFile={(f) => void fromFile(f)}
      onViewLibrary={() => ctx.go({ name: 'library' })} /></Suspense>
    <p className="detail-sub tmm-hint">{t.tmmHint}</p>
    <p className="credits-note">{t.creditsNote}</p>
  </div>;
}

function SettingsNavRow({ to, icon, tone, label, value, onOpen }: {
  to: SettingsScreen; icon: string; tone: 'red' | 'black' | 'gray';
  label: string; value?: React.ReactNode; onOpen: (s: SettingsScreen) => void;
}) {
  return <button type="button" className="settings-nav-row" onClick={() => onOpen(to)}>
    <span className={`settings-nav-icon tone-${tone}`} aria-hidden="true"><Icon name={icon} size={18} /></span>
    <span className="settings-nav-label">{label}</span>
    {value !== undefined && <span className="settings-nav-value">{value}</span>}
    <Icon name="chevR" size={16} className="rtl-flip settings-nav-chev" />
  </button>;
}
function SettingsView(ctx: Ctx & {
  theme: string; setTheme: (v: string) => void; lang: Lang; setLang: (v: Lang) => void;
  screen: SettingsScreen; onOpenScreen: (s: SettingsScreen) => void; onExit: () => void;
}) {
  const { t } = ctx;
  const screen = ctx.screen;
  const open = ctx.onOpenScreen;
  const [settingsQ, setSettingsQ] = useState('');
  const settingsInput = useRef<HTMLInputElement>(null);
  const quality = usePlayer((s) => s.quality); const setQuality = usePlayer((s) => s.setQuality);
  const lowDataMode = usePlayer((s) => s.lowDataMode);
  const lowDataOn = usePlayer((s) => s.lowDataActive);
  const setLowDataMode = usePlayer((s) => s.setLowDataMode);
  const effectiveQuality = usePlayer((s) => s.effectiveQuality);
  const eq = usePlayer((s) => s.eq); const setEq = usePlayer((s) => s.setEq);
  const eqCustom = usePlayer((s) => s.eqCustom); const setEqBand = usePlayer((s) => s.setEqBand);
  const [lyricScale, setLyricScale] = useState(() => {
    const v = Number(localStorage.getItem('mj-lyrics-size')); return v >= 0.8 && v <= 1.35 ? v : 1;
  });
  const [syncOffset, setSyncOffset] = useState(() => {
    const v = Number(localStorage.getItem('mj-lyrics-offset')); return v >= -2 && v <= 2 ? v : 0;
  });
  const [backupMsg, setBackupMsg] = useState('');
  const [autoUpdate, setAutoUpdate] = useState(() => getOtaAutoDownload());
  const [backupBusy, setBackupBusy] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      for (let i = 0; i < 3 && alive; i++) {
        try { const p = await fetchMyProfile(); if (alive) setIsAdmin(p?.role === 'admin'); return; }
        catch { await new Promise((r) => setTimeout(r, 800 * (i + 1))); }
      }
    };
    void check();
    const on = () => void check();
    window.addEventListener('mj-account', on);
    window.addEventListener('focus', on);
    return () => { alive = false; window.removeEventListener('mj-account', on); window.removeEventListener('focus', on); };
  }, []);
  const exportBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true); setBackupMsg('');
    try {
      const data = { app: 'mj-music', kind: 'backup', version: 1, at: Date.now(),
        playlists: await db.playlists.toArray(), favorites: await db.favorites.toArray(),
        history: await db.history.toArray() };
      downloadTextLazy('mj-music-backup.json', JSON.stringify(data));
    } catch { setBackupMsg(t.genericError); }
    setBackupBusy(false);
  };
  const importBackup = async (f: File) => {
    if (backupBusy) return;
    setBackupBusy(true); setBackupMsg('');
    try {
      const data = JSON.parse(await f.text());
      if (data?.app !== 'mj-music' || data?.kind !== 'backup') throw new Error('bad');
      await mergeRemotePlaylists(data.playlists || []);
      await db.transaction('rw', db.favorites, db.history, async () => {
        for (const x of data.favorites || []) await db.favorites.put(x);
        for (const x of data.history || []) await db.history.put(x);
      });
      scheduleLibrarySync();
      setBackupMsg(t.backupDone);
    } catch { setBackupMsg(t.backupBad); }
    setBackupBusy(false);
  };
  const [size, setSize] = useState(0);
  useEffect(() => { void Promise.all([downloadsSize().catch(() => 0), loadLocal().then((m) => m.localFilesSize()).catch(() => 0)])
    .then(([a, b]) => setSize(a + b)); }, []);
  const name = ctx.profile?.name || '';
  const country = ctx.profile?.country || guessCountry();
  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="settings-row"><span>{label}</span><span className="settings-control">{children}</span></div>);
  const Seg = ({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }) => (
    <span className="segmented">{options.map(([v, l]) => (
      <button key={v} aria-pressed={value === v} className={value === v ? 'active' : ''} onClick={() => onChange(v)}>{l}</button>))}</span>);
  const titles: Record<Exclude<SettingsScreen, 'main'>, string> = {
    account: t.account, profile: t.profileSection, appearance: t.appearanceSection,
    playback: t.playbackSection, lyrics: t.lyrics, downloads: t.downloads,
    library: t.librarySection, about: t.aboutSection, admin: t.adminLabel,
  };
  /* Discoverability: every setting is findable by its localized label
     (plus a few English synonyms) without opening each sub-screen. */
  const searchIndex: { screen: Exclude<SettingsScreen, 'main'>; label: string; icon: string;
    tone: 'red' | 'black' | 'gray'; keywords: string[] }[] = [
    { screen: 'account', label: t.account, icon: 'user', tone: 'red',
      keywords: [t.signIn, t.signOut, t.deleteAccount, t.changePhoto, t.uploadToAccount, t.pullLibraryLabel, 'account sync'] },
    ...(isAdmin ? [{ screen: 'admin' as const, label: t.adminLabel, icon: 'gear',
      tone: 'red' as const, keywords: [t.users, t.announcement, 'admin'] }] : []),
    { screen: 'profile', label: t.profileSection, icon: 'flag', tone: 'black',
      keywords: [t.yourName, t.country, 'profile name country'] },
    { screen: 'appearance', label: t.theme, icon: 'sun', tone: 'gray',
      keywords: [t.appearanceSection, t.light, t.dark, 'dark mode theme appearance'] },
    { screen: 'appearance', label: t.language, icon: 'globe', tone: 'gray',
      keywords: [t.appearanceSection, ...LANGUAGES.map((l) => l.native), 'language'] },
    { screen: 'playback', label: t.quality, icon: 'sliders', tone: 'red',
      keywords: [t.playbackSection, '320kbps audio quality'] },
    { screen: 'playback', label: t.lowData, icon: 'sliders', tone: 'red',
      keywords: [t.playbackSection, t.lowDataAuto, 'low data saver slow connection 96kbps'] },
    { screen: 'playback', label: t.equalizer, icon: 'sliders', tone: 'red',
      keywords: [t.playbackSection, t.eqBands, 'equalizer eq bass'] },
    { screen: 'lyrics', label: t.lyricsSize, icon: 'lyrics', tone: 'black',
      keywords: [t.lyrics, 'lyrics size'] },
    { screen: 'lyrics', label: t.lyricsSync, icon: 'lyrics', tone: 'black',
      keywords: [t.lyrics, 'lyrics sync offset timing'] },
    { screen: 'downloads', label: t.downloads, icon: 'download', tone: 'gray',
      keywords: [t.storage, t.clear, 'offline storage'] },
    { screen: 'library', label: t.backup, icon: 'backup', tone: 'black',
      keywords: [t.librarySection, t.backupExport, t.backupImport, 'backup restore export'] },
    { screen: 'library', label: t.importLib, icon: 'import', tone: 'red',
      keywords: [t.librarySection, 'import transfer'] },
    { screen: 'about', label: t.notifications, icon: 'bell', tone: 'gray',
      keywords: [t.aboutSection, t.enableNotifications, 'notifications'] },
    { screen: 'about', label: t.installApp, icon: 'download', tone: 'gray',
      keywords: [t.aboutSection, 'install app'] },
    ...(otaAvailable() ? [{ screen: 'about' as const, label: t.autoUpdate, icon: 'download',
      tone: 'gray' as const, keywords: [t.aboutSection, t.updateAvailable, 'ota auto update'] }] : []),
    { screen: 'about', label: t.terms, icon: 'info', tone: 'gray', keywords: [t.aboutSection, t.legal] },
    { screen: 'about', label: t.privacy, icon: 'info', tone: 'gray', keywords: [t.aboutSection, t.legal] },
  ];
  const settingsResults = settingsQ.trim()
    ? searchIndex.filter((x) => matchesQuery(settingsQ, [x.label, titles[x.screen], ...x.keywords]))
    : [];
  const identity = (
    <button type="button" className="settings-identity" onClick={() => open('profile')}>
      <span className="settings-avatar" aria-hidden="true">
        <Avatar profile={ctx.profile} />
        <span className="profile-flag"><CountryFlag code={country} className="flag-img flag-badge" /></span>
      </span>
      <span className="settings-identity-main">
        <strong>{name || (currentSession()?.email || '').split('@')[0]}</strong>
        <span className="country-chip"><CountryFlag code={country} className="flag-img flag-chip" />{countryName(country, ctx.lang)}</span>
      </span>
      <Icon name="chevR" size={16} className="rtl-flip settings-nav-chev" />
    </button>);

  if (screen === 'main') return <div className="page settings-page">
    <button type="button" className="settings-back" onClick={ctx.onExit}>
      <Icon name="back" size={18} className="rtl-flip" />{t.back}
    </button>
    <h1 className="large-title settings-main-title">{t.settings}</h1>
    <div className="searchbox settings-searchbox">
      <Icon name="search" size={18} />
      <input id="settings-search" ref={settingsInput} value={settingsQ} type="search"
        enterKeyHint="search" placeholder={`${t.search} ${t.settings}`}
        aria-label={`${t.search} ${t.settings}`}
        onChange={(e) => setSettingsQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && settingsResults[0]) open(settingsResults[0].screen);
          if (e.key === 'Escape') setSettingsQ('');
        }} />
      {settingsQ
        ? <button type="button" className="icon-btn small" aria-label={t.clearSearch}
            onClick={() => { setSettingsQ(''); settingsInput.current?.focus(); }}>
            <Icon name="x" size={16} /></button>
        : <kbd className="settings-kbd" aria-hidden="true">/</kbd>}
    </div>
    {settingsQ.trim() ? (
      settingsResults.length ? (
        <div className="settings-group settings-nav-group"
          aria-label={`${t.search} ${t.settings}`}>
          {settingsResults.map((x, i) => (
            <SettingsNavRow key={`${x.screen}-${x.label}-${i}`} onOpen={open} to={x.screen}
              icon={x.icon} tone={x.tone} label={x.label} value={titles[x.screen]} />
          ))}
        </div>
      ) : (
        <StateView kind="empty" compact title={t.noResults} hint={t.noResultsHint}
          actionLabel={t.clearAll} onAction={() => setSettingsQ('')} />
      )
    ) : <>
    {identity}
    <div className="settings-group settings-nav-group">
      <SettingsNavRow onOpen={open} to="account" icon="user" tone="red" label={t.account} value={name || (currentSession()?.email || '').split('@')[0]} />
      {isAdmin && <SettingsNavRow onOpen={open} to="admin" icon="gear" tone="red" label={t.adminLabel} value={t.users} />}
      <SettingsNavRow onOpen={open} to="profile" icon="flag" tone="black" label={t.profileSection}
        value={<><CountryFlag code={country} className="flag-img flag-chip" />{countryName(country, ctx.lang)}</>} />
    </div>
    <div className="settings-group settings-nav-group">
      <SettingsNavRow onOpen={open} to="appearance" icon="sun" tone="gray" label={t.appearanceSection}
        value={`${ctx.theme === 'dark' ? t.dark : t.light} · ${LANGUAGES.find((l) => l.code === ctx.lang)?.native || ctx.lang}`} />
      <SettingsNavRow onOpen={open} to="playback" icon="sliders" tone="red" label={t.playbackSection}
        value={lowDataOn ? `${effectiveQuality} · ${t.lowData}` : quality} />
      <SettingsNavRow onOpen={open} to="lyrics" icon="lyrics" tone="black" label={t.lyrics} value={`${Math.round(lyricScale * 100)}%`} />
    </div>
    <div className="settings-group settings-nav-group">
      <SettingsNavRow onOpen={open} to="downloads" icon="download" tone="gray" label={t.downloads}
        value={`${(size / 1048576).toFixed(1)} MB`} />
      <SettingsNavRow onOpen={open} to="library" icon="backup" tone="black" label={t.librarySection} value={t.backup} />
    </div>
    <div className="settings-group settings-nav-group">
      <SettingsNavRow onOpen={open} to="about" icon="info" tone="gray" label={t.aboutSection} value="4.5.0" />
    </div>
    <div className="settings-group settings-shortcuts" aria-label={t.settings}>
      {([
        [t.search, 'Ctrl K'], [t.search, '/'], [t.settings, 'Ctrl ,'],
        [t.mainNavigation, 'Alt 1–4'], [t.close, 'Esc'],
      ] as const).map(([label, keys], i) => (
        <div key={i} className="settings-row shortcut-row">
          <span>{label}</span>
          <kbd className="settings-kbd" dir="ltr">{keys}</kbd>
        </div>
      ))}
    </div>
    </>}
  </div>;

  return <div className="page settings-page settings-sub" key={screen}>
    <button type="button" className="settings-back" onClick={() => open('main')}>
      <Icon name="back" size={18} className="rtl-flip" />{t.settings}
    </button>
    <h1 className="large-title">{titles[screen]}</h1>

    {screen === 'admin' && <>
      <Suspense fallback={<StateView kind="loading" title={t.loading} compact />}><AccountPanel adminOnly lang={ctx.lang} name={name} country={country}
        onProfile={(n, c, avatarUrl) => ctx.setProfile({ name: n, country: c, countrySet: ctx.profile?.countrySet, avatarUrl: avatarUrl || ctx.profile?.avatarUrl })} /></Suspense>
    </>}
    {screen === 'account' && <>
      <Suspense fallback={<StateView kind="loading" title={t.loading} compact />}><AccountPanel lang={ctx.lang} name={name} country={country}
        onProfile={(n, c, avatarUrl) => ctx.setProfile({ name: n, country: c, countrySet: ctx.profile?.countrySet, avatarUrl: avatarUrl || ctx.profile?.avatarUrl })} /></Suspense>
    </>}

    {screen === 'profile' && <>
      <div className="settings-group settings-profile-head">
        <span className="settings-avatar large" aria-hidden="true">
          <Avatar profile={ctx.profile} />
          <span className="profile-flag"><CountryFlag code={country} className="flag-img flag-badge" /></span>
        </span>
        <strong>{name || (currentSession()?.email || '').split('@')[0]}</strong>
        <span className="country-chip"><CountryFlag code={country} className="flag-img flag-chip" />{countryName(country, ctx.lang)}</span>
      </div>
      <div className="settings-group">
        <Row label={t.yourName}><input className="settings-input" value={name}
          maxLength={40} aria-label={t.yourName}
          onChange={(e) => ctx.setProfile({ name: e.target.value, country, countrySet: ctx.profile?.countrySet, avatarUrl: ctx.profile?.avatarUrl })} /></Row>
      </div>
      <h2 className="settings-heading">{t.country}</h2>
      <div className="settings-group settings-nav-group" role="radiogroup" aria-label={t.country}>
        {COUNTRIES.map((c) => (
          <button key={c.code} type="button" role="radio" aria-checked={country === c.code}
            className={`country-row ${country === c.code ? 'active' : ''}`}
            onClick={() => ctx.setProfile({ name, country: c.code, countrySet: true, avatarUrl: ctx.profile?.avatarUrl })}>
            <CountryFlag code={c.code} className="flag-img flag-row" />
            <span className="settings-nav-label">{countryName(c.code, ctx.lang)}</span>
            {country === c.code && <Icon name="check" size={18} className="country-check" />}
          </button>))}
      </div>
    </>}

    {screen === 'appearance' && <div className="settings-group">
      <Row label={t.theme}><Seg value={ctx.theme} options={[['light', t.light], ['dark', t.dark]]} onChange={ctx.setTheme} /></Row>
      <Row label={t.language}><select className="settings-select" value={ctx.lang} aria-label={t.language}
        onChange={(e) => ctx.setLang(e.target.value as Lang)}>
        {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
      </select></Row>
    </div>}

    {screen === 'playback' && <div className="settings-group">
      <Row label={t.quality}><Seg value={quality} options={[['96kbps', '96'], ['160kbps', '160'], ['320kbps', '320']]} onChange={(v) => setQuality(v as Quality)} /></Row>
      <Row label={t.lowData}><Seg value={lowDataMode}
        options={[['auto', t.lowDataAuto], ['on', t.lowDataOn], ['off', t.off]]}
        onChange={(v) => setLowDataMode(v as LowDataMode)} /></Row>
      <p className="settings-note" role="status">
        {lowDataOn && <span className="low-data-dot" aria-hidden="true" />}
        {lowDataOn ? t.lowDataStatusOn : t.lowDataStatusOff}
      </p>
      <Row label={t.equalizer}><Seg value={eq} options={[['flat', t.eqFlat], ['bass', t.eqBass], ['vocal', t.eqVocal], ['treble', t.eqTreble], ['night', t.eqNight], ['custom', t.eqCustom]]} onChange={setEq} /></Row>
      {eq === 'custom' && <div className="eq-bands" role="group" aria-label={`${t.equalizer} · ${t.eqBands}`}>
        {[60, 230, 910, 3600, 14000].map((f, i) => (
          <label key={f} className="eq-band">
            <span>{eqCustom[i] > 0 ? '+' : ''}{eqCustom[i]}</span>
            <input type="range" min={-12} max={12} step={1} value={eqCustom[i]}
              aria-label={`${f} Hz`} onChange={(e) => setEqBand(i, Number(e.target.value))} />
            <span>{f >= 1000 ? `${f / 1000}k` : f}</span>
          </label>))}
      </div>}
    </div>}

    {screen === 'lyrics' && <div className="settings-group">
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
    </div>}

    {screen === 'downloads' && <div className="settings-group">
      <Row label={t.storage}><span className="dim">{(size / 1048576).toFixed(1)} MB</span></Row>
      <button type="button" className="settings-row settings-link"
        onClick={() => ctx.go({ name: 'downloads' })}>
        <span>{t.downloads}</span><Icon name="chevR" size={16} className="rtl-flip dim" /></button>
      {size > 0 && <button type="button" className="settings-row settings-link account-signout"
        disabled={clearBusy} aria-busy={clearBusy}
        onClick={() => void (async () => {
          setClearBusy(true);
          try {
            for (const d of await listDownloads()) await deleteDownload(d.track.id);
            setSize(0);
          } catch { setBackupMsg(t.genericError); }
          setClearBusy(false);
        })()}><span>{clearBusy ? t.loading : `${t.clear} ${t.downloads}`}</span></button>}
    </div>}

    {screen === 'library' && <>
      <div className="settings-group"><div className="backup-row">
        <button type="button" className="btn" disabled={backupBusy} aria-busy={backupBusy}
          onClick={() => void exportBackup()}>
          {backupBusy ? <Spinner size={18} /> : <Icon name="backup" size={18} />}{t.backupExport}</button>
        <label className="btn file-btn" aria-disabled={backupBusy}>{t.backupImport}
          <input type="file" accept=".json" hidden disabled={backupBusy}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importBackup(f); }} /></label>
      </div>{backupMsg && <p className="import-result" role="status">{backupMsg}</p>}</div>
      <div className="settings-group settings-nav-group">
        <button type="button" className="settings-nav-row" onClick={() => ctx.go({ name: 'import' })}>
          <span className="settings-nav-icon tone-red" aria-hidden="true"><Icon name="import" size={18} /></span>
          <span className="settings-nav-label">{t.importLib}</span>
          <Icon name="chevR" size={16} className="rtl-flip settings-nav-chev" />
        </button>
      </div>
    </>}

    {screen === 'about' && <>
      <div className="settings-group">
        <div className="about-logo"><Logo size={56} /></div>
        <Row label="MJ Music"><span className="dim">4.5.0</span></Row>
        {otaAvailable() && <Row label={t.autoUpdate}>
          <input type="checkbox" className="switch" checked={autoUpdate} aria-label={t.autoUpdate}
            onChange={(e) => { setAutoUpdate(e.target.checked); setOtaAutoDownload(e.target.checked); }} />
        </Row>}
        {canInstall()
          ? <button type="button" className="settings-row settings-link" onClick={() => void promptInstall()}>
              <span>{t.installApp}</span><span className="dim">{t.install}</span></button>
          : wasInstalled() && <Row label={t.installApp}><span className="dim">{t.installedApp}</span></Row>}
        {notificationPermission() === 'default' &&
          <button type="button" className="settings-row settings-link"
            onClick={() => void requestNotifications()}>
            <span>{t.enableNotifications}</span></button>}
        {notificationPermission() === 'granted' &&
          <Row label={t.notifications}><span className="dim">{t.notificationsOn}</span></Row>}
        <button type="button" className="settings-row settings-link"
          onClick={() => ctx.go({ name: 'legal', doc: 'terms' })}>
          <span>{t.terms}</span><Icon name="chevR" size={16} className="rtl-flip dim" /></button>
        <button type="button" className="settings-row settings-link"
          onClick={() => ctx.go({ name: 'legal', doc: 'privacy' })}>
          <span>{t.privacy}</span><Icon name="chevR" size={16} className="rtl-flip dim" /></button>
      </div>
      <p className="credits-note">{t.creditsNote}</p>
    </>}
  </div>;
}

/* ---------- Player ---------- */
function MiniPlayer({ t, onOpen }: { t: Strings; onOpen: () => void }) {
  const current = useCurrent();
  const lowDataOn = usePlayer((s) => s.lowDataActive);
  const playing = usePlayer((s) => s.playing); const toggle = usePlayer((s) => s.toggle);
  const next = usePlayer((s) => s.next); const prev = usePlayer((s) => s.prev);
  const position = usePlayer((s) => s.position);
  const touchX = useRef<number | null>(null);
  const duration = usePlayer((s) => s.duration);
  if (!current) return null;
  /* The transport buttons must never trigger the container's open or
     swipe handlers: stop click AND touch propagation (a swipe starting
     on Play used to skip tracks and toggle playback), and keep
     keyboard activation (Enter/Space) from bubbling as a click on the
     open button. The title/art area is a real button so the mini
     player is keyboard reachable and focus can return to it. */
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return <GlassSurface className="mini" contentClassName="mini-content"
    onTouchStart={(e: React.TouchEvent) => { touchX.current = e.touches[0].clientX; }}
    onTouchEnd={(e: React.TouchEvent) => {
      if (touchX.current === null) return;
      const d = e.changedTouches[0].clientX - touchX.current; touchX.current = null;
      if (d < -48) next(); else if (d > 48) prev();
    }}>
    <button type="button" className="mini-open" onClick={onOpen}
      aria-label={`${current.title} — ${current.artist}`}>
      <Cover src={current.cover} alt="" className="mini-art" />
      <span className="mini-main"><span className="mini-title">{current.title}</span>
        <span className="mini-sub">{current.artist}
          {lowDataOn && <span className="low-data-chip">{t.lowData}</span>}</span></span>
    </button>
    <button type="button" className="icon-btn" aria-label={playing ? t.pause : t.play} aria-pressed={playing}
      onClick={(e) => { e.stopPropagation(); toggle(); }}
      onTouchStart={stop} onTouchEnd={stop} onKeyDown={stop}>
      <Icon name={playing ? 'pause' : 'play'} size={26} /></button>
    <button type="button" className="icon-btn" aria-label={t.nextTrack}
      onClick={(e) => { e.stopPropagation(); next(); }}
      onTouchStart={stop} onTouchEnd={stop} onKeyDown={stop}>
      <Icon name="next" size={24} /></button>
    <span className="mini-progress" aria-hidden="true"
      style={{ width: `${duration ? (position / duration) * 100 : 0}%` }} />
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
  const [held, setHeld] = useState(false);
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
  const holdUntil = useRef(0);
  const scrollAnim = useRef(0);
  useEffect(() => { activeRef.current = -1; setActive(-1); wordRefs.current = []; }, [lines]);
  useEffect(() => {
    if (!lines?.length) return;
    let raf = 0;
    /* One clock for every playback rung. The old view read
       audio.currentTime directly, so embed playback (audio element
       paused at 0) froze/mis-synced the words. Embed position only
       lands in the store every 500ms, so interpolate between polls
       and re-anchor on jumps (seek/track change). */
    const clock = newEmbedClock(usePlayer.getState().position, performance.now());
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (document.hidden) return;
      const st = usePlayer.getState();
      const pos = st.embedVideoId
        ? tickEmbedClock(clock, st.position, st.playing, st.loading, performance.now())
        : audio.currentTime;
      const shifted = pos + leadFor(lines) + syncOffset;
      const idx = lyricIndexAt(lines, pos, syncOffset);
      if (idx !== activeRef.current) { activeRef.current = idx; setActive(idx); }
      const words = idx >= 0 ? lines[idx].words : undefined;
      if (words?.length) words.forEach((w, j) => {
        const el = wordRefs.current[j]; if (!el) return;
        const wp = Math.min(1, Math.max(0, (shifted - w.start) / Math.max(0.12, w.end - w.start)));
        el.style.setProperty('--wp', `${wp * 100}%`);
        el.classList.toggle('sung', shifted >= w.end);
        el.classList.toggle('singing', shifted >= w.start && shifted < w.end);
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [lines, syncOffset]);
  /* Apple-style centring with our own eased scroll: native
     scrollIntoView({behavior:'smooth'}) restarted on every line
     and fought the user's finger. A user scroll holds auto-scroll
     for a few seconds; the sync pill (or tapping a line) resumes. */
  const centreActive = useCallback((instant = false) => {
    const box = boxRef.current;
    const el = box?.querySelector<HTMLElement>('.lyric-line.active');
    if (!box || !el) return;
    const boxRect = box.getBoundingClientRect(); const elRect = el.getBoundingClientRect();
    const target = box.scrollTop + (elRect.top - boxRect.top) - box.clientHeight / 2 + elRect.height / 2;
    cancelAnimationFrame(scrollAnim.current);
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      box.scrollTop = target; return;
    }
    const from = box.scrollTop; const start = performance.now(); const dur = 620;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / dur);
      box.scrollTop = from + (target - from) * (1 - Math.pow(1 - k, 3));
      if (k < 1) scrollAnim.current = requestAnimationFrame(step);
    };
    scrollAnim.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => {
    if (active < 0 || Date.now() < holdUntil.current) return;
    centreActive();
  }, [active, centreActive]);
  useEffect(() => () => cancelAnimationFrame(scrollAnim.current), []);
  const userHold = () => {
    cancelAnimationFrame(scrollAnim.current);
    holdUntil.current = Date.now() + 4000;
    setHeld(true);
    window.setTimeout(() => {
      if (Date.now() >= holdUntil.current) { setHeld(false); centreActive(); }
    }, 4100);
  };
  if (lines === undefined) return <div className="lyrics" role="status">
    <p className="lyrics-loading"><Spinner bars size={34} label={t.loadingLyrics} />{t.loadingLyrics}</p></div>;
  if (!lines?.length) return <div className="lyrics"><p className="lyric-line active">{t.noLyrics}</p></div>;
  return <>
    <div className="lyrics" ref={boxRef} style={{ '--lyric-scale': scale } as React.CSSProperties}
      onWheel={userHold} onTouchMove={userHold}>
      {lines.map((l, i) => {
        const focus = active >= 0 ? active : 0;
        const prevTime = i === 0 ? 0 : (lines[i - 1].end ?? lines[i - 1].time);
        const gap = l.time >= 0 ? l.time - prevTime : 0;
        return <div key={i} className="lyric-row">
          {gap > 5 && <div className={`lyrics-dots${i === focus ? ' show' : ''}`} aria-hidden="true"><i /><i /><i /></div>}
          <button type="button" dir="auto"
          className={`lyric-line ${l.time < 0 ? 'plain' : ''} ${l.vocal === 'background' ? 'bg-vocal' : ''} ${i === active ? 'active' : ''} ${active >= 0 && i < active ? 'past' : ''} dist-${Math.min(3, Math.abs(i - focus))}`}
          aria-current={i === active ? 'true' : undefined}
          onClick={() => { if (l.time >= 0) { holdUntil.current = 0; setHeld(false); seek(l.time); } }}>
          {i === active && l.words?.length
            ? l.words.map((w, j) => (
                <span key={j} ref={(el) => { wordRefs.current[j] = el; }}
                  className={`lyric-word ${w.background ? 'bg' : ''}`}>
                  {w.text}{j < l.words!.length - 1 ? ' ' : ''}</span>))
            : (l.text || '♪')}
          </button>
        </div>;
      })}
    </div>
    {held && <button type="button" className="lyrics-sync-pill"
      onClick={() => { holdUntil.current = 0; setHeld(false); centreActive(); }}>
      <Icon name="lyrics" size={16} />{t.lyrics}
    </button>}
  </>;
});
// Isolated: only this subscribes to position (ticks ~4x/s), so the
// rest of Now Playing no longer re-renders with every tick.
const Scrubber = memo(function Scrubber({ t }: { t: Strings }) {
  const current = useCurrent();
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const quality = usePlayer((s) => s.effectiveQuality);
  const lowDataOn = usePlayer((s) => s.lowDataActive);
  const seek = usePlayer((s) => s.seek);
  const [scrubbing, setScrubbing] = useState(false);
  return <div className={`scrub ${scrubbing ? 'scrubbing' : ''}`} dir="ltr">
    <input type="range" min={0} max={duration || 0} step={0.1} value={Math.min(position, duration || 0)}
      style={{ '--pct': `${duration ? Math.min(100, (position / duration) * 100) : 0}%` } as React.CSSProperties}
      onChange={(e) => seek(Number(e.target.value))} aria-label={t.seek}
      onPointerDown={() => setScrubbing(true)} onPointerUp={() => setScrubbing(false)}
      onPointerCancel={() => setScrubbing(false)} onBlur={() => setScrubbing(false)} />
    <div className="scrub-times" dir="ltr">
      <span className="scrub-elapsed">{fmtTime(position)}</span>
      <span className="np-badge">{current?.source === 'local' ? t.localFiles
        : `MJ · ${quality}${lowDataOn ? ` · ${t.lowData}` : ''}`}</span>
      <span className="scrub-remaining">-{fmtTime(Math.max(0, duration - position))}</span>
    </div>
  </div>;
});
function NowPlaying({ t, go, close, openMenu }: { t: Strings; go: (r: Route) => void; close: () => void; openMenu: (t: Track) => void }) {
  const current = useCurrent();
  const playing = usePlayer((s) => s.playing);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const toggle = usePlayer((s) => s.toggle);
  const next = usePlayer((s) => s.next);
  const prev = usePlayer((s) => s.prev);
  const setShuffle = usePlayer((s) => s.setShuffle);
  const cycleRepeat = usePlayer((s) => s.cycleRepeat);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const jumpTo = usePlayer((s) => s.jumpTo);
  const seek = usePlayer((s) => s.seek);
  const [view, setView] = useState<'art' | 'lyrics' | 'queue'>('art');
  useEffect(() => {
    const on = () => setView('lyrics');
    window.addEventListener('mj-open-lyrics', on);
    return () => window.removeEventListener('mj-open-lyrics', on);
  }, []);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('mj-np-view', { detail: view }));
    return () => { window.dispatchEvent(new CustomEvent('mj-np-view', { detail: 'art' })); };
  }, [view]);
  // undefined = loading, null = no lyrics found (distinct states, MM008)
  const [lines, setLines] = useState<LyricLine[] | null | undefined>(undefined);
  const [fav, setFav] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const trapRef = useFocusTrap<HTMLDivElement>(close);
  useEffect(() => { audio.volume = 1; }, []);
  // Now Playing is a black surface in both themes: pin the browser/
  // PWA chrome (theme-color) to black while it is open, so light
  // theme does not paint a white/red bar under the player, and
  // restore the app theme's chrome colour on close.
  useEffect(() => {
    const metas = document.querySelectorAll('meta[name=theme-color]');
    metas.forEach((m) => m.setAttribute('content', '#000000'));
    return () => {
      const dark = document.documentElement.dataset.theme === 'dark';
      metas.forEach((m) => m.setAttribute('content', dark ? '#000000' : '#ffffff'));
    };
  }, []);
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
    if (current.source === 'local') { setLines(null); }
    else void fetchLyrics(current.title, current.artist, current.duration)
      .then((l) => {
        if (!alive || usePlayer.getState().queue[usePlayer.getState().index]?.id !== id) return;
        setLines(l);
        // Real alignment: snap LRCLIB timings to this stream's vocal
        // onsets (worker, cached per track). Low confidence = keep l.
        // Low-data: alignment downloads + decodes the whole stream
        // (~3MB) — keep the LRCLIB timings instead.
        if (!isLowDataActive() && l?.some((x) => x.time >= 0 && x.text)) {
          const tryAlign = async (attempt: number): Promise<void> => {
            if (!alive) return;
            const st = usePlayer.getState();
            // Embed playback leaves audio.src empty/stale, which meant
            // Adele/Jul never got alignment. Resolve the exact video's
            // audio for analysis; direct playback uses its live stream.
            let src = st.embedVideoId ? '' : audio.src;
            const videoId = st.embedVideoId || current.ytVideoId;
            if (!src && videoId) {
              src = await import('./engine/invidious')
                .then((m) => m.invidiousAudioUrl(videoId))
                .then((u) => u || '').catch(() => '');
            }
            if (!src && attempt < 40) { setTimeout(() => void tryAlign(attempt + 1), 500); return; }
            if (!src || !alive) return;
            const aligned = await import('./engine/align')
              .then((m) => m.alignLyricsForTrack(id, src, l)).catch(() => null);
            if (aligned && alive && usePlayer.getState().queue[usePlayer.getState().index]?.id === id)
              setLines(aligned);
          };
          void tryAlign(0);
        }
      })
      .catch(() => { if (alive) setLines(null); });
    void db.favorites.get(id).then((f) => { if (alive) setFav(!!f); });
    return () => { alive = false; };
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!current) return null;
  const toggleFav = async () => {
    if (fav) { await db.favorites.delete(current.id); setFav(false); }
    else { await db.favorites.put({ trackId: current.id, track: current, at: Date.now() }); logEvent('like', current); setFav(true); }
    scheduleLibrarySync();
  };
  const share = async () => {
    const data = { title: `${current.title} — ${current.artist}`, text: `${current.title} · ${current.artist}`, url: location.href };
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(`${data.text} ${data.url}`); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    } catch { /* dismissed */ }
  };
  return <div ref={trapRef} tabIndex={-1} role="dialog" aria-modal="true"
    aria-label={`${current.title} — ${current.artist}`}
    className={`np ${playing ? 'playing' : ''}`}
    onTouchStart={(e) => {
      // Swipes starting on a control (scrubber, buttons, lyrics) belong
      // to that control, not to close/next/prev gestures.
      if ((e.target as HTMLElement).closest('button, input, a, .lyrics, .queue-list')) {
        touch.current = null; return;
      }
      touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }}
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
          <button className="np-artist" onClick={() => { if (current.artistId) go({ name: 'artist', id: current.artistId }); }}>
            <span dir="auto">{current.artist}</span><VerifiedBadge track={current} /></button></div>
        <button className={`icon-btn ${fav ? 'accent' : ''}`} onClick={() => void toggleFav()}
          aria-label={t.favorite} aria-pressed={fav}>
          <Icon name={fav ? 'heartFill' : 'heart'} size={24} /></button>
      </div>}
      <Scrubber t={t} />
      <div className="controls">
        <button className="icon-btn big" onClick={prev} aria-label={t.previousTrack}><Icon name="prev" size={34} /></button>
        <button className="icon-btn play-btn" onClick={toggle} aria-pressed={playing} aria-label={playing ? t.pause : t.play}>
          <Icon name={playing ? 'pause' : 'play'} size={52} /></button>
        <button className="icon-btn big" onClick={() => next()} aria-label={t.nextTrack}><Icon name="next" size={34} /></button>
      </div>
      <div className="np-dock">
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

function TrackMenu({ t, track, go, close, onOpenLyrics }: { t: Strings; track: Track; go: (r: Route) => void; close: () => void; onOpenLyrics: () => void }) {
  const enqueueNext = usePlayer((s) => s.enqueueNext);
  const startRadio = usePlayer((s) => s.startRadio);
  const quality = usePlayer((s) => s.effectiveQuality); // 96kbps cap in low-data
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [dl, setDl] = useState<'idle' | 'busy' | 'done'>('idle');
  const [addState, setAddState] = useState<Record<number, 'busy' | 'done' | 'already'>>({});
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameTitle, setRenameTitle] = useState(track.title);
  const [renameArtist, setRenameArtist] = useState(track.artist);
  const [newName, setNewName] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  useEffect(() => { void listPlaylists().then(async (pls) => {
    const heads = pls.flatMap((x) => x.tracks.slice(0, 4));
    const byId = new Map((await enrichArtwork(heads)).map((tr) => [tr.id, tr]));
    setPlaylists(pls.map((x) => ({ ...x,
      tracks: x.tracks.map((tr, i) => (i < 4 && byId.get(tr.id)) || tr) })));
  }); }, []);
  const item = (icon: string, label: string, fn: () => void) => (
    <button className="menu-item" onClick={() => { fn(); close(); }}><Icon name={icon} size={20} />{label}</button>);
  const trapRef = useFocusTrap<HTMLDivElement>(close);
  const addTo = async (p: Playlist) => {
    if (p.id == null || addState[p.id]) return; // double-tap guard
    setAddState((s) => ({ ...s, [p.id!]: 'busy' }));
    try {
      const { playlist, added } = await addTrackToPlaylist(p.id, track);
      scheduleLibrarySync();
      setAddState((s) => ({ ...s, [p.id!]: added ? 'done' : 'already' }));
      setPlaylists((pls) => pls.map((x) => (x.id === p.id ? playlist : x)));
      showToast(fillName(added ? t.addedToPlaylist : t.alreadyInPlaylist, playlist.name), track.cover);
      setTimeout(close, 750);
    } catch { setAddState((s) => { const n = { ...s }; delete n[p.id!]; return n; }); }
  };
  return <div className="sheet-backdrop" onClick={close}>
    <div ref={trapRef} tabIndex={-1} className="sheet menu" role="dialog" aria-modal="true"
      aria-label={`${track.title} — ${track.artist}`}
      onClick={(e) => e.stopPropagation()}>
      <div className="menu-head"><Cover src={track.cover} alt="" className="row-art" />
        <div className="row-main"><span className="row-title">{track.title}</span>
          <span className="row-sub">{track.artist}<VerifiedBadge track={track} /></span></div></div>
      {item('queue', t.addQueue, () => enqueueNext(track))}
      {track.source !== 'local' && item('radio', t.startRadio, () => void startRadio(track))}
      {track.source === 'local' && item('repeat', t.loopTrack, () => {
        const next = { ...track, loop: !track.loop };
        void loadLocal().then((m) => m.updateLocalTrack(next));
        if (next.loop) { usePlayer.getState().playTrack(next, [next]); usePlayer.getState().setRepeat('one'); }
        showToast(`${t.loopTrack} · ${next.title}`, next.cover);
      })}
      {track.source !== 'local' && <button className="menu-item" disabled={dl !== 'idle'} onClick={async () => {
        setDl('busy');
        try { await downloadTrack(track, quality); setDl('done'); showToast(t.downloaded, track.cover); setTimeout(close, 700); }
        catch { setDl('idle'); }
      }}>{dl === 'busy' ? <Spinner size={20} /> : <Icon name="download" size={20} />}{dl === 'done' ? t.downloaded : dl === 'busy' ? t.importing : t.download}</button>}
      {track.artistId && item('compass', t.goArtist, () => go({ name: 'artist', id: track.artistId! }))}
      {track.albumId && item('disc', t.goAlbum, () => go({ name: 'album', id: track.albumId! }))}
      {track.source !== 'local' && item('share', t.share, () => { const d = { title: `${track.title} — ${track.artist}`, text: `${track.title} · ${track.artist}`, url: location.href };
        if (navigator.share) void navigator.share(d).catch(() => {});
        else void navigator.clipboard?.writeText(`${d.text} ${d.url}`).catch(() => {}); })}
      {track.source !== 'local' && item('lyrics', t.lyrics, () => {
        usePlayer.getState().playTrack(track, [track]); onOpenLyrics();
      })}
      <button className="menu-item" onClick={async () => {
        await db.favorites.put({ trackId: track.id, track, at: Date.now() });
        scheduleLibrarySync(); showToast(fillName(t.addedToPlaylist, t.favorites), track.cover); close();
      }}><Icon name="heart" size={20} />{t.favorites}</button>
      {!creating
        ? <button className="menu-item" onClick={() => setCreating(true)}>
            <Icon name="plus" size={20} />{t.newPlaylist}</button>
        : <div className="menu-create">
            <input className="text-input" value={newName} autoFocus
              onChange={(e) => setNewName(e.target.value)} placeholder={t.playlistName}
              aria-label={t.playlistName} />
            <button className="btn btn-primary" disabled={!newName.trim() || createBusy}
              onClick={async () => {
                setCreateBusy(true);
                const { playlist, created } = await createPlaylist(newName.trim(), [track]);
                scheduleLibrarySync();
                showToast(fillName(created ? t.playlistCreated : t.addedToPlaylist, playlist.name), track.cover);
                if (playlist.id != null) go({ name: 'playlist', id: playlist.id });
                else close();
              }}>{t.create}</button>
          </div>}
      {track.source === 'local' && !renaming && <button className="menu-item" onClick={() => setRenaming(true)}>
        <Icon name="edit" size={20} />{t.rename}</button>}
      {renaming && <div className="menu-create">
        <input className="text-input" value={renameTitle} autoFocus aria-label={t.songTitle}
          onChange={(e) => setRenameTitle(e.target.value)} placeholder={t.songTitle} />
        <input className="text-input" value={renameArtist} aria-label={t.artistName}
          onChange={(e) => setRenameArtist(e.target.value)} placeholder={t.artistName} />
        <button className="btn btn-primary" disabled={!renameTitle.trim()} onClick={async () => {
          const next = { ...track, title: renameTitle.trim(), artist: renameArtist.trim() };
          await (await loadLocal()).updateLocalTrack(next);
          const q = usePlayer.getState();
          if (q.queue.some((x) => x.id === next.id))
            usePlayer.setState({ queue: q.queue.map((x) => (x.id === next.id ? next : x)) });
          scheduleLibrarySync(); showToast(next.title, next.cover); close();
          window.dispatchEvent(new CustomEvent('mj-local-changed'));
        }}>{t.save}</button>
      </div>}
      {track.source === 'local' && <button className="menu-item" onClick={async () => {
        if (!window.confirm(`${t.delete}: ${track.title}`)) return;
        await (await loadLocal()).deleteLocalTrack(track.id); scheduleLibrarySync(); close();
        window.dispatchEvent(new CustomEvent('mj-local-changed'));
      }}><Icon name="trash" size={20} />{t.delete}</button>}
      {playlists.length > 0 && <p className="menu-label">{t.addPlaylist}</p>}
      {playlists.map((p) => {
        const state = p.id != null ? addState[p.id] : undefined;
        const contains = p.tracks.some((tr) => trackKey(tr) === trackKey(track));
        return (
          <button key={p.uid || p.id} disabled={!!state}
            className={`menu-item menu-playlist ${state === 'done' || state === 'already' ? 'menu-added' : ''}`}
            aria-label={`${t.addPlaylist}: ${decode(p.name)}`}
            onClick={() => void addTo(p)}>
            <PlaylistCover playlist={p} className="menu-playlist-art" />
            <span className="row-main">
              <span className="row-title">{decode(p.name) || t.playlists}</span>
              <span className="row-sub">{state === 'done' ? t.added
                : state === 'already' || contains ? fillName(t.alreadyInPlaylist, p.name)
                : `${p.tracks.length} ${t.tracks}`}</span>
            </span>
            <span className={`menu-add-state ${state || contains ? 'is-check' : ''}`} aria-hidden="true">
              {state === 'busy' ? <Spinner size={18} />
                : state || contains ? <Icon name="check" size={18} />
                : <Icon name="plus" size={18} />}
            </span>
          </button>);
      })}
      <button className="btn" onClick={close}>{t.cancel}</button>
    </div>
  </div>;
}
