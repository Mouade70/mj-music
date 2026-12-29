import { alignLines, analyzePcm, PcmFeatureStream } from './align';
import type { LyricLine } from './lyrics';

// Streaming protocol: start -> chunk* (each acked, so the main
// thread never queues the whole song) -> finish. Only per-frame
// features accumulate here; PCM chunks are consumed and dropped.
let stream: PcmFeatureStream | null = null;
let pendingLines: LyricLine[] = [];

self.onmessage = (e: MessageEvent<{
  type?: string;
  channels?: Float32Array[]; sampleRate?: number; lines?: LyricLine[];
  left?: Float32Array; right?: Float32Array;
}>) => {
  const msg = e.data;
  if (msg.type === 'start') {
    stream = new PcmFeatureStream(msg.sampleRate || 11025);
    pendingLines = msg.lines || [];
    return;
  }
  if (msg.type === 'chunk') {
    if (stream && msg.left) stream.push(msg.left, msg.right || msg.left);
    (self as unknown as Worker).postMessage({ type: 'ack' });
    return;
  }
  if (msg.type === 'finish') {
    const result = stream
      ? alignLines(pendingLines, stream.finish())
      : null;
    stream = null;
    (self as unknown as Worker).postMessage(result);
    return;
  }
  // Legacy single-message form.
  const { channels, sampleRate, lines } = msg;
  if (channels && sampleRate && lines) {
    (self as unknown as Worker).postMessage(alignLines(lines, analyzePcm(channels, sampleRate)));
  }
};
