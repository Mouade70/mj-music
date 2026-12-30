// Official YouTube IFrame embed player — the one playback surface
// YouTube expressly permits third parties, and the only route that
// plays from the *user's* IP instead of a bot-blocked datacenter IP
// (see docs/LASTWAVE_ENGINE.md: InnerTube /player is LOGIN_REQUIRED
// from Vercel, ANDROID/IOS stream URLs hit the GVS 1 MiB wall without
// a PO token, and googlevideo URLs are IP-bound in sparams).
//
// Used as the last rung of the web playback ladder: when no direct
// stream (Saavn/Audius/YTM) can play a track that has a YouTube
// videoId, the official embed plays it — full song, in the browser,
// with ads/controls as YouTube serves them. The player stays VISIBLE
// (Now Playing shows it large; otherwise a small floating player) —
// hiding/obscuring it would violate the embed terms.
//
// Limits, honestly: no background/lock-screen playback guarantee, no
// EQ, no downloads, some videos disable embedding (error 101/150).

export interface YtEmbedEvents {
  onState: (state: 'playing' | 'paused' | 'ended' | 'buffering') => void;
  onError: (code: number) => void;
}

interface YtPlayer {
  loadVideoById: (id: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (s: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: { Player: new (el: string, opts: unknown) => YtPlayer; PlayerState: Record<string, number> };
    onYouTubeIframeAPIReady?: () => void;
  }
}

export const YT_EMBED_CONTAINER_ID = 'mj-yt-embed';

let apiPromise: Promise<void> | null = null;
function loadApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => { apiPromise = null; reject(new Error('iframe_api failed')); };
    document.head.appendChild(script);
    setTimeout(() => { if (!window.YT?.Player) { apiPromise = null; reject(new Error('iframe_api timeout')); } }, 10000);
  });
  return apiPromise;
}

let player: YtPlayer | null = null;
let playerReady: Promise<YtPlayer> | null = null;
let events: YtEmbedEvents | null = null;
let currentVideoId: string | null = null;

export function setYtEmbedEvents(e: YtEmbedEvents | null) { events = e; }
export const ytEmbedVideoId = () => currentVideoId;

async function ensurePlayer(): Promise<YtPlayer> {
  if (player) return player;
  if (playerReady) return playerReady;
  playerReady = (async () => {
    await loadApi();
    return new Promise<YtPlayer>((resolve, reject) => {
      const p = new window.YT!.Player(YT_EMBED_CONTAINER_ID, {
        width: '100%', height: '100%',
        playerVars: { autoplay: 0, controls: 1, rel: 0, playsinline: 1, origin: window.location.origin },
        events: {
          onReady: () => { player = p; resolve(p); },
          onStateChange: (e: { data: number }) => {
            const S = window.YT!.PlayerState;
            if (e.data === S.PLAYING) events?.onState('playing');
            else if (e.data === S.PAUSED) events?.onState('paused');
            else if (e.data === S.ENDED) events?.onState('ended');
            else if (e.data === S.BUFFERING) events?.onState('buffering');
          },
          onError: (e: { data: number }) => events?.onError(e.data),
        },
      });
      setTimeout(() => { if (!player) reject(new Error('embed player timeout')); }, 10000);
    });
  })();
  try { return await playerReady; }
  catch (e) { playerReady = null; throw e; }
}

/** Load + play a video in the official embed. Throws if the API or
 *  player cannot start; embed-disabled videos surface via onError. */
export async function ytEmbedPlay(videoId: string): Promise<void> {
  const p = await ensurePlayer();
  currentVideoId = videoId;
  p.loadVideoById(videoId);
  p.playVideo();
}
export function ytEmbedPause() { try { player?.pauseVideo(); } catch { /* gone */ } }
export function ytEmbedResume() { try { player?.playVideo(); } catch { /* gone */ } }
export function ytEmbedSeek(sec: number) { try { player?.seekTo(Math.max(0, sec), true); } catch { /* gone */ } }
export function ytEmbedStop() {
  currentVideoId = null;
  try { player?.stopVideo(); } catch { /* gone */ }
}
export function ytEmbedTime(): { position: number; duration: number } {
  try {
    return { position: player?.getCurrentTime() || 0, duration: player?.getDuration() || 0 };
  } catch { return { position: 0, duration: 0 }; }
}
