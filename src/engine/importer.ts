// Playlist import: turn exports from other services into { name, items }.
//
// File parsers (CSV / JSON / Apple Music XML / Google Takeout) run fully
// locally. Link fetchers read public Spotify / Deezer / Apple Music /
// YouTube Music playlists through our own /api/import serverless function
// (the services block direct browser reads with CORS), never ask for a
// password, and fall back to direct reads / export files when needed.

import { decode } from '../types';
import { fetchWithTimeout } from './timeout';
import { apiBase } from '../native';

export interface ImportItem {
  title: string;
  artist: string;
  album?: string;
  isrc?: string;
  duration?: number;
}

export interface ImportedList {
  name: string;
  items: ImportItem[];
}

/** Alias matching the generic name used elsewhere. */
export type ImportedPlaylist = ImportedList;

/* ---------------- shared helpers ---------------- */

function clean(s: unknown): string {
  return typeof s === 'string' ? decode(s).replace(/\s+/g, ' ').trim() : '';
}

function toItem(title: unknown, artist: unknown, album?: unknown): ImportItem | null {
  const t = clean(title);
  if (!t) return null;
  const item: ImportItem = { title: t, artist: clean(artist) || 'Unknown artist' };
  const a = clean(album);
  if (a) item.album = a;
  return item;
}

/** "Artist - Title" / "Title - Artist" single-field rows (YouTube style). */
function splitDash(field: string): ImportItem | null {
  const parts = field.split(/\s+[-–—]\s+/);
  if (parts.length < 2) return toItem(field, '');
  return toItem(parts.slice(1).join(' - '), parts[0]);
}

/** Reject empty / non-text input with a clear message instead of crashing. */
function requireText(text: unknown, source: string): string {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error(`This ${source} is empty. Check the file and try again.`);
  }
  return text;
}

function finish(name: string, items: (ImportItem | null)[], source: string): ImportedList {
  const list = items.filter((i): i is ImportItem => !!i);
  if (!list.length) throw new Error(`No songs found in this ${source}. Check the file and try again.`);
  return { name: clean(name) || 'Imported playlist', items: list };
}

/* ---------------- CSV core ---------------- */

/** Minimal RFC-4180 CSV reader: quotes, escaped quotes, CRLF, , ; or tab. */
function parseCsvRows(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const delim = ['\t', ';', ','].sort(
    (a, b) => firstLine.split(b).length - firstLine.split(a).length,
  )[0];

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (quoted) {
    // Truncated export: the rest of the file was swallowed into one cell.
    // Fail clearly rather than importing a single garbled "song".
    throw new Error('This CSV file looks truncated (a quoted field is never closed). Re-export it and try again.');
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

const TITLE_KEYS = ['title', 'track name', 'track', 'song', 'song title', 'name', 'video title'];
const ARTIST_KEYS = ['artist', 'artists', 'artist name', 'artist name(s)', 'album artist', 'creator', 'channel', 'channel name', 'uploader'];
const ALBUM_KEYS = ['album', 'album name', 'collection', 'release'];

function headerIndex(header: string[], keys: string[]): number {
  const norm = header.map((h) => h.trim().toLowerCase());
  for (const k of keys) {
    const i = norm.indexOf(k);
    if (i >= 0) return i;
  }
  return -1;
}

function rowsToItems(rows: string[][], opts: { stripTopic?: boolean } = {}): ImportItem[] {
  if (!rows.length) return [];
  // Find a header row within the first 10 rows (exports often prepend metadata).
  let headerAt = -1;
  let ti = -1, ai = -1, ali = -1;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const t = headerIndex(rows[i], TITLE_KEYS);
    const a = headerIndex(rows[i], ARTIST_KEYS);
    if (t >= 0 && (a >= 0 || rows[i].length > 1)) {
      headerAt = i; ti = t; ai = a; ali = headerIndex(rows[i], ALBUM_KEYS);
      break;
    }
  }

  const items: ImportItem[] = [];
  if (headerAt >= 0) {
    for (const r of rows.slice(headerAt + 1)) {
      let artist = ai >= 0 ? r[ai] : '';
      if (opts.stripTopic) artist = (artist || '').replace(/\s*-\s*Topic$/i, '');
      const item = ai >= 0 || ali >= 0
        ? toItem(r[ti], artist, ali >= 0 ? r[ali] : undefined)
        : splitDash(r[ti] || '');
      if (item) items.push(item);
    }
    return items;
  }

  // Headerless: assume Title, Artist, Album — or one "Artist - Title" column.
  for (const r of rows) {
    const item = r.length >= 2 ? toItem(r[0], r[1], r[2]) : splitDash(r[0] || '');
    if (item) items.push(item);
  }
  return items;
}

/**
 * Parse a playlist CSV (Exportify, TuneMyMusic, Soundiiz, manual spreadsheets…).
 * Recognises Title/Track Name, Artist/Artist Name(s) and Album columns in any
 * order; headerless files are read as Title, Artist, Album.
 */
export function parseCSV(text: string, name = 'Imported playlist'): ImportedList {
  return finish(name, rowsToItems(parseCsvRows(requireText(text, 'CSV file'))), 'CSV file');
}

/**
 * Parse a Google Takeout music CSV (YouTube Music library/uploads metadata).
 * Channel names like "Artist - Topic" are cleaned to the artist name.
 * Takeout *playlist* CSVs contain only video IDs — those throw, because
 * there is no title/artist in the file to match against.
 */
export function parseTakeoutCSV(text: string, name = 'YouTube Music import'): ImportedList {
  const rows = parseCsvRows(requireText(text, 'Takeout CSV file'));
  const header = (rows[0] || []).map((h) => h.trim().toLowerCase());
  if (header.includes('video id') && headerIndex(rows[0], TITLE_KEYS) < 0) {
    throw new Error(
      'This Takeout playlist file only contains video IDs, no song titles. ' +
      'Export the playlist with titles instead (e.g. via TuneMyMusic or Soundiiz as CSV), then import that file.',
    );
  }
  // Some Takeout files put the playlist name alone on the first row.
  let listName = name;
  let body = rows;
  if (rows.length > 1 && rows[0].length === 1 && headerIndex(rows[1], TITLE_KEYS) >= 0) {
    listName = rows[0][0];
    body = rows.slice(1);
  }
  return finish(listName, rowsToItems(body, { stripTopic: true }), 'Takeout CSV file');
}

/* ---------------- JSON ---------------- */

/* eslint-disable @typescript-eslint/no-explicit-any */
function jsonItem(raw: any): ImportItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw.track && typeof raw.track === 'object' ? raw.track : raw; // Spotify playlist item
  const title = r.title ?? r.name ?? r.trackName ?? r.song;
  let artist = r.artist ?? r.artistName ?? r.artists ?? r.creator ?? r.channel;
  if (Array.isArray(artist)) {
    artist = artist.map((a: any) => (typeof a === 'string' ? a : a?.name)).filter(Boolean).join(', ');
  } else if (artist && typeof artist === 'object') artist = artist.name;
  let album = r.album ?? r.albumName ?? r.collection;
  if (album && typeof album === 'object') album = album.name ?? album.title;
  if (typeof title === 'string' && !artist && /\s[-–—]\s/.test(title)) return splitDash(title);
  return toItem(title, artist, album);
}

function jsonItems(raw: any): ImportItem[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw?.tracks?.items ?? raw?.tracks ?? raw?.items ?? raw?.songs ?? raw?.playlist?.tracks ?? [];
  return (Array.isArray(arr) ? arr : []).map(jsonItem).filter((i): i is ImportItem => !!i);
}

/**
 * Parse a playlist JSON export: a bare array of {title, artist, album?},
 * { name, tracks: [...] }, or Spotify API shape
 * { name, tracks: { items: [{ track: { name, artists, album } }] } }.
 */
export function parseJSON(text: string, name = 'Imported playlist'): ImportedList {
  let data: any;
  try {
    data = JSON.parse(requireText(text, 'JSON file').replace(/^\uFEFF/, ''));
  } catch (e) {
    if (e instanceof Error && /is empty/.test(e.message)) throw e;
    throw new Error('This file is not valid JSON.');
  }
  if (!data || typeof data !== 'object') {
    throw new Error('No songs found in this JSON file. Check the file and try again.');
  }
  if (Array.isArray(data?.playlists) && data.playlists.length) {
    if (data.playlists.length === 1) return parseJSON(JSON.stringify(data.playlists[0]), name);
    const items = data.playlists.flatMap((p: any) => jsonItems(p));
    return finish(name, items, 'JSON file');
  }
  const listName = clean(data?.name ?? data?.title ?? data?.playlist?.name) || name;
  return finish(listName, jsonItems(data), 'JSON file');
}

/* ---------------- Apple Music / iTunes XML (plist) ---------------- */

/** Tiny plist reader: dict / array / string / integer / real / bool / date. */
function parsePlist(xml: string): any {
  const tokens = xml.match(/<(\/?)(dict|array|key|string|integer|real|true|false|date|data)\s*\/?>|[^<]+/g) || [];
  let pos = 0;
  const decodeEntities = (s: string) =>
    s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
        const cp = parseInt(h, 16);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);/g, (_, n) => {
        const cp = Number(n);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&amp;/g, '&');

  function readText(): string {
    let out = '';
    while (pos < tokens.length && !tokens[pos].startsWith('<')) out += tokens[pos++];
    return decodeEntities(out);
  }
  function readValue(depth = 0): any {
    if (depth > 64) throw new Error('This Apple Music XML file is malformed (nested too deeply).');
    while (pos < tokens.length) {
      const tok = tokens[pos++];
      if (tok === '<dict>') {
        const obj: Record<string, any> = {};
        while (pos < tokens.length && tokens[pos] !== '</dict>') {
          if (tokens[pos++] !== '<key>') continue;
          const key = readText();
          pos++; // </key>
          obj[key] = readValue(depth + 1);
        }
        pos++; // </dict>
        return obj;
      }
      if (tok === '<array>') {
        const arr: any[] = [];
        while (pos < tokens.length && tokens[pos] !== '</array>') arr.push(readValue(depth + 1));
        pos++; // </array>
        return arr;
      }
      if (tok === '<string>') { const v = readText(); pos++; return v; }
      if (tok === '<integer>' || tok === '<real>') { const v = Number(readText()); pos++; return v; }
      if (tok === '<true/>' || tok === '<true />') return true;
      if (tok === '<false/>' || tok === '<false />') return false;
      if (tok === '<date>' || tok === '<data>') { const v = readText(); pos++; return v; }
      // Anything else (plist wrapper, whitespace) — keep scanning.
    }
    return undefined;
  }
  return readValue();
}

/**
 * Parse an Apple Music / iTunes library XML export (File → Library → Export
 * Library, or a single exported playlist). When the file contains playlists,
 * the largest real playlist is imported in playlist order; otherwise the
 * whole track library. Videos/podcasts are skipped.
 */
export function parseAppleXML(text: string, name = 'Apple Music import'): ImportedList {
  requireText(text, 'Apple Music XML file');
  if (!/<plist|<dict>/.test(text)) throw new Error('This does not look like an Apple Music XML export.');
  const root = parsePlist(text);
  const tracks: Record<string, any> = root?.Tracks ?? {};
  const byId = (id: unknown) => tracks[String(id)];

  const toAppleItem = (t: any): ImportItem | null => {
    if (!t?.Name) return null;
    if (/video|podcast/i.test(String(t.Kind || '')) || t.Podcast) return null;
    return toItem(t.Name, t.Artist || t['Album Artist'], t.Album);
  };

  const playlists: any[] = Array.isArray(root?.Playlists) ? root.Playlists : [];
  const real = playlists
    .filter((p) => Array.isArray(p?.['Playlist Items']) && p['Playlist Items'].length)
    .filter((p) => !/^(library|music|downloaded|purchased)$/i.test(clean(p.Name)))
    .sort((a, b) => b['Playlist Items'].length - a['Playlist Items'].length);

  if (real.length) {
    const p = real[0];
    const items = p['Playlist Items'].map((ref: any) => toAppleItem(byId(ref?.['Track ID'])));
    return finish(clean(p.Name) || name, items, 'Apple Music XML file');
  }
  return finish(name, Object.values(tracks).map(toAppleItem), 'Apple Music XML file');
}

/* ---------------- link import via /api/import ---------------- */

/**
 * Read a public playlist/album/track link through the same-origin
 * /api/import function (api/import.js). Throws with the server's message
 * when the service refuses; throws a plain TypeError when the function
 * itself is unreachable (e.g. plain `vite dev` without Vercel), so callers
 * can fall back to direct browser reads.
 */
export async function fetchViaImportApi(url: string): Promise<ImportedList> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${apiBase()}/api/import?url=${encodeURIComponent(url.trim())}`, {}, 45_000);
  } catch {
    throw new TypeError('import api unreachable');
  }
  const isJson = (res.headers.get('content-type') || '').includes('json');
  if (!isJson) throw new TypeError('import api unreachable');
  const json: any = await res.json().catch(() => null);
  if (!res.ok || !json || !Array.isArray(json.items)) {
    throw new Error(clean(json?.error) || 'That playlist could not be read. Export it as CSV/JSON and import the file instead.');
  }
  return finish(json.name, json.items.map((i: any) => toItem(i?.title, i?.artist, i?.album)), 'playlist');
}

/** Any supported link: Spotify, Deezer, Apple Music, YouTube (Music). */
export async function fetchPlaylistFromUrl(url: string): Promise<ImportedList> {
  const u = url.trim();
  try {
    return await fetchViaImportApi(u);
  } catch (e) {
    // Server answered with a real error (private/unsupported): surface it,
    // except Deezer/Spotify where a direct browser read is worth one try.
    const apiDown = e instanceof TypeError;
    if (/deezer\.com/i.test(u)) {
      try { return await fetchDeezerPlaylistDirect(u); } catch { if (!apiDown) throw e; throw new Error('Deezer playlist could not be read. Export it as CSV/JSON and import the file instead.'); }
    }
    if (/spotify\.com|^spotify:/i.test(u)) {
      try { return await fetchSpotifyPlaylistDirect(u); } catch { if (!apiDown) throw e; throw new Error('Spotify playlist could not be read. Export it as CSV (Exportify) and import the file instead.'); }
    }
    if (apiDown) {
      throw new Error('Link import needs the deployed app (the import service is unreachable here). Export the playlist as CSV/JSON and import the file instead.');
    }
    throw e;
  }
}

/** Apple Music playlist/album/song link (via /api/import). */
export async function fetchApplePlaylist(url: string): Promise<ImportedList> {
  return fetchPlaylistFromUrl(url);
}

/** YouTube / YouTube Music playlist link (via /api/import). */
export async function fetchYouTubePlaylist(url: string): Promise<ImportedList> {
  return fetchPlaylistFromUrl(url);
}

/* ---------------- Deezer link ---------------- */

/**
 * Direct browser read of a public Deezer playlist via api.deezer.com —
 * only a fallback when /api/import is unreachable, since Deezer does not
 * reliably send CORS headers. No password is ever asked for.
 */
export async function fetchDeezerPlaylist(url: string): Promise<ImportedList> {
  return fetchPlaylistFromUrl(url);
}

async function fetchDeezerPlaylistDirect(url: string): Promise<ImportedList> {
  const id = url.match(/playlist\/(\d+)/)?.[1] || (/^\d+$/.test(url.trim()) ? url.trim() : '');
  if (!id) throw new Error('That does not look like a Deezer playlist link.');

  let next: string | null = `https://api.deezer.com/playlist/${id}`;
  let name = 'Deezer playlist';
  const items: ImportItem[] = [];
  try {
    while (next) {
      const res = await fetchWithTimeout(next, {}, 15_000);
      if (!res.ok) throw new Error(`Deezer answered HTTP ${res.status}. The playlist may be private.`);
      const json: any = await res.json();
      if (json?.error) {
        throw new Error('Deezer could not read that playlist (it may be private). Export it as CSV/JSON and import the file instead.');
      }
      if (json?.title) name = json.title;
      const page = json?.tracks?.data ?? json?.data ?? [];
      for (const t of page) {
        const item = toItem(t?.title, t?.artist?.name, t?.album?.title);
        if (item) items.push(item);
      }
      next = json?.tracks?.next ?? null;
    }
  } catch (e) {
    if (e instanceof TypeError) {
      // fetch TypeError in a browser almost always means CORS / network block.
      throw new Error(
        'Deezer blocked the browser request (CORS). Export the playlist as CSV or JSON ' +
        '(e.g. via TuneMyMusic or Soundiiz) and import that file instead — no password needed.',
      );
    }
    throw e;
  }
  return finish(name, items, 'Deezer playlist');
}

/* ---------------- Spotify link ---------------- */

/** Recursively find a trackList array inside Spotify's embed page JSON. */
function findTrackList(node: any, depth = 0): any[] | null {
  if (!node || typeof node !== 'object' || depth > 12) return null;
  if (Array.isArray(node.trackList) && node.trackList.length) return node.trackList;
  for (const v of Object.values(node)) {
    const hit = findTrackList(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

/**
 * Direct browser read of a public Spotify playlist via its oEmbed/embed
 * pages — only a fallback when /api/import is unreachable, since Spotify
 * blocks this from browsers (CORS). No login, no password.
 */
export async function fetchSpotifyPlaylist(url: string): Promise<ImportedList> {
  return fetchPlaylistFromUrl(url);
}

async function fetchSpotifyPlaylistDirect(url: string): Promise<ImportedList> {
  const id = url.match(/playlist[/:]([A-Za-z0-9]+)/)?.[1];
  if (!id) throw new Error('That does not look like a Spotify playlist link.');
  const exportNeeded = new Error(
    'Spotify blocked reading that playlist from the browser — export file needed. ' +
    'Export it as CSV with Exportify (exportify.net) or TuneMyMusic/Soundiiz, then import the file. ' +
    'No Spotify password is needed here.',
  );

  let name = 'Spotify playlist';
  try {
    const oembed = await fetchWithTimeout(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/playlist/${id}`)}`,
      {}, 10_000,
    );
    if (oembed.ok) {
      const json: any = await oembed.json();
      if (json?.title) name = json.title;
    }
  } catch { /* name is optional; the embed read below decides success */ }

  let html: string;
  try {
    const res = await fetchWithTimeout(`https://open.spotify.com/embed/playlist/${id}`, {}, 15_000);
    if (!res.ok) throw exportNeeded;
    html = await res.text();
  } catch (e) {
    throw e === exportNeeded ? e : exportNeeded;
  }

  const nextData = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!nextData) throw exportNeeded;
  let trackList: any[] | null = null;
  try {
    trackList = findTrackList(JSON.parse(nextData));
  } catch { /* fall through to exportNeeded */ }
  if (!trackList?.length) throw exportNeeded;

  const items = trackList.map((t: any) =>
    toItem(t?.title ?? t?.name, t?.subtitle ?? t?.artists?.map?.((a: any) => a?.name).join(', ')),
  );
  return finish(name, items, 'Spotify playlist');
}

/* ---------------- detect & parse ---------------- */

/**
 * Detect the format from filename + content and parse it.
 * .xml/plist -> Apple, .json/{…} -> JSON, Takeout/YouTube CSV -> Takeout,
 * everything else -> CSV. The playlist name defaults to the file name.
 */
export function detectAndParse(filename: string, text: string): ImportedList {
  requireText(text, 'file');
  const base = (typeof filename === 'string' ? filename : '').split(/[\\/]/).pop() || 'Imported playlist';
  const name = base.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Imported playlist';
  const ext = (base.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  const head = text.replace(/^\uFEFF/, '').trimStart();

  if (ext === 'xml' || head.startsWith('<?xml') || head.includes('<plist')) {
    return parseAppleXML(text, name);
  }
  if (ext === 'json' || head.startsWith('{') || head.startsWith('[')) {
    return parseJSON(text, name);
  }
  if (ext === 'm3u' || ext === 'm3u8' || head.startsWith('#EXTM3U')) {
    return parseM3U(text, name);
  }
  if (ext === 'txt' && !head.includes(',')) {
    return finish(name, head.split(/\r?\n/).map((l) => splitDash(l.trim())), 'text file');
  }
  if (/takeout|youtube/i.test(base)) return parseTakeoutCSV(text, name);
  return parseCSV(text, name);
}

/** M3U/M3U8 (SongMirror, Jellyfin, local players): #EXTINF carries
 *  duration + "Artist - Title"; #EXTISRC preserves recording identity. */
export function parseM3U(text: string, name = 'Imported playlist'): ImportedList {
  requireText(text, 'M3U file');
  const items: ImportItem[] = [];
  let pending: ImportItem | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF:')) {
      const m = line.match(/^#EXTINF:(-?\d+)[^,]*,(.*)$/);
      pending = m ? splitDash(m[2]) : null;
      if (pending && m && Number(m[1]) > 0) pending.duration = Number(m[1]);
    } else if (line.startsWith('#EXTISRC:') && pending) {
      pending.isrc = line.slice(9).trim();
    } else if (line && !line.startsWith('#')) {
      if (pending) { items.push(pending); pending = null; }
      else { const it = splitDash(line.replace(/\.(mp3|m4a|flac|ogg|wav)$/i, '')); if (it) items.push(it); }
    }
  }
  if (pending) items.push(pending);
  return finish(name, items, 'M3U file');
}
