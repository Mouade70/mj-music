# Lyrics timing engine

## Research
- **WhisperX**: Whisper + wav2vec2 CTC forced alignment, word timestamps.
  Needs GPU-class server + model weights per language. Not free in a
  PWA/Vercel function.
- **Montreal Forced Aligner**: Kaldi GMM-HMM + pronunciation dictionary,
  most accurate, MIT code. Native binary + acoustic models; server only.
- **aeneas**: TTS synthesis + MFCC DTW. AGPL, unmaintained since 2020,
  designed for audiobooks, not singing over music.
- **LRCLIB**: line timestamps only (word sync rarely present); tags can
  sit off the actual vocal onset and masters differ by seconds.

## Implemented (on-device, free)
`src/engine/align.ts` + Web Worker:
1. Fetch the 96kbps stream variant, decode with WebAudio (22.05kHz).
2. 25ms-hop FFT frames: vocal-band (300–3400Hz) energy of the stereo
   centre channel, spectral-flux novelty, centre-vs-side ratio.
3. Global calibration search: offset ±2.5s × scale, scoring onset
   novelty at line starts + vocal activity inside lines.
4. DTW/dynamic-programming local warp per line (±0.8s, monotonic,
   smoothness penalty), then per-word starts inside each line (±0.45s).
5. Flux-peak bias −150ms (peaks lag soft vocal attacks); perceptual
   lead 550ms unaligned / 450ms aligned (output/Bluetooth latency).
6. Calibration cached per track in localStorage; low confidence keeps
   LRCLIB timings untouched.

## Measured
Synthetic ground truth (known onsets, LRCLIB shifted):
- +1.2s late → line MAE 1.200s → 0.200s
- −0.8s early → line MAE 0.200s, word MAE 0.054s

Real songs (Saavn 96kbps stream vs LRCLIB, analysis ~0.4–0.6s):
Believer offset +0.18 conf .43 · Shape of You +0.45 conf .31 ·
Perfect +0.20 conf .43 · Thank You +0.43 conf .48 ·
Blinding Lights +0.10 conf .45. Mean |shift| 0.12–0.43s.

Honest limit: onset snapping is not phoneme forced alignment; it cannot
fix wrong lyrics or separate backing vocals. True WhisperX/MFA needs a
server with models — not free on Vercel.
