// TuneMyMusic integration — real, official, free route.
//
// Research (2026-12-28, official sources):
// - TuneMyMusic has a public REST API (POST /v2/api/share-music) but
//   "API keys are included with Premium" — paid, 401 without a key.
//   https://www.tunemymusic.com/developers/api
// - TuneMyMusic also publishes a free remote MCP server, no account:
//   https://api.tunemymusic.com/v2/mcp  (tool: create_playlist_link)
//   https://www.tunemymusic.com/mcp
//   Verified live: initialize + tools/list + tools/call returned a real
//   https://www.tunemymusic.com/share/… link; CORS reflects our origin.
// So MJ Music sends a playlist to that official endpoint and gets back a
// share page anyone can open to add the songs to Spotify, Apple Music,
// YouTube Music, Deezer, TIDAL and 20+ services. No key, no passwords.

import type { Track } from '../types';

const MCP_URL = 'https://api.tunemymusic.com/v2/mcp';

export const TUNEMYMUSIC_HOME = 'https://www.tunemymusic.com/';

interface McpResponse {
  result?: {
    structuredContent?: { shareUrl?: string };
    content?: { type: string; text?: string }[];
    isError?: boolean;
  };
  error?: { message?: string };
}

/** Create a TuneMyMusic share page for a playlist. Returns the share URL. */
export async function createTuneMyMusicLink(name: string, tracks: Track[]): Promise<string> {
  const list = tracks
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
  if (!list.length) throw new Error('empty');

  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'create_playlist_link',
        arguments: { playlists: [{ name: name || 'MJ Music', tracks: list }] },
      },
    }),
  });
  if (!res.ok) throw new Error(`TuneMyMusic ${res.status}`);
  const data = (await res.json()) as McpResponse;
  const url = data.result?.structuredContent?.shareUrl
    || data.result?.content?.map((c) => c.text || '').join(' ').match(/https:\/\/www\.tunemymusic\.com\/share\/\S+/)?.[0];
  if (!url || data.result?.isError) throw new Error(data.error?.message || 'TuneMyMusic');
  return url;
}

/** Send favorites as liked songs (MCP liked_songs). Returns share URL. */
export async function createTuneMyMusicLiked(tracks: Track[]): Promise<string> {
  const list = tracks.filter((t) => t.title.trim() && t.artist.trim()).slice(0, 500)
    .map((t) => ({ name: t.title, artist: t.artist, ...(t.album ? { album: t.album } : {}) }));
  if (!list.length) throw new Error('empty');
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'create_playlist_link', arguments: { liked_songs: list } } }),
  });
  if (!res.ok) throw new Error(`TuneMyMusic ${res.status}`);
  const data = (await res.json()) as McpResponse;
  const url = data.result?.structuredContent?.shareUrl
    || data.result?.content?.map((c) => c.text || '').join(' ').match(/https:\/\/www\.tunemymusic\.com\/share\/\S+/)?.[0];
  if (!url || data.result?.isError) throw new Error(data.error?.message || 'TuneMyMusic');
  return url;
}
