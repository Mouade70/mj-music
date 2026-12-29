// TuneMyMusic integration — exactly the official free connection method.
//
// Official surfaces (read 2026-12-28):
// 1. REST API — POST https://api.tunemymusic.com/v2/api/share-music,
//    Bearer key, "API keys are included with Premium" (paid; 401 no key).
//    Payload: {playlists:[{playlist_name, tracks:[{name,artist,isrc}]}]}
//    → {success, data:{shareLink, shareId}}.
//    https://www.tunemymusic.com/developers/api
// 2. MCP server — https://api.tunemymusic.com/v2/mcp, free, no account.
//    https://www.tunemymusic.com/mcp
//    tools/list (verified live) exposes exactly two tools:
//    - create_playlist_link (noauth): arguments
//      {playlists:[{name, tracks:[{name, artist, album?, isrc?}]}],
//       liked_songs:[{name, artist, album?, isrc?}],
//       albums:[{name, artist, upc?}], artists:[{name}],
//       description?, conversation_ref?}
//      → structuredContent {shareUrl, conversation_ref}.
//      Tool description: "Give the returned link to the user and tell
//      them to open it and choose their streaming service."
//    - get_my_account (OAuth account.read — plan/billing only).
// So the official method IS: create share link → user opens it →
// chooses destination service on TuneMyMusic's page. There is no
// destination parameter and no callback in either official surface;
// destination selection happens on their page by design.
// MJ follows the MCP contract precisely: initialize handshake,
// notifications/initialized, then tools/call, storing and passing
// back conversation_ref as the schema instructs.

import type { Track } from '../types';
import { fetchWithTimeout } from './timeout';

const MCP_URL = 'https://api.tunemymusic.com/v2/mcp';
const REF_KEY = 'mj-tmm-conversation-ref';

export const TUNEMYMUSIC_HOME = 'https://www.tunemymusic.com/';

interface McpResponse {
  result?: {
    structuredContent?: { shareUrl?: string; conversation_ref?: string };
    content?: { type: string; text?: string }[];
    isError?: boolean;
  };
  error?: { message?: string };
}

function toSongs(tracks: Track[]) {
  return tracks
    .filter((t) => t.title.trim() && t.artist.trim())
    .slice(0, 500)
    .map((t) => {
      const isrc = (t as Track & { isrc?: string }).isrc;
      return {
        name: t.title,
        artist: t.artist,
        ...(t.album ? { album: t.album } : {}),
        ...(isrc ? { isrc } : {}),
      };
    });
}

async function mcpCall(args: Record<string, unknown>): Promise<string> {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  // Official MCP handshake (best effort — server also accepts direct calls).
  try {
    await fetchWithTimeout(MCP_URL, {
      method: 'POST', headers,
      body: JSON.stringify({
        jsonrpc: '2.0', id: 0, method: 'initialize',
        params: {
          protocolVersion: '2025-03-26', capabilities: {},
          clientInfo: { name: 'MJ Music', version: '1.0' },
        },
      }),
    }, 10_000);
    await fetchWithTimeout(MCP_URL, {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
  } catch { /* handshake is best effort */ }

  const ref = (() => { try { return localStorage.getItem(REF_KEY); } catch { return null; } })();
  const res = await fetchWithTimeout(MCP_URL, {
    method: 'POST', headers,
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'create_playlist_link',
        arguments: { ...args, ...(ref ? { conversation_ref: ref } : {}) },
      },
    }),
  });
  if (!res.ok) throw new Error(`TuneMyMusic ${res.status}`);
  const data = (await res.json()) as McpResponse;
  const url = data.result?.structuredContent?.shareUrl
    || data.result?.content?.map((c) => c.text || '').join(' ').match(/https:\/\/www\.tunemymusic\.com\/share\/\S+/)?.[0];
  if (!url || data.result?.isError) throw new Error(data.error?.message || 'TuneMyMusic');
  const newRef = data.result?.structuredContent?.conversation_ref;
  if (newRef) { try { localStorage.setItem(REF_KEY, newRef); } catch { /* private mode */ } }
  return url;
}

/** Create a TuneMyMusic share page for a playlist. Returns the share URL. */
export async function createTuneMyMusicLink(name: string, tracks: Track[]): Promise<string> {
  const list = toSongs(tracks);
  if (!list.length) throw new Error('empty');
  return mcpCall({
    playlists: [{ name: name || 'MJ Music', tracks: list }],
    description: 'Created with MJ Music',
  });
}

/** Send favorites as liked songs (MCP liked_songs). Returns share URL. */
export async function createTuneMyMusicLiked(tracks: Track[]): Promise<string> {
  const list = toSongs(tracks);
  if (!list.length) throw new Error('empty');
  return mcpCall({ liked_songs: list, description: 'Liked songs from MJ Music' });
}
