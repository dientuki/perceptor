import { SourceStatus } from '@prisma/client';
import { MESSAGES_EN } from '@/i18n/messages.en';
import { musicDownloadRowStatus } from '@/pipeline-status/music-status';
import { Download } from '@/downloads/entities/download.entity';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { MusicTrackDownload } from './entities/music-track-download.entity';

export type MusicDownloadRow = {
  id: number;
  trackId: number;
  status: SourceStatus;
  progress: number;
  errorKey: string | null;
  retryable: boolean;
  discardedAt: Date | null;
  convertedAt: Date | null;
  filedAt: Date | null;
};

export type MusicTrackRow = { id: number; discNumber: number; position: number; title: string };

export type MusicSourceView = {
  source: { id: number; errorKey: string | null };
  album: { id: number; title: string; status: string };
  artistName: string;
  tracks: MusicTrackRow[];
  rows: MusicDownloadRow[];
  owned: boolean;
  compressionEnabled: boolean;
};

// Spec 126, REQ-7
export function musicLastError(key: string | null): DownloadError | null {
  if (key === null) return null;
  return { stage: 'DOWNLOAD', key, params: null, message: MESSAGES_EN[key] ?? key };
}

// Spec 126, REQ-7 REQ-8
export function toMusicTrackDownload(row: MusicDownloadRow, track: MusicTrackRow): MusicTrackDownload {
  const status = musicDownloadRowStatus(row);
  return {
    id: row.id,
    trackId: track.id,
    discNumber: track.discNumber,
    position: track.position,
    title: track.title,
    status,
    progress: status === 'DOWNLOADED' || status === 'COMPLETED' ? 1 : row.progress,
    lastError: status === 'ERROR' || status === 'PAUSED' ? musicLastError(row.errorKey) : null,
    retryable: status === 'ERROR' && row.retryable,
  };
}

// Spec 126, REQ-7
export function toMusicDownload(view: MusicSourceView): Download {
  const tracks = new Map(view.tracks.map((track) => [track.id, track]));
  const children = view.rows
    .filter((row) => row.discardedAt === null && tracks.has(row.trackId))
    .map((row) => toMusicTrackDownload(row, tracks.get(row.trackId)!))
    .sort((a, b) => a.discNumber - b.discNumber || a.position - b.position);

  return {
    mediaSourceId: view.source.id,
    kind: 'YOUTUBE_MUSIC',
    label: `${view.artistName} — ${view.album.title}`,
    owned: view.owned,
    status: view.album.status,
    downloadProgress:
      children.length === 0
        ? undefined
        : (children.reduce((sum, child) => sum + child.progress, 0) / children.length) * 100,
    compressionEnabled: view.compressionEnabled,
    lastError: musicLastError(view.source.errorKey) ?? undefined,
    retryable: children.some((child) => child.retryable),
    lostRace: false,
    readAt: new Date(),
    retiredAt: null,
    jobs: [],
    musicAlbumId: view.album.id,
    musicAlbumTitle: view.album.title,
    musicArtistName: view.artistName,
    musicTracks: children,
  };
}

export type MusicTrackFileRow = {
  id: number;
  status: SourceStatus;
  errorKey: string | null;
  discardedAt: Date | null;
  relativePath: string | null;
  audioContainer: string | null;
  audioCodec: string | null;
  audioBitrateKbps: number | null;
  conversion: string | null;
  convertedAt: Date | null;
  filedAt: Date | null;
};

export type MusicTrackFileFacts = {
  audioContainer: string | null;
  audioCodec: string | null;
  audioBitrateKbps: number | null;
  conversion: string | null;
  lastError: DownloadError | null;
};

export const MUSIC_TRACK_FILE_SELECT = {
  id: true,
  status: true,
  errorKey: true,
  discardedAt: true,
  relativePath: true,
  audioContainer: true,
  audioCodec: true,
  audioBitrateKbps: true,
  conversion: true,
  convertedAt: true,
  filedAt: true,
} as const;

const holdsFile = (row: MusicTrackFileRow) =>
  (row.status === 'READY' || row.status === 'SCANNED') && row.relativePath !== null;

const newest = (rows: MusicTrackFileRow[]) =>
  rows.reduce<MusicTrackFileRow | null>((latest, row) => (latest === null || row.id > latest.id ? row : latest), null);

// Spec 126, REQ-5 REQ-6
export function musicTrackFileFacts(rows: MusicTrackFileRow[]): MusicTrackFileFacts {
  const live = newest(rows.filter((row) => row.discardedAt === null));
  const file =
    live !== null && holdsFile(live) ? live : newest(rows.filter((row) => row.discardedAt !== null && holdsFile(row)));
  const status = live === null ? null : musicDownloadRowStatus(live);
  return {
    audioContainer: file?.audioContainer ?? null,
    audioCodec: file?.audioCodec ?? null,
    audioBitrateKbps: file?.audioBitrateKbps ?? null,
    // Spec 127, REQ-3 REQ-9
    conversion: file !== null && file.convertedAt !== null ? file.conversion : null,
    lastError: status === 'ERROR' || status === 'PAUSED' ? musicLastError(live!.errorKey) : null,
  };
}
