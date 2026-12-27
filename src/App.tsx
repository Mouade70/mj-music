import {useEffect,useMemo,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import type {Track,Artist,Album,Playlist} from './types/models'
import {audius,itunes,audiusArtist,itunesArtist,itunesAlbum,lyrics} from './providers/providers'
import {usePlayer,current} from './core/player'
import {db} from './database/db'
const fmt=(s:number)=>{if(!isFinite(s)||!s)return'0:00';return`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`}
const P=(d:string)=><svg viewBox="0 0 24 24"><path d={d}/></svg>
const I={play:P('M8 5v14l11-7z'),pause:P('M6 5h4v14H6zM14 5h4v14h-4z'),next:P('M6 6l8 6-8 6zM16 6h2v12h-2z'),prev:P('M18 6l-8 6 8 6zM6 6h2v12H6z'),
heart:P('M12 21C7 16.5 3 13.3 3 9.3 3 6.4 5.2 4 8 4c1.7 0 3.2.9 4 2.2C12.8 4.9 14.3 4 16 4c2.8 0 5 2.4 5 5.3 0 4-4 7.2-9 11.7z'),
home:P('M4 11l8-7 8 7v9h-6v-6H10v6H4z'),search:P('M10 3a7 7 0 1 0 4.4 12.3l5 5 1.6-1.6-5-5A7 7 0 0 0 10 3zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10z'),
compass:P('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm3.5 6.5l-2 5-5 2 2-5z'),lib:P('M5 4h3v16H5zM10 4h3v16h-3zM15.6 5.2l2.9-.8 4 15.4-2.9.8z'),
gear:P('M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm9.4 4a9.4 9.4 0 0 1-.1 1.2l2 1.6-2 3.4-2.4-1a9.6 9.6 0 0 1-2 1.2L16.5 21h-4l-.4-2.6a9.6 9.6 0 0 1-2-1.2l-2.4 1-2-3.4 2-1.6A9.4 9.4 0 0 1 7.6 12c0-.4 0-.8.1-1.2l-2-1.6 2-3.4 2.4 1a9.6 9.6 0 0 1 2-1.2L12.5 3h4l.4 2.6a9.6 9.6 0 0 1 2 1.2l2.4-1 2 3.4-2 1.6c.1.4.1.8.1 1.2z'),
shuffle:P('M10.6 9.2L6 5H3V3h4l4.6 4.2L16 3h5v5h-2V5.4l-5.4 4.8 5.4 4.8V13h2v5h-5l-4.4-4.2L7 18H3v-2h3l4.6-4.2z'),
repeat:P('M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z'),plus:P('M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z'),
dots:<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>,
x:<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round"/></svg>,
chev:<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round"/></svg>}
const T={en:{home:'Home',search:'Search',explore:'Explore',library:'Library',settings:'Settings',morning:'Good morning',afternoon:'Good afternoon',evening:'Good evening',recent:'Recently played',trending:'Trending now',artists:'Popular artists',releases:'New & notable',continue:'Continue listening',liked:'Liked songs',playlists:'Playlists',queue:'Queue',lyrics:'Lyrics',empty:'Nothing here yet',searchPh:'Songs, artists, albums…'},
ar:{home:'الرئيسية',search:'بحث',explore:'اكتشف',library:'المكتبة',settings:'الإعدادات',morning:'صباح الخير',afternoon:'نهارك سعيد',evening:'مساء الخير',recent:'سمعتها مؤخرًا',trending:'الرائج الآن',artists:'فنانون مشهورون',releases:'جديد ومميز',continue:'أكمل الاستماع',liked:'الأغاني المفضلة',playlists:'قوائم التشغيل',queue:'قائمة الانتظار',lyrics:'الكلمات',empty:'لا شيء هنا بعد',searchPh:'أغانٍ، فنانون، ألبومات…'}}
type Lang='en'|'ar';let navFn=(p:string)=>{location.hash='#/'+p}
export default function App(){
 const[route,setRoute]=useState(location.hash.slice(2)||'home')
 const[lang,setLang]=useState<Lang>((localStorage.getItem('mj-lang')as Lang)||'en')
 const[theme,setTheme]=useState(localStorage.getItem('mj-theme')||'light')
 const[nowOpen,setNowOpen]=useState(false);const[queueOpen,setQueueOpen]=useState(false);const[toast,setToast]=useState('')
 useEffect(()=>{const f=()=>setRoute(location.hash.slice(2)||'home');addEventListener('hashchange',f);return()=>removeEventListener('hashchange',f)},[])
 useEffect(()=>{document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.lang=lang;localStorage.setItem('mj-lang',lang)},[lang])
 useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('mj-theme',theme)},[theme])
 const t=T[lang];const page=route.split('/')[0]
 const showToast=(m:string)=>{setToast(m);setTimeout(()=>setToast(''),2400)}
 const navItems:any[]=[['home',I.home,t.home],['search',I.search,t.search],['explore',I.compass,t.explore],['library',I.lib,t.library],['settings',I.gear,t.settings]]
 return <div className="app">
  <aside className="sidebar"><div className="brand"><span className="brandMark">MJ</span><div><strong>MJ Music</strong><small>Listen beautifully</small></div></div>
   <nav>{navItems.map(([p,ic,l])=><button key={p} className={page===p?'on':''} onClick={()=>navFn(p)}>{ic}<span>{l}</span></button>)}</nav>
   <div className="sideNote">Full tracks from Audius.<br/>Previews labelled honestly.</div></aside>
  <main className="main">
   {page==='home'&&<Home t={t}/>} {page==='search'&&<SearchPage t={t}/>} {page==='explore'&&<Explore t={t}/>}
   {page==='library'&&<Library t={t} toast={showToast}/>} {page==='settings'&&<Settings lang={lang} setLang={setLang} theme={theme} setTheme={setTheme}/>}
   {page==='artist'&&<ArtistPage id={decodeURIComponent(route.split('/')[1]||'')}/>}
   {page==='album'&&<AlbumPage id={decodeURIComponent(route.split('/')[1]||'')}/>}
   {page==='playlist'&&<PlaylistPage id={Number(route.split('/')[1])} toast={showToast}/>}
  </main>
  <nav className="tabbar">{navItems.slice(0,4).map(([p,ic,l])=><button key={p} className={page===p?'on':''} onClick={()=>navFn(p)}>{ic}<span>{l}</span></button>)}</nav>
  <MiniPlayer open={()=>setNowOpen(true)} queue={()=>setQueueOpen(true)}/>
  <>{nowOpen&&<NowPlaying close={()=>setNowOpen(false)} queue={()=>{setNowOpen(false);setQueueOpen(true)}} t={t}/>}</>
  <>{queueOpen&&<QueueDrawer close={()=>setQueueOpen(false)} t={t}/>}</>
  {toast&&<div className="toast">{toast}</div>}
 </div>}
function useLive<T>(fn:()=>Promise<T>,deps:any[]){const[r,setR]=useState<T|null>(null);useEffect(()=>{let on=true;fn().then(v=>on&&setR(v)).catch(()=>{});return()=>{on=false}},deps);return r}
function TrackRow({track,list,index}:{track:Track;list:Track[];index:number}){
 const p=usePlayer();const cur=current(p);const[fav,setFav]=useState(false);const[menu,setMenu]=useState(false)
 useEffect(()=>{db.favorites.get(track.id).then(v=>setFav(!!v))},[track.id])
 return <div className={'row '+(cur?.id===track.id?'playing':'')}>
  <button className="rowMain" onClick={()=>p.playTracks(list,index)}>
   {track.artwork?<img src={track.artwork} alt=""/>:<span className="artFallback">MJ</span>}
   <span className="rowText"><strong>{track.title}</strong><small>{track.artist}{track.album?' · '+track.album:''}</small></span>
   <span className={'badge '+(track.preview?'prev':'full')}>{track.preview?'Preview':'Full'}</span>
   <span className="dur">{fmt(track.duration)}</span></button>
  <button className={'iconBtn '+(fav?'fav':'')} aria-label="Like" onClick={async()=>{if(fav){await db.favorites.delete(track.id);setFav(false)}else{await db.favorites.put(track);setFav(true)}}}>{I.heart}</button>
  <span className="menuWrap"><button className="iconBtn" aria-label="More" onClick={()=>setMenu(!menu)}>{I.dots}</button>
  {menu&&<span className="menu"><button onClick={()=>{p.playNext(track);setMenu(false)}}>Play next</button>
   <button onClick={()=>{p.addToQueue(track);setMenu(false)}}>Add to queue</button>
   <button onClick={async()=>{const pls=await db.playlists.toArray();if(pls[0]){pls[0].tracks.push(track);await db.playlists.put(pls[0])}else await db.playlists.add({name:'My Playlist',tracks:[track],createdAt:Date.now()});setMenu(false)}}>Add to playlist</button>
   {track.artistId&&<button onClick={()=>navFn('artist/'+encodeURIComponent(track.artistId!))}>Go to artist</button>}</span>}</span>
 </div>}
function Shelf({title,tracks}:{title:string;tracks:Track[]}){
 if(!tracks.length)return null
 return <section className="shelf"><h2>{title}</h2><div className="cards">{tracks.map((tr,i)=>
  <button key={tr.id+i} className="card" onClick={()=>usePlayer.getState().playTracks(tracks,i)}>
   {tr.artwork?<img src={tr.artwork} alt=""/>:<span className="artFallback big">MJ</span>}
   <strong>{tr.title}</strong><small>{tr.artist}</small><span className={'badge '+(tr.preview?'prev':'full')}>{tr.preview?'Preview':'Full track'}</span></button>)}</div></section>}
function Home({t}:any){
 const hour=new Date().getHours();const greet=hour<12?t.morning:hour<18?t.afternoon:t.evening
 const trending=useQuery({queryKey:['trending'],queryFn:()=>audius.trending()})
 const releases=useQuery({queryKey:['releases'],queryFn:()=>itunes.trending()})
 const recent=useLive(()=>db.recent.orderBy('at').reverse().limit(12).toArray(),[])
 const artists=useMemo(()=>{const m=new Map<string,Artist>();(trending.data||[]).forEach(tr=>{if(tr.artistId&&!m.has(tr.artistId))m.set(tr.artistId,{id:tr.artistId,name:tr.artist,artwork:tr.artwork,source:'audius'})});return[...m.values()].slice(0,12)},[trending.data])
 const hero=(trending.data||[])[0]
 return <div className="page"><header className="heroHead"><p className="eyebrow">MJ MUSIC</p><h1>{greet}.</h1><p className="sub">Music, beautifully organised. Full tracks where artists share them freely — previews clearly labelled.</p></header>
  {hero&&<section className="hero" style={{backgroundImage:`linear-gradient(90deg,rgba(10,8,6,.85),rgba(10,8,6,.2)),url(${hero.artwork})`}}>
   <div><p className="eyebrow light">TRENDING #1 · AUDIUS</p><h2>{hero.title}</h2><p>{hero.artist}</p>
   <button className="primary" onClick={()=>usePlayer.getState().playTracks(trending.data!,0)}>{I.play} Play</button></div></section>}
  {trending.isLoading&&<Skeleton/>}{trending.isError&&<ErrorBox/>}
  {recent&&recent.length>0&&<><h2 className="sec">{t.continue}</h2><div className="rows">{recent.slice(0,5).map((tr,i)=><TrackRow key={tr.id} track={tr} list={recent} index={i}/>)}</div></>}
  <Shelf title={t.trending} tracks={trending.data||[]}/>
  {artists.length>0&&<section className="shelf"><h2>{t.artists}</h2><div className="cards">{artists.map(a=>
   <button key={a.id} className="card artistCard" onClick={()=>navFn('artist/'+encodeURIComponent(a.id))}><img src={a.artwork} alt=""/><strong>{a.name}</strong><small>Audius artist</small></button>)}</div></section>}
  <Shelf title={t.releases} tracks={releases.data||[]}/></div>}
function SearchPage({t}:any){
 const[q,setQ]=useState('');const[res,setRes]=useState<any>(null);const[busy,setBusy]=useState(false);const[hist,setHist]=useState<string[]>([])
 useEffect(()=>{db.searches.orderBy('at').reverse().limit(8).toArray().then(r=>setHist(r.map(x=>x.q)))},[])
 useEffect(()=>{if(q.trim().length<2){setRes(null);return}setBusy(true);const id=setTimeout(async()=>{
   try{const[a,b]=await Promise.all([audius.search(q),itunes.search(q)]);setRes({tracks:[...a.tracks,...b.tracks],artists:[...a.artists,...b.artists],albums:b.albums});await db.searches.put({q:q.trim(),at:Date.now()})}
   catch{setRes({tracks:[],artists:[],albums:[]})}setBusy(false)},450);return()=>clearTimeout(id)},[q])
 return <div className="page"><h1 className="pageTitle">{t.search}</h1>
  <div className="searchBox">{I.search}<input autoFocus value={q} onChange={e=>setQ(e.target.value)} placeholder={t.searchPh}/>{q&&<button onClick={()=>setQ('')}>{I.x}</button>}</div>
  {!q&&hist.length>0&&<><h2 className="sec">Recent searches</h2><div className="chips">{hist.map(h=><button key={h} onClick={()=>setQ(h)}>{h}</button>)}</div></>}
  {busy&&<Skeleton/>}
  {res&&!busy&&<>{res.tracks.length===0&&<p className="empty">No results for “{q}”.</p>}
   {res.artists.length>0&&<section className="shelf"><h2>Artists</h2><div className="cards">{res.artists.map((a:Artist)=>
    <button key={a.id} className="card artistCard" onClick={()=>navFn('artist/'+encodeURIComponent(a.id))}>{a.artwork?<img src={a.artwork} alt=""/>:<span className="artFallback big">MJ</span>}<strong>{a.name}</strong><small>{a.source}</small></button>)}</div></section>}
   {res.albums.length>0&&<section className="shelf"><h2>Albums</h2><div className="cards">{res.albums.map((a:Album)=>
    <button key={a.id} className="card" onClick={()=>navFn('album/'+encodeURIComponent(a.id))}><img src={a.artwork} alt=""/><strong>{a.title}</strong><small>{a.artist}</small></button>)}</div></section>}
   {res.tracks.length>0&&<><h2 className="sec">Songs</h2><div className="rows">{res.tracks.map((tr:Track,i:number)=><TrackRow key={tr.id+i} track={tr} list={res.tracks} index={i}/>)}</div></>}</>}
 </div>}
function Explore({t}:any){
 const genres=['Electronic','Hip-Hop/Rap','Rock','Pop','Jazz','Classical','R&B/Soul','Latin'];const[g,setG]=useState('Electronic')
 const q=useQuery({queryKey:['genre',g],queryFn:async()=>{const[a,b]=await Promise.all([audius.search(g),itunes.search(g+' music')]);return[...a.tracks,...b.tracks]}})
 return <div className="page"><h1 className="pageTitle">{t.explore}</h1>
  <div className="genreGrid">{genres.map(x=><button key={x} className={g===x?'on':''} onClick={()=>setG(x)}>{x}</button>)}</div>
  {q.isLoading?<Skeleton/>:q.isError?<ErrorBox/>:<div className="rows">{(q.data||[]).map((tr,i)=><TrackRow key={tr.id+i} track={tr} list={q.data!} index={i}/>)}</div>}</div>}
function Library({t,toast}:any){
 const[tab,setTab]=useState('liked');const favs=useLive(()=>db.favorites.toArray(),[tab])
 const[pls,setPls]=useState<Playlist[]>([]);const recent=useLive(()=>db.recent.orderBy('at').reverse().limit(30).toArray(),[tab])
 const albums=useLive(()=>db.albums.toArray(),[tab]);const artists=useLive(()=>db.artists.toArray(),[tab])
 const load=()=>db.playlists.toArray().then(setPls);useEffect(()=>{load()},[tab])
 return <div className="page"><h1 className="pageTitle">{t.library}</h1>
  <div className="chips">{[['liked',t.liked],['playlists',t.playlists],['albums','Albums'],['artists','Artists'],['recent',t.recent]].map(([k,l])=>
   <button key={k} className={tab===k?'on':''} onClick={()=>setTab(k)}>{l}</button>)}</div>
  {tab==='liked'&&((favs&&favs.length)?<div className="rows">{favs.map((tr,i)=><TrackRow key={tr.id} track={tr} list={favs} index={i}/>)}</div>:<p className="empty">{t.empty}. Tap the heart on any song.</p>)}
  {tab==='playlists'&&<><button className="primary" onClick={async()=>{const name=prompt('Playlist name');if(name){await db.playlists.add({name,tracks:[],createdAt:Date.now()});load();toast('Playlist created')}}}>{I.plus} New playlist</button>
   <div className="plGrid">{pls.map(p=><button key={p.id} className="plCard" onClick={()=>navFn('playlist/'+p.id)}>
    {p.tracks[0]?.artwork?<img src={p.tracks[0].artwork} alt=""/>:<span className="artFallback big">MJ</span>}<strong>{p.name}</strong><small>{p.tracks.length} songs</small></button>)}</div>
   {!pls.length&&<p className="empty">{t.empty}</p>}</>}
  {tab==='albums'&&<div className="cards wrap">{(albums||[]).map(a=><button key={a.id} className="card" onClick={()=>navFn('album/'+encodeURIComponent(a.id))}><img src={a.artwork} alt=""/><strong>{a.title}</strong><small>{a.artist}</small></button>)}</div>}
  {tab==='artists'&&<div className="cards wrap">{(artists||[]).map(a=><button key={a.id} className="card artistCard" onClick={()=>navFn('artist/'+encodeURIComponent(a.id))}><img src={a.artwork} alt=""/><strong>{a.name}</strong></button>)}</div>}
  {tab==='recent'&&((recent&&recent.length)?<div className="rows">{recent.map((tr,i)=><TrackRow key={tr.id} track={tr} list={recent} index={i}/>)}</div>:<p className="empty">{t.empty}</p>)}
 </div>}
function ArtistPage({id}:{id:string}){
 const raw=id.replace(/^(au|it):/,'');const q=useQuery({queryKey:['artist',id],queryFn:()=>id.startsWith('au:')?audiusArtist(raw):itunesArtist(raw)})
 const[saved,setSaved]=useState(false);useEffect(()=>{db.artists.get(id).then(v=>setSaved(!!v))},[id])
 if(q.isLoading)return<div className="page"><Skeleton/></div>;if(q.isError||!q.data)return<div className="page"><ErrorBox/></div>
 const{artist,tracks}=q.data
 return <div className="page"><button className="back" onClick={()=>history.back()}>‹ Back</button>
  <header className="detailHead">{artist.artwork&&<img src={artist.artwork} alt=""/>}<div><p className="eyebrow">ARTIST · {artist.source.toUpperCase()}</p><h1>{artist.name}</h1>
  {artist.bio&&<p className="sub clamp">{artist.bio}</p>}{artist.followers!=null&&<p className="sub">{artist.followers.toLocaleString()} followers</p>}
  <div className="actions"><button className="primary" onClick={()=>usePlayer.getState().playTracks(tracks,0)}>{I.play} Play</button>
  <button className="ghost" onClick={async()=>{if(saved){await db.artists.delete(id);setSaved(false)}else{await db.artists.put(artist);setSaved(true)}}}>{saved?'Saved':'Save artist'}</button></div></div></header>
  <h2 className="sec">Popular tracks</h2><div className="rows">{tracks.map((tr:Track,i:number)=><TrackRow key={tr.id+i} track={tr} list={tracks} index={i}/>)}</div></div>}
function AlbumPage({id}:{id:string}){
 const q=useQuery({queryKey:['album',id],queryFn:()=>itunesAlbum(id.replace(/^it:/,''))})
 const[saved,setSaved]=useState(false);useEffect(()=>{db.albums.get(id).then(v=>setSaved(!!v))},[id])
 if(q.isLoading)return<div className="page"><Skeleton/></div>;if(q.isError||!q.data)return<div className="page"><ErrorBox/></div>
 const{album,tracks}=q.data
 return <div className="page"><button className="back" onClick={()=>history.back()}>‹ Back</button>
  <header className="detailHead"><img src={album.artwork} alt=""/><div><p className="eyebrow">ALBUM · PREVIEWS</p><h1>{album.title}</h1>
  <p className="sub">{album.artist}{album.releaseDate?' · '+album.releaseDate.slice(0,4):''}{album.genre?' · '+album.genre:''}</p>
  <div className="actions"><button className="primary" onClick={()=>usePlayer.getState().playTracks(tracks,0)}>{I.play} Play previews</button>
  <button className="ghost" onClick={async()=>{if(saved){await db.albums.delete(id);setSaved(false)}else{await db.albums.put(album);setSaved(true)}}}>{saved?'Saved':'Save album'}</button></div></div></header>
  <div className="rows">{tracks.map((tr,i)=><TrackRow key={tr.id+i} track={tr} list={tracks} index={i}/>)}</div></div>}
function PlaylistPage({id,toast}:any){
 const[pl,setPl]=useState<Playlist|null>(null);useEffect(()=>{db.playlists.get(id).then(v=>setPl(v||null))},[id])
 if(!pl)return<div className="page"><p className="empty">Playlist not found.</p></div>
 const save=async(p:Playlist)=>{setPl({...p});await db.playlists.put(p)}
 return <div className="page"><button className="back" onClick={()=>history.back()}>‹ Back</button>
  <header className="detailHead">{pl.tracks[0]?.artwork?<img src={pl.tracks[0].artwork} alt=""/>:<span className="artFallback huge">MJ</span>}
  <div><p className="eyebrow">PLAYLIST</p><h1>{pl.name}</h1><p className="sub">{pl.tracks.length} songs</p>
  <div className="actions"><button className="primary" disabled={!pl.tracks.length} onClick={()=>usePlayer.getState().playTracks(pl.tracks,0)}>{I.play} Play</button>
  <button className="ghost" disabled={!pl.tracks.length} onClick={()=>usePlayer.getState().playTracks([...pl.tracks].sort(()=>Math.random()-.5),0)}>{I.shuffle} Shuffle</button>
  <button className="ghost danger" onClick={async()=>{await db.playlists.delete(id);toast('Playlist deleted');navFn('library')}}>Delete</button></div></div></header>
  <div className="rows">{pl.tracks.map((tr,i)=><div key={tr.id+i} className="plRow"><TrackRow track={tr} list={pl.tracks} index={i}/>
   <span className="reorder"><button aria-label="Move up" onClick={()=>{if(!i)return;const ts=[...pl.tracks];[ts[i-1],ts[i]]=[ts[i],ts[i-1]];save({...pl,tracks:ts})}}>↑</button>
   <button aria-label="Move down" onClick={()=>{if(i===pl.tracks.length-1)return;const ts=[...pl.tracks];[ts[i+1],ts[i]]=[ts[i],ts[i+1]];save({...pl,tracks:ts})}}>↓</button>
   <button aria-label="Remove" onClick={()=>save({...pl,tracks:pl.tracks.filter((_,x)=>x!==i)})}>{I.x}</button></span></div>)}</div>
  {!pl.tracks.length&&<p className="empty">Add songs from search or any track menu.</p>}</div>}
function Settings({lang,setLang,theme,setTheme}:any){
 const p=usePlayer();const[usage,setUsage]=useState('')
 useEffect(()=>{navigator.storage?.estimate?.().then(e=>setUsage(((e.usage||0)/1048576).toFixed(1)+' MB used'))},[])
 return <div className="page"><h1 className="pageTitle">Settings</h1>
  <section className="settingsCard"><h2>Appearance</h2>
   <label>Theme <span className="seg"><button className={theme==='light'?'on':''} onClick={()=>setTheme('light')}>Light</button><button className={theme==='dark'?'on':''} onClick={()=>setTheme('dark')}>Dark</button></span></label>
   <label>Language <span className="seg"><button className={lang==='en'?'on':''} onClick={()=>setLang('en')}>English</button><button className={lang==='ar'?'on':''} onClick={()=>setLang('ar')}>العربية</button></span></label></section>
  <section className="settingsCard"><h2>Playback</h2>
   <label>Volume <input type="range" min="0" max="1" step="0.01" value={p.volume} onChange={e=>p.setVolume(Number(e.target.value))}/></label>
   <p className="sub">Sources: Audius full tracks · iTunes 30-second previews · LRCLIB lyrics. MJ Music does not claim access to any licensed catalog.</p></section>
  <section className="settingsCard"><h2>Storage</h2><p className="sub">{usage||'—'} · Library, playlists and history live on this device (IndexedDB).</p>
   <button className="ghost" onClick={async()=>{await Promise.all([db.recent.clear(),db.searches.clear()]);alert('History cleared')}}>Clear history</button></section>
  <section className="settingsCard"><h2>About</h2><p className="sub">MJ Music — an independent, open-source music PWA by Mouade. Inspired by Metrolist's architecture; clean-room implementation, GPL-3.0.</p></section>
 </div>}
function MiniPlayer({open,queue}:any){
 const p=usePlayer();const cur=current(p);if(!cur)return null
 return <div className="mini"><div className="miniProgress" style={{width:(p.duration?p.time/p.duration*100:0)+'%'}}/>
  <button className="miniMain" onClick={open}>{cur.artwork?<img src={cur.artwork} alt=""/>:<span className="artFallback">MJ</span>}
   <span><strong>{cur.title}</strong><small>{cur.artist} · {cur.preview?'Preview':'Full track'}</small></span></button>
  <button className="iconBtn big" aria-label="Previous" onClick={p.prev}>{I.prev}</button>
  <button className="playBtn" aria-label="Play or pause" onClick={p.toggle}>{p.loading?'…':p.playing?I.pause:I.play}</button>
  <button className="iconBtn big" aria-label="Next" onClick={()=>p.next()}>{I.next}</button>
  <button className="iconBtn big" aria-label="Queue" onClick={queue}>{I.lib}</button></div>}
function NowPlaying({close,queue,t}:any){
 const p=usePlayer();const cur=current(p);const[lyr,setLyr]=useState<any>(null);const[showLyr,setShowLyr]=useState(false)
 useEffect(()=>{if(cur)lyrics(cur).then(setLyr)},[cur?.id])
 const lines=useMemo(()=>{if(!lyr?.synced)return[];return lyr.synced.split('\n').map((l:string)=>{const m=l.match(/\[(\d+):(\d+\.\d+)\](.*)/);return m?{at:+m[1]*60+parseFloat(m[2]),text:m[3]}:null}).filter(Boolean)},[lyr])
 if(!cur)return null
 const active=lines.reduce((a:number,l:any,i:number)=>p.time>=l.at?i:a,-1)
 return <div className="now slideUp">
  <div className="nowBg" style={{backgroundImage:`url(${cur.artwork})`}}/>
  <button className="iconBtn nowClose" onClick={close} aria-label="Close">{I.chev}</button>
  <div className="nowInner">
   {cur.artwork?<img className="nowArt" src={cur.artwork} alt=""/>:<span className="artFallback huge">MJ</span>}
   <h2>{cur.title}</h2><p>{cur.artist}{cur.album?' · '+cur.album:''}</p>
   <span className={'badge '+(cur.preview?'prev':'full')}>{cur.preview?'30-second preview · iTunes':'Full track · Audius'}</span>
   {p.error&&<p className="err">{p.error}</p>}
   <input className="seek" type="range" min="0" max={p.duration||0} step="0.1" value={p.time} onChange={e=>p.seek(Number(e.target.value))}/>
   <div className="times"><span>{fmt(p.time)}</span><span>-{fmt(Math.max(0,p.duration-p.time))}</span></div>
   <div className="controls">
    <button className={'iconBtn big '+(p.shuffle?'on':'')} onClick={p.toggleShuffle} aria-label="Shuffle">{I.shuffle}</button>
    <button className="iconBtn huge" onClick={p.prev} aria-label="Previous">{I.prev}</button>
    <button className="playBtn huge" onClick={p.toggle} aria-label="Play or pause">{p.loading?'…':p.playing?I.pause:I.play}</button>
    <button className="iconBtn huge" onClick={()=>p.next()} aria-label="Next">{I.next}</button>
    <button className={'iconBtn big '+(p.repeat!=='off'?'on':'')} onClick={p.cycleRepeat} aria-label="Repeat">{I.repeat}{p.repeat==='one'&&<sup>1</sup>}</button></div>
   <div className="nowActions"><button className="ghost" onClick={()=>setShowLyr(!showLyr)}>{t.lyrics}</button>
    <button className="ghost" onClick={queue}>{t.queue} ({p.queue.length})</button></div>
   {showLyr&&<div className="lyrics">{lines.length?lines.map((l:any,i:number)=><p key={i} className={i===active?'active':''}>{l.text||'♪'}</p>)
    :lyr?.plain?<pre>{lyr.plain}</pre>:<p>No lyrics found for this track.</p>}</div>}
  </div></div>}
function QueueDrawer({close,t}:any){
 const p=usePlayer()
 return <div className="drawer slideUp">
  <header><h2>{t.queue}</h2><span><button className="ghost" onClick={p.clearQueue}>Clear</button>
  <button className="iconBtn" onClick={close} aria-label="Close">{I.x}</button></span></header>
  <div className="rows">{p.queue.map((tr,i)=><div key={tr.id+i} className={'qRow '+(i===p.index?'playing':'')}>
   <button className="rowMain" onClick={()=>p.jump(i)}>{tr.artwork&&<img src={tr.artwork} alt=""/>}
    <span className="rowText"><strong>{tr.title}</strong><small>{tr.artist}</small></span></button>
   <button aria-label="Move up" onClick={()=>i>0&&p.moveQueue(i,i-1)}>↑</button>
   <button aria-label="Remove" onClick={()=>p.removeFromQueue(i)}>{I.x}</button></div>)}
  {!p.queue.length&&<p className="empty">Queue is empty.</p>}</div></div>}
function Skeleton(){return <div className="skel">{[1,2,3,4].map(i=><span key={i}/>)}</div>}
function ErrorBox(){return <p className="empty">Could not load from the music source. Check your connection and try again.</p>}
