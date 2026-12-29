import { alignLines, analyzePcm } from './align';
import type { LyricLine } from './lyrics';

self.onmessage = (e: MessageEvent<{
  channels: Float32Array[]; sampleRate: number; lines: LyricLine[];
}>) => {
  const { channels, sampleRate, lines } = e.data;
  const result = alignLines(lines, analyzePcm(channels, sampleRate));
  (self as unknown as Worker).postMessage(result);
};
