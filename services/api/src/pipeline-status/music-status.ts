import { MediaStatus, SourceStatus } from '@prisma/client';

export type MusicTrackDownloadRow = {
  id: number;
  status: SourceStatus;
  discardedAt: Date | null;
  relativePath: string | null;
  convertedAt: Date | null;
  filedAt: Date | null;
};

export type MusicDownloadStatusRow = Pick<
  MusicTrackDownloadRow,
  'status' | 'convertedAt' | 'filedAt'
>;

export type MusicTrackStatusInput = {
  filePath: string | null;
  downloads: MusicTrackDownloadRow[];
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

// Spec 126, REQ-7; Spec 127, REQ-7; Spec 128, REQ-2 REQ-13
export function musicDownloadRowStatus(
  row: MusicDownloadStatusRow,
): MediaStatus {
  const status = TRACK_STATUS[row.status];
  if (status === 'DOWNLOADED' && row.filedAt !== null) return 'COMPLETED';
  return status === 'DOWNLOADED' && row.convertedAt === null
    ? 'ENCODING'
    : status;
}

const holdsFile = (row: MusicTrackDownloadRow) =>
  (row.status === 'READY' || row.status === 'SCANNED') &&
  row.relativePath !== null;

// Spec 126, REQ-1 REQ-6; Spec 127, REQ-7 REQ-12; Spec 128, REQ-2 REQ-13
export function deriveMusicTrackStatus({
  filePath,
  downloads,
}: MusicTrackStatusInput): MediaStatus {
  if (filePath !== null) return 'COMPLETED';
  const live = downloads
    .filter((row) => row.discardedAt === null)
    .reduce<MusicTrackDownloadRow | null>(
      (latest, row) => (latest === null || row.id > latest.id ? row : latest),
      null,
    );
  const liveStatus = live === null ? 'MISSING' : musicDownloadRowStatus(live);
  if (liveStatus !== 'MISSING' && liveStatus !== 'ERROR') return liveStatus;

  const supersededFile = downloads.some(
    (row) => row.discardedAt !== null && holdsFile(row),
  );
  return supersededFile ? 'DOWNLOADED' : liveStatus;
}

const IN_FLIGHT_ORDER: MediaStatus[] = [
  'DOWNLOADING',
  'ENCODING',
  'QUEUED',
  'PAUSED',
];

// Spec 126, REQ-1; Spec 127, REQ-7; Spec 128, REQ-2 REQ-13
export function deriveMusicAlbumStatus(
  trackStatuses: MediaStatus[],
): MediaStatus {
  const inFlight = IN_FLIGHT_ORDER.find((status) =>
    trackStatuses.includes(status),
  );
  if (inFlight) return inFlight;
  if (
    trackStatuses.length > 0 &&
    trackStatuses.every((status) => status === 'COMPLETED')
  ) {
    return 'COMPLETED';
  }
  if (
    trackStatuses.length > 0 &&
    trackStatuses.every(
      (status) => status === 'DOWNLOADED' || status === 'COMPLETED',
    )
  ) {
    return 'DOWNLOADED';
  }
  return trackStatuses.includes('ERROR') ? 'ERROR' : 'MISSING';
}
