import { Innertube } from 'youtubei.js';
import { youtubePacer, type Pacer } from '../pacing';
import type { CandidateKind, SearchCandidate, TrackQuery } from './candidate';

export const RESULTS_PER_SEARCH = 6;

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

function innertube(): Promise<Innertube> {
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

export function searchQuery(track: TrackQuery): string {
  return `${track.artistName} ${track.trackTitle}`
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...');
}

// Spec 126, REQ-3 NFR-1
export async function searchYoutubeMusic(
  track: TrackQuery,
  signal?: AbortSignal,
  pacer: Pacer = youtubePacer,
): Promise<SearchCandidate[]> {
  const yt = await innertube();
  const query = searchQuery(track);

  const songs = shelfItems(
    (await pacer.run(() => yt.music.search(query, { type: 'song' }), signal)).contents,
  ).filter((item) => item.item_type === 'song');
  const artistChannels = new Set(
    songs.flatMap((item) => people(item).map((p) => p.channel_id)).filter(Boolean),
  );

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
  for (const item of songs.slice(0, RESULTS_PER_SEARCH)) add(toCandidate(item, 'SONG'));
  for (const item of videos.slice(0, RESULTS_PER_SEARCH)) {
    const official =
      item.item_type === 'video' && people(item).some((p) => p.channel_id && artistChannels.has(p.channel_id));
    add(toCandidate(item, official ? 'VIDEO' : 'UPLOAD'));
  }
  return candidates;
}
