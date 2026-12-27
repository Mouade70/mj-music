export interface Track{id:string;title:string;artist:string;artistId?:string;album?:string;albumId?:string;duration:number;artwork:string;source:'audius'|'itunes';streamUrl?:string;preview:boolean;genre?:string;plays?:number}
export interface Artist{id:string;name:string;artwork:string;source:string;bio?:string;followers?:number}
export interface Album{id:string;title:string;artist:string;artistId?:string;artwork:string;releaseDate?:string;genre?:string;tracks?:Track[]}
export interface Playlist{id?:number;name:string;description?:string;tracks:Track[];createdAt:number}
export interface MusicProvider{name:string;search(q:string):Promise<{tracks:Track[];artists:Artist[];albums:Album[]}>;trending():Promise<Track[]>}
