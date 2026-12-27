import Dexie,{type Table} from 'dexie'
import type {Track,Playlist,Album,Artist} from '../types/models'
export interface KV{key:string;value:any}
class MJDB extends Dexie{
 favorites!:Table<Track,string>;playlists!:Table<Playlist,number>;recent!:Table<Track&{at:number},string>;
 searches!:Table<{q:string;at:number},string>;albums!:Table<Album,string>;artists!:Table<Artist,string>;kv!:Table<KV,string>
 constructor(){super('mj-music');this.version(1).stores({favorites:'id',playlists:'++id,name',recent:'id,at',searches:'q,at',albums:'id',artists:'id',kv:'key'})}
}
export const db=new MJDB()
