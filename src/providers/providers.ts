import type {Track,Artist,Album,MusicProvider} from '../types/models'
const AUD='https://discoveryprovider.audius.co/v1'
const art=(u?:string)=>u||''
function audiusTrack(t:any):Track{return{id:'au:'+t.id,title:t.title,artist:t.user?.name||'Unknown',artistId:'au:'+(t.user?.id||''),album:t.genre,duration:t.duration||0,artwork:t.artwork?.['480x480']||t.artwork?.['150x150']||'',source:'audius',streamUrl:`${AUD}/tracks/${t.id}/stream`,preview:false,genre:t.genre,plays:t.play_count}}
export const audius:MusicProvider={name:'Audius',
 async trending(){try{const r=await fetch(`${AUD}/tracks/trending?limit=30`);if(!r.ok)throw 0;const j=await r.json();return (j.data||[]).map(audiusTrack)}catch{const r=await fetch('/data/trending.json');const j=await r.json();return j.tracks}},
 async search(q){const [tr,us]=await Promise.all([fetch(`${AUD}/tracks/search?query=${encodeURIComponent(q)}&limit=20`).then(r=>r.json()),fetch(`${AUD}/users/search?query=${encodeURIComponent(q)}&limit=10`).then(r=>r.json())]);
  return{tracks:(tr.data||[]).map(audiusTrack),artists:(us.data||[]).map((u:any):Artist=>({id:'au:'+u.id,name:u.name,artwork:u.profile_picture?.['480x480']||'',source:'audius',bio:u.bio,followers:u.follower_count})),albums:[]}}}
export async function audiusArtist(id:string){const r=await fetch(`${AUD}/users/${id}`);const j=await r.json();const u=j.data;const tr=await fetch(`${AUD}/users/${id}/tracks?limit=20`).then(x=>x.json());
 return{artist:{id:'au:'+u.id,name:u.name,artwork:u.profile_picture?.['1000x1000']||u.profile_picture?.['480x480']||'',source:'audius',bio:u.bio,followers:u.follower_count}as Artist,tracks:(tr.data||[]).map(audiusTrack)}}
const itArt=(u:string)=>u?u.replace('100x100','600x600'):''
export const itunes:MusicProvider={name:'iTunes',
 async trending(){const r=await fetch('https://itunes.apple.com/search?term=top+hits&media=music&entity=song&limit=24');const j=await r.json();return mapItunes(j.results)},
 async search(q){const r=await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&limit=50`);const j=await r.json();const res=j.results||[];
  const tracks=mapItunes(res.filter((x:any)=>x.kind==='song'));
  const albums:Album[]=[];const seen=new Set<string>();
  for(const x of res){if(x.collectionId&&!seen.has(String(x.collectionId))){seen.add(String(x.collectionId));albums.push({id:'it:'+x.collectionId,title:x.collectionName,artist:x.artistName,artistId:'it:'+x.artistId,artwork:itArt(x.artworkUrl100),releaseDate:x.releaseDate,genre:x.primaryGenreName})}}
  const artists:Artist[]=[];const sa=new Set<string>();
  for(const x of res){if(x.artistId&&!sa.has(String(x.artistId))){sa.add(String(x.artistId));artists.push({id:'it:'+x.artistId,name:x.artistName,artwork:itArt(x.artworkUrl100),source:'itunes'})}}
  return{tracks,artists:artists.slice(0,12),albums:albums.slice(0,18)}}}
function mapItunes(res:any[]):Track[]{return res.filter(x=>x.previewUrl).map(x=>({id:'it:'+x.trackId,title:x.trackName,artist:x.artistName,artistId:'it:'+x.artistId,album:x.collectionName,albumId:'it:'+x.collectionId,duration:Math.round((x.trackTimeMillis||30000)/1000),artwork:itArt(x.artworkUrl100),source:'itunes',streamUrl:x.previewUrl,preview:true,genre:x.primaryGenreName}))}
export async function itunesAlbum(id:string){const r=await fetch(`https://itunes.apple.com/lookup?id=${id}&entity=song&limit=50`);const j=await r.json();const res=j.results||[];const a=res[0];
 return{album:{id:'it:'+id,title:a?.collectionName||'Album',artist:a?.artistName||'',artistId:'it:'+a?.artistId,artwork:itArt(a?.artworkUrl100||''),releaseDate:a?.releaseDate,genre:a?.primaryGenreName}as Album,tracks:mapItunes(res.slice(1))}}
export async function itunesArtist(id:string){const r=await fetch(`https://itunes.apple.com/lookup?id=${id}&entity=song&limit=30`);const j=await r.json();const res=j.results||[];const a=res[0];
 return{artist:{id:'it:'+id,name:a?.artistName||'Artist',artwork:itArt(res[1]?.artworkUrl100||''),source:'itunes',bio:a?.primaryGenreName}as Artist,tracks:mapItunes(res.slice(1))}}
export async function lyrics(track:Track){try{const r=await fetch(`https://lrclib.net/api/get?track_name=${encodeURIComponent(track.title)}&artist_name=${encodeURIComponent(track.artist)}`);if(!r.ok)return null;const j=await r.json();return{synced:j.syncedLyrics||null,plain:j.plainLyrics||null}}catch{return null}}
export {art}
