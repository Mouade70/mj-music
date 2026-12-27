import {create} from 'zustand'
import type {Track} from '../types/models'
import {db} from '../database/db'
// AudioEngine + QueueManager + PlaybackController (separate from UI)
export const audio=new Audio();audio.preload='auto';audio.crossOrigin='anonymous'
interface PlayerState{queue:Track[];index:number;playing:boolean;time:number;duration:number;volume:number;shuffle:boolean;repeat:'off'|'all'|'one';loading:boolean;error:string;
 playTracks:(tracks:Track[],start?:number)=>void;toggle:()=>void;next:(auto?:boolean)=>void;prev:()=>void;seek:(t:number)=>void;setVolume:(v:number)=>void;
 toggleShuffle:()=>void;cycleRepeat:()=>void;playNext:(t:Track)=>void;addToQueue:(t:Track)=>void;removeFromQueue:(i:number)=>void;moveQueue:(from:number,to:number)=>void;clearQueue:()=>void;jump:(i:number)=>void}
function load(track:Track,autoplay=true){audio.src=track.streamUrl||'';audio.load();if(autoplay)audio.play().catch(()=>{});
 if('mediaSession' in navigator){navigator.mediaSession.metadata=new MediaMetadata({title:track.title,artist:track.artist,album:track.album||'MJ Music',artwork:track.artwork?[{src:track.artwork,sizes:'480x480'}]:[]})}
 db.recent.put({...track,at:Date.now()});db.kv.put({key:'lastTrack',value:track})}
export const usePlayer=create<PlayerState>((set,get)=>({
 queue:[],index:-1,playing:false,time:0,duration:0,volume:0.9,shuffle:false,repeat:'off',loading:false,error:'',
 playTracks(tracks,start=0){if(!tracks.length)return;set({queue:tracks,index:start,error:''});load(tracks[start]);db.kv.put({key:'queue',value:{tracks,index:start}})},
 toggle(){if(get().index<0)return;if(audio.paused)audio.play().catch(()=>{});else audio.pause()},
 next(auto=false){const{queue,index,shuffle,repeat}=get();if(!queue.length)return;
  if(auto&&repeat==='one'){audio.currentTime=0;audio.play().catch(()=>{});return}
  let n=shuffle?Math.floor(Math.random()*queue.length):index+1;
  if(n>=queue.length){if(repeat==='all'||!auto)n=0;else{set({playing:false});return}}
  set({index:n});load(queue[n])},
 prev(){const{queue,index,time}=get();if(time>4){audio.currentTime=0;return}const n=Math.max(0,index-1);set({index:n});if(queue[n])load(queue[n])},
 seek(t){audio.currentTime=t;set({time:t})},setVolume(v){audio.volume=v;set({volume:v})},
 toggleShuffle(){set(s=>({shuffle:!s.shuffle}))},
 cycleRepeat(){set(s=>({repeat:s.repeat==='off'?'all':s.repeat==='all'?'one':'off'}))},
 playNext(t){const{queue,index}=get();const q=[...queue];q.splice(index+1,0,t);set({queue:q})},
 addToQueue(t){set(s=>({queue:[...s.queue,t]}))},
 removeFromQueue(i){const{queue,index}=get();const q=queue.filter((_,x)=>x!==i);set({queue:q,index:i<index?index-1:index})},
 moveQueue(from,to){const q=[...get().queue];const[m]=q.splice(from,1);q.splice(to,0,m);set({queue:q})},
 clearQueue(){audio.pause();set({queue:[],index:-1,playing:false})},
 jump(i){const{queue}=get();if(queue[i]){set({index:i});load(queue[i])}},
}))
audio.addEventListener('play',()=>usePlayer.setState({playing:true,loading:false}))
audio.addEventListener('pause',()=>usePlayer.setState({playing:false}))
audio.addEventListener('waiting',()=>usePlayer.setState({loading:true}))
audio.addEventListener('canplay',()=>usePlayer.setState({loading:false}))
audio.addEventListener('timeupdate',()=>usePlayer.setState({time:audio.currentTime,duration:audio.duration||0}))
audio.addEventListener('loadedmetadata',()=>usePlayer.setState({duration:audio.duration||0}))
audio.addEventListener('ended',()=>usePlayer.getState().next(true))
audio.addEventListener('error',()=>usePlayer.setState({loading:false,error:'This track could not be played from its source.',playing:false}))
if('mediaSession' in navigator){const p=()=>usePlayer.getState();
 navigator.mediaSession.setActionHandler('play',()=>p().toggle());navigator.mediaSession.setActionHandler('pause',()=>p().toggle());
 navigator.mediaSession.setActionHandler('nexttrack',()=>p().next());navigator.mediaSession.setActionHandler('previoustrack',()=>p().prev())}
export const current=(s:PlayerState)=>s.queue[s.index]||null
