import { MediaStatus, SourceStatus } from '@prisma/client';

export type MusicTrackDownloadRow = {
  id: number;
  status: SourceStatus;
  discardedAt: Date | null;
  relativePath: string | null;
};

const TRACK_STATUS: Record<SourceStatus, MediaStatus> = {
  PENDING: 'QUEUED',
  QUEUED: 'QUEUED',
  DOWNLOADING: 'DOWNLOADING',
  PAUSED: 'PAUSED',
  READY: 'DOWNLOADED',
  SCANNED: 'DOWNLOADED',
  ERROR: 'ERROR',
};

// Spec 126, REQ-7
export function musicDownloadRowStatus(status: SourceStatus): MediaStatus {
  return TRACK_STATUS[status];
}

const holdsFile = (row: MusicTrackDownloadRow) =>
  (row.status === 'READY' || row.status === 'SCANNED') && row.relativePath !== null;

// Spec 126, REQ-1 REQ-6
export function deriveMusicTrackStatus(downloads: MusicTrackDownloadRow[]): MediaStatus {
  const live = downloads
    .filter((row) => row.discardedAt === null)
    .reduce<MusicTrackDownloadRow | null>(
      (latest, row) => (latest === null || row.id > latest.id ? row : latest),
      null,
    );
  const liveStatus = live === null ? 'MISSING' : TRACK_STATUS[live.status];
  if (liveStatus !== 'MISSING' && liveStatus !== 'ERROR') return liveStatus;

  const supersededFile = downloads.some((row) => row.discardedAt !== null && holdsFile(row));
  return supersededFile ? 'DOWNLOADED' : liveStatus;
}

const IN_FLIGHT_ORDER: MediaStatus[] = ['DOWNLOADING', 'QUEUED', 'PAUSED'];

// Spec 126, REQ-1
export function deriveMusicAlbumStatus(trackStatuses: MediaStatus[]): MediaStatus {
  const inFlight = IN_FLIGHT_ORDER.find((status) => trackStatuses.includes(status));
  if (inFlight) return inFlight;
  if (trackStatuses.length > 0 && trackStatuses.every((status) => status === 'DOWNLOADED')) {
    return 'DOWNLOADED';
  }
  return trackStatuses.includes('ERROR') ? 'ERROR' : 'MISSING';
}
