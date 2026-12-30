# Rust engine — evaluated 2026-12-30, not adopted (yet)

Question: would rewriting the engine in Rust (WASM in the browser,
or a Rust server) fix wrong/slow playback and lyrics?

## Where the time actually goes

- Playback failures are network/identity problems, not CPU:
  YouTube bot-blocks datacenter IPs, stream URLs are IP-bound and
  walled after 1 MiB without a PO token. A Rust server on the same
  kind of IP hits the identical wall; Rust in WASM runs on the
  user's device, where the official embed/Invidious path already
  works from the user's IP.
- Search latency is round-trips to Saavn/iTunes/Deezer/YTM with
  deadlines — I/O bound. Rust does not shorten other people's APIs.
- Lyrics alignment already runs FFT/DTW in a Web Worker off the
  main thread; decode (`decodeAudioData`) is native browser code
  and dominates. A Rust/WASM FFT would save milliseconds inside a
  ~0.5 s job while adding a WASM download to every first visit —
  the opposite of the low-data goal.

## What was fixed instead (same day)

- White screen: there was no React error boundary; any render
  crash or stale lazy chunk unmounted the app to plain white.
- Lyrics clock read `audio.currentTime` even during embed
  playback (element paused at 0); now one interpolated clock for
  every rung, so word sync follows the actual song.
- Line-change font-size jump (30→34 px) reflowed the whole list
  every line; same size now, opacity/scale only, no blur filters.
- `scrollIntoView({behavior:'smooth'})` restarted per line and
  fought user scrolling; custom eased centring with a user hold.
- YouTube embed visibility flapped with buffering state and the
  large embed covered the lyrics; hysteresis + fade + small PiP
  while lyrics/queue are open.

## When Rust would earn its place

- A self-hosted playback resolver on a residential/own IP: then
  the language is irrelevant, the IP is the fix.
- On-device forced alignment (Whisper-class) in WASM/WebGPU if
  word timing must beat onset snapping — a model-size problem
  first, a language problem second.
