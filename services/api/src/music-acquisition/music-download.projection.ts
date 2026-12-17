import { MediaStatus, SourceStatus } from '@prisma/client';
import { MESSAGES_EN } from '@/i18n/messages.en';
import {
  deriveMusicAlbumStatus,
  musicDownloadRowStatus,
} from '@/pipeline-status/music-status';
import { Download } from '@/downloads/entities/download.entity';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { holdDeadline, isHolding, FilingHoldAlbum } from './filing-hold';
import { MusicTrackDownload } from './entities/music-track-download.entity';
import { MusicUnmatchedFile } from './entities/music-unmatched-file.entity';
import { readUnmatchedFacts } from './unmatched-facts';
import { unclaimedFiles } from './music-torrent-cleanup.service';
import { assignFiles, FolderChoice } from './torrent-assign';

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
  filingHeldAt?: Date | null;
  // Spec 165, REQ-5
  matchedByHand?: boolean;
};

export type MusicTrackRow = {
  id: number;
  discNumber: number;
  position: number;
  title: string;
  // Spec 165, REQ-3
  durationMs?: number | null;
};

// Spec 131, REQ-11
export type MusicTorrentSourceFields = {
  status: SourceStatus;
  infoHash: string | null;
  releaseTitle: string | null;
  awaitingFileSelection: boolean;
  unmatchedFiles: unknown;
};

// Spec 132, REQ-3
export type MusicTorrentRowFields = {
  infoHash: string | null;
  awaitingFileSelection: boolean;
  retiredAt: Date | null;
};

// Spec 132, REQ-3; Spec 131, REQ-11
export function musicTorrentFields(
  torrent: MusicTorrentRowFields | null | undefined,
): Pick<MusicTorrentSourceFields, 'infoHash' | 'awaitingFileSelection'> {
  if (!torrent || torrent.retiredAt !== null)
    return { infoHash: null, awaitingFileSelection: false };
  return {
    infoHash: torrent.infoHash,
    awaitingFileSelection: torrent.awaitingFileSelection,
  };
}

export type MusicTorrentLive = {
  rawState: string;
  progress: number;
  dlspeed: number;
};

export type MusicSourceView = {
  source: {
    id: number;
    kind: string;
    errorKey: string | null;
    // Spec 165, REQ-1
    retiredAt?: Date | null;
    musicTorrentId?: number | null;
    // Spec 172, REQ-14
    musicDiscNumber?: number | null;
    unmatchedFileFacts?: unknown;
  } & Partial<MusicTorrentSourceFields>;
  // Spec 165, REQ-2
  sharing?: readonly SharingSource[];
  live?: MusicTorrentLive;
  album: {
    id: number;
    title: string;
    status: string;
  } & Partial<FilingHoldAlbum>;
  artistName: string;
  tracks: MusicTrackRow[];
  rows: MusicDownloadRow[];
  owned: boolean;
  compressionEnabled: boolean;
  shared?: SharedTorrentFacts;
};

// Spec 126, REQ-7
export function musicLastError(key: string | null): DownloadError | null {
  if (key === null) return null;
  return {
    stage: 'DOWNLOAD',
    key,
    params: null,
    message: MESSAGES_EN[key] ?? key,
  };
}

// Spec 126, REQ-7 REQ-8
export function toMusicTrackDownload(
  row: MusicDownloadRow,
  track: MusicTrackRow,
  album?: {
    id: number;
    title: string;
    status: string;
  } & Partial<FilingHoldAlbum>,
  now: Date = new Date(),
): MusicTrackDownload {
  const status = musicDownloadRowStatus(row);
  return {
    id: row.id,
    trackId: track.id,
    discNumber: track.discNumber,
    position: track.position,
    title: track.title,
    status,
    progress:
      status === 'DOWNLOADED' || status === 'COMPLETED' ? 1 : row.progress,
    lastError:
      status === 'ERROR' || status === 'PAUSED'
        ? musicLastError(row.errorKey)
        : null,
    retryable: status === 'ERROR' && row.retryable,
    // Spec 157, REQ-4
    filingHeldUntil:
      row.filingHeldAt != null &&
      album?.source !== undefined &&
      album.editionSource !== undefined &&
      album.enrichmentCheckedAt !== undefined &&
      album.filingHoldSince !== undefined &&
      isHolding(album as FilingHoldAlbum, now)
        ? holdDeadline(album as FilingHoldAlbum)
        : null,
    // Spec 165, REQ-3 REQ-5
    trackDurationMs: track.durationMs ?? null,
    matchedByHand: row.matchedByHand ?? false,
  };
}

const PRE_SCAN: SourceStatus[] = ['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED'];

// Spec 131, REQ-8
export function unmatchedFilesOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

// Spec 132, REQ-8
export type SharingSource = {
  id: number;
  albumId: number;
  albumTitle: string;
  status: SourceStatus;
  errorKey: string | null;
  unmatchedFiles: unknown;
  // Spec 165, REQ-3
  unmatchedFileFacts?: unknown;
};

export type SharedTorrentFacts = {
  sharedWithAlbums: string[];
  unmatchedFiles: string[];
};

export const scannedSharing = (
  source: Pick<SharingSource, 'status' | 'errorKey'>,
) =>
  source.status === 'SCANNED' ||
  (source.status === 'ERROR' &&
    source.errorKey === ERROR_KEYS.MUSIC_TORRENT_NO_MATCH);

// Spec 132, REQ-8
export function sharedTorrentFacts(
  sourceId: number,
  sharing: readonly SharingSource[],
  choices: readonly FolderChoice[] = [],
): SharedTorrentFacts {
  const self = sharing.find((source) => source.id === sourceId);
  if (self === undefined) return { sharedWithAlbums: [], unmatchedFiles: [] };
  const own = unmatchedFilesOf(self.unmatchedFiles);
  const albums = [
    ...new Map(
      sharing.map((source) => [
        source.albumId,
        { id: source.albumId, title: source.albumTitle },
      ]),
    ).values(),
  ];
  if (albums.length <= 1) return { sharedWithAlbums: [], unmatchedFiles: own };

  const lists = sharing.map((source) => ({
    source,
    albumId: source.albumId,
    unmatched: unmatchedFilesOf(source.unmatchedFiles),
  }));
  const assignment = assignFiles(
    [...new Set(lists.flatMap((list) => list.unmatched))],
    albums,
    choices,
  );
  const unassigned = unclaimedFiles(
    lists.filter((list) => scannedSharing(list.source)),
    albums,
    choices,
  ).filter((path) => (assignment.get(path) ?? null) === null);
  const mine = own.filter((path) => assignment.get(path) === self.albumId);
  return {
    sharedWithAlbums: albums
      .filter((album) => album.id !== self.albumId)
      .map((album) => album.title)
      .sort((a, b) => a.localeCompare(b)),
    unmatchedFiles: [
      ...mine,
      ...unassigned.filter((path) => !mine.includes(path)),
    ],
  };
}

const MUSIC_TORRENT_KINDS = ['TORRENT_SEARCH', 'TORRENT_FILE'];

// Spec 165, REQ-1 REQ-2 REQ-3
export function assignableFilesOf(
  view: MusicSourceView,
  children: readonly { status: string; lastError: DownloadError | null }[],
): MusicUnmatchedFile[] {
  const { source } = view;
  if (
    !view.owned ||
    !MUSIC_TORRENT_KINDS.includes(source.kind) ||
    (source.musicTorrentId ?? null) === null ||
    (source.retiredAt ?? null) !== null ||
    source.status === undefined ||
    !scannedSharing({ status: source.status, errorKey: source.errorKey })
  )
    return [];
  if (
    !children.some(
      (child) =>
        child.status === 'ERROR' &&
        child.lastError?.key === ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
    )
  )
    return [];

  return offerableFiles(
    view.shared?.unmatchedFiles ?? unmatchedFilesOf(source.unmatchedFiles),
    [
      source.unmatchedFileFacts,
      ...(view.sharing ?? [])
        .filter((other) => other.id !== source.id)
        .map((other) => other.unmatchedFileFacts),
    ],
  );
}

// Spec 165, REQ-2 REQ-3
export function offerableFiles(
  paths: readonly string[],
  factLists: readonly unknown[],
): MusicUnmatchedFile[] {
  const facts = new Map<string, { durationMs: number | null }>();
  const images = new Set<string>();
  for (const list of factLists)
    for (const fact of readUnmatchedFacts(list)) {
      if (fact.image) images.add(fact.path);
      if (!facts.has(fact.path)) facts.set(fact.path, fact);
    }
  return paths
    .filter((path) => !images.has(path))
    .map((path) => ({ path, durationMs: facts.get(path)?.durationMs ?? null }));
}

// Spec 126, REQ-7; Spec 131, REQ-11
export function toMusicDownload(view: MusicSourceView): Download {
  const tracks = new Map(view.tracks.map((track) => [track.id, track]));
  const torrentLive =
    view.live !== undefined &&
    view.source.status !== undefined &&
    PRE_SCAN.includes(view.source.status)
      ? view.live
      : undefined;
  const children = view.rows
    .filter((row) => row.discardedAt === null && tracks.has(row.trackId))
    .map((row) => {
      const child = toMusicTrackDownload(
        row,
        tracks.get(row.trackId)!,
        view.album,
      );
      return torrentLive !== undefined && PRE_SCAN.includes(row.status)
        ? { ...child, progress: torrentLive.progress }
        : child;
    })
    .sort((a, b) => a.discNumber - b.discNumber || a.position - b.position);

  return {
    mediaSourceId: view.source.id,
    // Spec 131, REQ-11
    kind: view.source.kind,
    infoHash: view.source.infoHash ?? undefined,
    releaseTitle: view.source.releaseTitle ?? undefined,
    torrentState: view.live?.rawState,
    downloadSpeed: view.live?.dlspeed,
    label: `${view.artistName} — ${view.album.title}`,
    owned: view.owned,
    // Spec 172, REQ-14
    status:
      view.source.musicDiscNumber == null
        ? view.album.status
        : deriveMusicAlbumStatus(
            children.map((child) => child.status as MediaStatus),
          ),
    downloadProgress:
      torrentLive !== undefined
        ? torrentLive.progress * 100
        : children.length === 0
          ? undefined
          : (children.reduce((sum, child) => sum + child.progress, 0) /
              children.length) *
            100,
    compressionEnabled: view.compressionEnabled,
    lastError: musicLastError(view.source.errorKey) ?? undefined,
    retryable: children.some((child) => child.retryable),
    lostRace: false,
    readAt: new Date(),
    retiredAt: null,
    jobs: [],
    musicAlbumId: view.album.id,
    // Spec 172, REQ-14
    discNumber: view.source.musicDiscNumber ?? null,
    musicAlbumTitle: view.album.title,
    musicArtistName: view.artistName,
    musicTracks: children,
    // Spec 131, REQ-6 REQ-8
    awaitingFileSelection: view.source.awaitingFileSelection ?? false,
    unmatchedFiles:
      view.shared?.unmatchedFiles ??
      unmatchedFilesOf(view.source.unmatchedFiles),
    // Spec 165, REQ-2
    assignableFiles: assignableFilesOf(view, children),
    // Spec 132, REQ-8
    sharedWithAlbums: view.shared?.sharedWithAlbums ?? [],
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
  videoId: string | null;
  // Spec 147, REQ-5
  mediaSource?: { kind: string } | null;
};

export type MusicTrackFileSource = 'YOUTUBE' | 'TORRENT' | 'UPLOAD';

export type MusicTrackFileFacts = {
  audioContainer: string | null;
  audioCodec: string | null;
  audioBitrateKbps: number | null;
  conversion: string | null;
  lastError: DownloadError | null;
  source: MusicTrackFileSource | null;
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
  videoId: true,
  mediaSource: { select: { kind: true } },
} as const;

const holdsFile = (row: MusicTrackFileRow) =>
  (row.status === 'READY' || row.status === 'SCANNED') &&
  row.relativePath !== null;

const newest = (rows: MusicTrackFileRow[]) =>
  rows.reduce<MusicTrackFileRow | null>(
    (latest, row) => (latest === null || row.id > latest.id ? row : latest),
    null,
  );

// Spec 126, REQ-5 REQ-6
export function musicTrackFileFacts(
  rows: MusicTrackFileRow[],
): MusicTrackFileFacts {
  const live = newest(rows.filter((row) => row.discardedAt === null));
  const file =
    live !== null && holdsFile(live)
      ? live
      : newest(
          rows.filter((row) => row.discardedAt !== null && holdsFile(row)),
        );
  const status = live === null ? null : musicDownloadRowStatus(live);
  return {
    audioContainer: file?.audioContainer ?? null,
    audioCodec: file?.audioCodec ?? null,
    audioBitrateKbps: file?.audioBitrateKbps ?? null,
    // Spec 127, REQ-3 REQ-9
    conversion:
      file !== null && file.convertedAt !== null ? file.conversion : null,
    lastError:
      status === 'ERROR' || status === 'PAUSED'
        ? musicLastError(live!.errorKey)
        : null,
    source:
      file === null
        ? null
        : file.videoId !== null
          ? 'YOUTUBE'
          : file.mediaSource?.kind === 'LOCAL_FOLDER'
            ? 'UPLOAD'
            : 'TORRENT',
  };
}
