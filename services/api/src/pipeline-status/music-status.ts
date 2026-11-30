import { MediaStatus, SourceStatus } from '@prisma/client';

export type MusicTrackDownloadRow = {
  id: number;
  status: SourceStatus;
  discardedAt: Date | null;
  relativePath: string | null;
  convertedAt: Date | null;
};

export type MusicDownloadStatusRow = Pick<MusicTrackDownloadRow, 'status' | 'convertedAt'>;

const TRACK_STATUS: Record<SourceStatus, MediaStatus> = {
  PENDING: 'QUEUED',
  QUEUED: 'QUEUED',
  DOWNLOADING: 'DOWNLOADING',
  PAUSED: 'PAUSED',
  READY: 'DOWNLOADED',
  SCANNED: 'DOWNLOADED',
  ERROR: 'ERROR',
};

// Spec 126, REQ-7; Spec 127, REQ-7
export function musicDownloadRowStatus(row: MusicDownloadStatusRow): MediaStatus {
  const status = TRACK_STATUS[row.status];
  return status === 'DOWNLOADED' && row.convertedAt === null ? 'ENCODING' : status;
}

const holdsFile = (row: MusicTrackDownloadRow) =>
  (row.status === 'READY' || row.status === 'SCANNED') && row.relativePath !== null;

// Spec 126, REQ-1 REQ-6; Spec 127, REQ-7 REQ-12
export function deriveMusicTrackStatus(downloads: MusicTrackDownloadRow[]): MediaStatus {
  const live = downloads
    .filter((row) => row.discardedAt === null)
    .reduce<MusicTrackDownloadRow | null>(
      (latest, row) => (latest === null || row.id > latest.id ? row : latest),
      null,
    );
  const liveStatus = live === null ? 'MISSING' : musicDownloadRowStatus(live);
  if (liveStatus !== 'MISSING' && liveStatus !== 'ERROR') return liveStatus;

  const supersededFile = downloads.some((row) => row.discardedAt !== null && holdsFile(row));
  return supersededFile ? 'DOWNLOADED' : liveStatus;
}

const IN_FLIGHT_ORDER: MediaStatus[] = ['DOWNLOADING', 'ENCODING', 'QUEUED', 'PAUSED'];

// Spec 126, REQ-1; Spec 127, REQ-7
export function deriveMusicAlbumStatus(trackStatuses: MediaStatus[]): MediaStatus {
  const inFlight = IN_FLIGHT_ORDER.find((status) => trackStatuses.includes(status));
  if (inFlight) return inFlight;
  if (trackStatuses.length > 0 && trackStatuses.every((status) => status === 'DOWNLOADED')) {
    return 'DOWNLOADED';
  }
  return trackStatuses.includes('ERROR') ? 'ERROR' : 'MISSING';
}
