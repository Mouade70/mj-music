import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '../native';

export interface NativeItem { id: string; url: string; title: string; artist: string; album: string; artwork: string }
export interface NativeState {
  type?: string; playing?: boolean; loading?: boolean;
  position?: number; duration?: number; mediaId?: string; index?: number; error?: string;
}
interface MjPlayerPlugin {
  loadQueue(o: { items: NativeItem[]; start: number; repeat: string; shuffle: boolean; eq: number[] }): Promise<void>;
  play(): Promise<void>; pause(): Promise<void>; next(): Promise<void>; prev(): Promise<void>;
  seek(o: { seconds: number }): Promise<void>;
  setRepeat(o: { repeat: string }): Promise<void>;
  setShuffle(o: { shuffle: boolean }): Promise<void>;
  setEq(o: { eq: number[] }): Promise<void>;
  stop(): Promise<void>; getState(): Promise<NativeState>;
  addListener(event: 'state', cb: (s: NativeState) => void): Promise<{ remove: () => void }>;
}
const plugin = registerPlugin<MjPlayerPlugin>('MjPlayer');
export const nativePlayerAvailable = () => isNativeApp();
export const nativePlayer = plugin;
