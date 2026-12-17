// The `Download` shape, hand-copied from
// docs/spec/features/043-pipeline-status-normalization/spec.md § GraphQL
// Contract Delta. There is no codegen across the api/web boundary — this
// type is exactly as wide as the schema, not guessed from usage.
export interface DownloadError {
  stage: string;
  key: string;
  params: string | null;
  message: string;
}

// Spec 095, REQ-4
export interface DownloadJob {
  processJobId: number;
  label: string;
  episodeId: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  // QUEUED | ENCODING | PAUSED | COMPLETED | ERROR | DISCARDED
  status: string;
  progress: number;
  encodeSpeed: number | null;
  lastError: DownloadError | null;
  retryable: boolean;
}

// Spec 126, REQ-7
export interface MusicTrackDownload {
  id: number;
  trackId: number;
  discNumber: number;
  position: number;
  title: string;
  status: string;
  progress: number;
  lastError: DownloadError | null;
  retryable: boolean;
  // Spec 157, REQ-8
  filingHeldUntil: string | null;
  // Spec 165, REQ-3 REQ-11
  trackDurationMs: number | null;
  matchedByHand: boolean;
}

// Spec 165, REQ-2 REQ-3
export interface MusicUnmatchedFile {
  path: string;
  durationMs: number | null;
}

export interface Download {
  mediaSourceId: number;
  // Spec 022, REQ-18
  infoHash: string | null;
  // SourceKind as a plain string — for display only, never for branching.
  // Use `infoHash != null` to decide whether a row is controllable.
  kind: string;
  label: string;
  releaseTitle: string | null;
  movieId: number | null;
  seasonId: number | null;
  episodeId: number | null;
  seasonNumber: number | null;
  showId: number | null;
  showTitle: string | null;
  owned: boolean;
  // Normalized: one of the eight status values, no longer the raw
  // SourceStatus column.
  status: string;
  // Raw qBittorrent state; null when the torrent is not in the client.
  torrentState: string | null;
  // RENAMED from `progress`. 0..100; null when unknown.
  downloadProgress: number | null;
  // 0..100; null when the source has no ProcessJob.
  encodeProgress: number | null;
  // The installation's compression_enabled setting.
  compressionEnabled: boolean;
  // Bytes per second; null when the torrent is not in the client.
  downloadSpeed: number | null;
  // FFmpeg's realtime multiplier (1.23 means 1.23x); null unless an encode is running right now.
  encodeSpeed: number | null;
  lastError: DownloadError | null;
  retryable: boolean;
  // Spec 091: true when another source of this target has already won the
  // race. Derived per request from the sibling rows, never stored.
  lostRace: boolean;
  readAt: string;
  // Spec 090: non-null when the source delivered a file and was later
  // retired in favour of a replacement; an ISO string, never the Date itself.
  retiredAt: string | null;
  // Spec 095, REQ-4
  jobs: DownloadJob[];
  // Spec 126, REQ-7
  musicAlbumId: number | null;
  musicAlbumTitle: string | null;
  musicArtistName: string | null;
  // Spec 172, REQ-14
  discNumber: number | null;
  musicTracks: MusicTrackDownload[];
  // Spec 131, REQ-6 REQ-8
  awaitingFileSelection: boolean;
  unmatchedFiles: string[];
  // Spec 165, REQ-2
  assignableFiles: MusicUnmatchedFile[];
  // Spec 132, REQ-8
  sharedWithAlbums: string[];
}

// Spec 131, GraphQL Contract Delta
export interface MusicTorrentFile {
  path: string;
  sizeBytes: number;
  audio: boolean;
  selected: boolean;
  // Spec 132, REQ-6
  albumId: number | null;
  albumTitle: string | null;
}

// Spec 132, GraphQL Contract Delta
export interface MusicTorrentAlbum {
  id: number;
  title: string;
  trackCount: number;
  scanned: boolean;
}

// Spec 132, REQ-5 REQ-6
export interface MusicTorrentFolderAlbum {
  folder: string;
  albumId: number | null;
}
