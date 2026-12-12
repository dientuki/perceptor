import { Innertube } from 'youtubei.js';
import { isBlockedRequestError } from '../download/classify-failure';
import { youtubePacer, type Pacer } from '../pacing';
import type { CandidateKind, SearchCandidate, TrackQuery } from './candidate';
import {
  normalizeTitle,
  plausibleRecord,
  sameArtist,
  scoreCandidate,
  scoreCandidates,
  shortAlbumName,
  trackArtists,
} from './score';

type Person = { name: string; channel_id?: string };

type ListItem = {
  id?: string;
  item_type?: string;
  title?: string;
  duration?: { seconds: number };
  artists?: Person[];
  authors?: Person[];
  author?: Person;
  album?: { name?: string } | null;
  thumbnail?: { contents?: { url: string; width: number }[] } | null;
};

let client: Promise<Innertube> | null = null;

// Spec 161, NFR-1
export function innertube(): Promise<Innertube> {
  client ??= Innertube.create({ retrieve_player: false }).catch((error: unknown) => {
    client = null;
    throw error;
  });
  return client;
}

function shelfItems(contents: unknown): ListItem[] {
  if (!Array.isArray(contents)) return [];
  const shelf = contents.find((node: { type?: string }) => node?.type === 'MusicShelf') as
    | { contents?: unknown }
    | undefined;
  return Array.isArray(shelf?.contents) ? (shelf.contents as ListItem[]) : [];
}

function people(item: ListItem): Person[] {
  if (item.artists?.length) return item.artists;
  if (item.authors?.length) return item.authors;
  return item.author ? [item.author] : [];
}

function largestThumbnail(item: ListItem): string | null {
  const thumbs = item.thumbnail?.contents ?? [];
  if (thumbs.length === 0) return null;
  return thumbs.reduce((best, t) => (t.width > best.width ? t : best)).url;
}

function toCandidate(item: ListItem, kind: CandidateKind): SearchCandidate | null {
  if (!item.id || !item.title) return null;
  const names = people(item).map((p) => p.name).filter(Boolean);
  return {
    videoId: item.id,
    title: item.title,
    channel: names.length > 0 ? names.join(', ') : null,
    durationMs: item.duration ? Math.round(item.duration.seconds * 1000) : null,
    kind,
    thumbnailUrl: largestThumbnail(item),
    album: kind === 'SONG' ? (item.album?.name ?? null) : null,
  };
}

function asciiPunctuation(value: string): string {
  return value
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...');
}

// Spec 139, REQ-16
export function askedArtist(track: TrackQuery): string {
  return trackArtists(track).length === 2 ? (track.trackArtistName as string) : track.artistName;
}

export function searchQuery(track: TrackQuery, artist: string = askedArtist(track)): string {
  return asciiPunctuation(`${artist} ${track.trackTitle}`);
}

export const ALBUM_CACHE_TTL_MS = 30 * 60_000;
const MAX_ALBUM_READS = 3;

type Album = { title: string; artist: string | null; tracks: ListItem[]; thumbnailUrl: string | null };

type Cache<T> = Map<string, { expiresAt: number; value: T }>;

const albumSearches: Cache<ListItem[]> = new Map();
const albums: Cache<Album> = new Map();

async function cached<T>(cache: Cache<T>, key: string, load: () => Promise<T>): Promise<T> {
  for (const [stored, entry] of cache) if (entry.expiresAt <= Date.now()) cache.delete(stored);
  const hit = cache.get(key);
  if (hit) return hit.value;
  const value = await load();
  cache.set(key, { expiresAt: Date.now() + ALBUM_CACHE_TTL_MS, value });
  return value;
}

export function clearAlbumCache(): void {
  albumSearches.clear();
  albums.clear();
}

type AlbumHeader = {
  title?: { toString(): string };
  strapline_text_one?: { toString(): string };
  thumbnail?: ListItem['thumbnail'];
};

async function readAlbum(yt: Innertube, id: string): Promise<Album> {
  const page = await yt.music.getAlbum(id);
  const header = page.header as unknown as AlbumHeader | undefined;
  return {
    title: header?.title?.toString() ?? '',
    artist: header?.strapline_text_one?.toString() || null,
    tracks: Array.from(page.contents as unknown as Iterable<ListItem>),
    thumbnailUrl: largestThumbnail({ thumbnail: header?.thumbnail }),
  };
}

const VARIOUS_ARTISTS = /^various artists$/i;

// Spec 154, REQ-10
function filedUnder(track: TrackQuery, recordArtist: string): boolean {
  return track.compilation ? VARIOUS_ARTISTS.test(recordArtist.trim()) : sameArtist(track, recordArtist);
}

function albumCandidates(track: TrackQuery, album: Album): SearchCandidate[] {
  if (!album.artist || !filedUnder(track, album.artist)) return [];
  return album.tracks
    .filter((item) => item.item_type === 'song')
    .flatMap((item) => {
      const fallback = track.compilation ? [] : [{ name: album.artist as string }];
      const artists = people(item).length > 0 ? people(item) : fallback;
      const candidate = toCandidate({ ...item, artists, album: { name: album.title } }, 'SONG');
      return candidate ? [{ ...candidate, thumbnailUrl: candidate.thumbnailUrl ?? album.thumbnailUrl }] : [];
    })
    .filter((candidate) => scoreCandidate(track, candidate).passed);
}

// Spec 139, REQ-6a
async function searchAlbumTracks(
  yt: Innertube,
  track: TrackQuery,
  signal: AbortSignal | undefined,
  pacer: Pacer,
): Promise<SearchCandidate[]> {
  if (!track.albumTitle) return [];
  const record = shortAlbumName(track.albumTitle);
  const query = asciiPunctuation(track.compilation ? record : `${track.artistName} ${record}`);
  const results = await cached(albumSearches, query, async () =>
    shelfItems((await pacer.run(() => yt.music.search(query, { type: 'album' }), signal)).contents),
  );
  const plausible = results.filter(
    (item) =>
      item.item_type === 'album' &&
      item.id &&
      item.title &&
      plausibleRecord(track, item.title) &&
      (!item.author || filedUnder(track, item.author.name)),
  );
  for (const item of plausible.slice(0, MAX_ALBUM_READS)) {
    const id = item.id as string;
    const album = await cached(albums, id, () => pacer.run(() => readAlbum(yt, id), signal));
    const found = albumCandidates(track, album);
    if (found.length > 0) return found;
  }
  return [];
}

async function searchSongsAndVideos(
  yt: Innertube,
  query: string,
  artistChannels: Set<string>,
  signal: AbortSignal | undefined,
  pacer: Pacer,
): Promise<SearchCandidate[]> {
  const songs = shelfItems(
    (await pacer.run(() => yt.music.search(query, { type: 'song' }), signal)).contents,
  ).filter((item) => item.item_type === 'song');
  for (const person of songs.flatMap(people)) if (person.channel_id) artistChannels.add(person.channel_id);

  const videos = shelfItems(
    (await pacer.run(() => yt.music.search(query, { type: 'video' }), signal)).contents,
  ).filter((item) => item.item_type === 'video' || item.item_type === 'non_music_track');

  const candidates: SearchCandidate[] = [];
  const seen = new Set<string>();
  const add = (candidate: SearchCandidate | null) => {
    if (!candidate || seen.has(candidate.videoId)) return;
    seen.add(candidate.videoId);
    candidates.push(candidate);
  };
  for (const item of songs) add(toCandidate(item, 'SONG'));
  for (const item of videos) {
    const official =
      item.item_type === 'video' && people(item).some((p) => p.channel_id && artistChannels.has(p.channel_id));
    add(toCandidate(item, official ? 'VIDEO' : 'UPLOAD'));
  }
  return candidates;
}

// Spec 139, REQ-11 NFR-7
async function searchWithAlbum(
  yt: Innertube,
  track: TrackQuery,
  artistChannels: Set<string>,
  signal: AbortSignal | undefined,
  pacer: Pacer,
): Promise<SearchCandidate[]> {
  if (!track.albumTitle || normalizeTitle(track.albumTitle).full === normalizeTitle(track.trackTitle).full) return [];
  const query = asciiPunctuation(`${askedArtist(track)} ${track.trackTitle} ${shortAlbumName(track.albumTitle)}`);
  const found = await searchSongsAndVideos(yt, query, artistChannels, signal, pacer);
  return found.filter((candidate) => scoreCandidate(track, candidate).passed);
}

// Spec 139, REQ-6a REQ-11 NFR-7
async function withFallback(
  candidates: SearchCandidate[],
  name: string,
  lookup: () => Promise<SearchCandidate[]>,
  signal: AbortSignal | undefined,
): Promise<SearchCandidate[]> {
  try {
    const found = await lookup();
    const ids = new Set(found.map((candidate) => candidate.videoId));
    return [...candidates.filter((candidate) => !ids.has(candidate.videoId)), ...found];
  } catch (error) {
    if (signal?.aborted || isBlockedRequestError(error)) throw error;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[music] ${name} failed, keeping the earlier results: ${message}`);
    return candidates;
  }
}

// Spec 126, REQ-3 NFR-1
export async function searchYoutubeMusic(
  track: TrackQuery,
  signal?: AbortSignal,
  pacer: Pacer = youtubePacer,
): Promise<SearchCandidate[]> {
  const yt = await innertube();
  const artistChannels = new Set<string>();
  const searched = await searchSongsAndVideos(yt, searchQuery(track), artistChannels, signal, pacer);
  if (scoreCandidates(track, searched).chosen) return searched;

  // Spec 139, REQ-16 NFR-9
  const withAlbumArtist =
    trackArtists(track).length === 2
      ? await withFallback(
          searched,
          'album-artist search',
          () => searchSongsAndVideos(yt, searchQuery(track, track.artistName), artistChannels, signal, pacer),
          signal,
        )
      : searched;
  if (withAlbumArtist !== searched && scoreCandidates(track, withAlbumArtist).chosen) return withAlbumArtist;

  const withAlbumTracks = await withFallback(
    withAlbumArtist,
    'album lookup',
    () => searchAlbumTracks(yt, track, signal, pacer),
    signal,
  );
  if (scoreCandidates(track, withAlbumTracks).chosen) return withAlbumTracks;

  return withFallback(
    withAlbumTracks,
    'album-qualified search',
    () => searchWithAlbum(yt, track, artistChannels, signal, pacer),
    signal,
  );
}
