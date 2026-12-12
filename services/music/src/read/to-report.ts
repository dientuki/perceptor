import type { YoutubePlaylistEntryInput, YoutubePlaylistReadInput } from '../api/music-reports';

export type ReadItem = {
  videoId: string | null;
  title: string;
  musicArtists: string[];
  channels: string[];
  durationSeconds: number | null;
};

export type PlaylistReadResult = {
  youtubePlaylistId: string;
  title: string;
  ownerName: string | null;
  coverUrl: string | null;
  albumTitle: string | null;
  albumArtist: string | null;
  albumPage: boolean;
  items: ReadItem[];
  hasMore: boolean;
};

function toEntry(item: ReadItem, position: number, albumPage: boolean, albumArtist: string | null): YoutubePlaylistEntryInput {
  const durationMs =
    item.durationSeconds !== null && Number.isFinite(item.durationSeconds) ? Math.round(item.durationSeconds * 1000) : null;
  const names = item.musicArtists.length > 0 ? item.musicArtists : item.channels;
  if (item.musicArtists.length > 0) {
    return { position, videoId: item.videoId ?? '', title: item.title, artistLine: names.join(', '), artistIsMusicArtist: true, durationMs };
  }
  if (albumPage && item.videoId !== null && albumArtist !== null) {
    return { position, videoId: item.videoId, title: item.title, artistLine: albumArtist, artistIsMusicArtist: true, durationMs };
  }
  return { position, videoId: item.videoId ?? '', title: item.title, artistLine: names.join(', '), artistIsMusicArtist: false, durationMs };
}

// Spec 161, REQ-3 REQ-10 REQ-17
export function toReport(result: PlaylistReadResult, maxEntries: number): YoutubePlaylistReadInput {
  const kept = result.items.slice(0, maxEntries);
  const report: YoutubePlaylistReadInput = {
    youtubePlaylistId: result.youtubePlaylistId,
    title: result.title,
    ownerName: result.ownerName,
    coverUrl: result.coverUrl,
    entries: kept.map((item, index) => toEntry(item, index + 1, result.albumPage, result.albumArtist)),
    truncated: result.items.length > maxEntries || result.hasMore,
  };
  if (result.albumTitle !== null) report.albumTitle = result.albumTitle;
  if (result.albumArtist !== null) report.albumArtist = result.albumArtist;
  return report;
}
