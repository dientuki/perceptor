export const PROCESS_QUEUE = 'process';
export const SOURCE_READY_JOB = 'source-ready';

export type SourceReadyJob = {
  mediaSourceId: number;
};

export const ENCODE_QUEUE = 'encode';
export const ENCODE_JOB = 'encode';

export type EncodeJob = {
  processJobId: number;
};

// Redis pub/sub channel, not a queue — a cancellation is only meaningful to a worker
// running the job right now and must never be persisted for one to pick up later.
export const ENCODE_CANCEL_CHANNEL = 'encode:cancel';

export type EncodeCancelMessage = {
  processJobId: number;
};

// Spec 101, REQ-10
export const SUBTITLE_EMBED_QUEUE = 'subtitle-embed';
export const SUBTITLE_EMBED_JOB = 'subtitle-embed';

export type SubtitleEmbedJob = {
  subtitleEmbedId: number;
};

// Spec 103, REQ-10
export const SUBTITLE_SYNC_QUEUE = 'subtitle-sync';
export const SUBTITLE_SYNC_JOB = 'subtitle-sync';

export type SubtitleSyncJob = {
  subtitleSyncId: number;
};

// Spec 113, T005
export const SUBTITLE_EMBED_SYNC_JOB = 'subtitle-embed-sync';

export type SubtitleEmbedSyncJob = {
  subtitleEmbedId: number;
  fileName: string;
};

// Spec 107, T012
export const SUBTITLE_PROBE_QUEUE = 'subtitle-probe';
export const SUBTITLE_PROBE_JOB = 'subtitle-probe';

export type SubtitleProbeJob = {
  subtitleSearchId: number;
};

// Spec 108, T008
export const LIBRARY_PROBE_QUEUE = 'library-probe';
export const LIBRARY_PROBE_JOB = 'library-probe';

export type LibraryProbeJob = {
  movieId?: number;
  episodeId?: number;
};

// Spec 123, REQ-17
export const LIBRARY_TAGS_QUEUE = 'library-tags';
export const LIBRARY_TAGS_JOB = 'library-tags';

export type LibraryTagsJob = {
  itemId: number;
};

// Spec 127, REQ-7 NFR-2
export const MUSIC_CONVERT_QUEUE = 'music-convert';
export const MUSIC_CONVERT_JOB = 'music-convert';

export type MusicConvertJob = {
  trackDownloadId: number;
};

export const MUSIC_CONVERT_CANCEL_CHANNEL = 'music-convert:cancel';

export type MusicConvertCancelMessage = {
  trackDownloadId: number;
};

// Spec 128, REQ-2 NFR-1
export const MUSIC_FILE_JOB = 'music-file';

export type MusicFileJob = {
  trackDownloadId: number;
};

// Spec 144, REQ-5 NFR-3
export const MUSIC_RETAG_JOB = 'music-retag';

export type MusicRetagJob = {
  retagItemId: number;
};

// Spec 182, REQ-7 NFR-4
export const MUSIC_COVER_CHECK_JOB = 'music-cover-check';

export type MusicCoverCheckJob = {
  checkItemId: number;
};

// Spec 144, REQ-19 NFR-8
export const MUSIC_ALBUM_RENAME_JOB = 'music-album-rename';

export type MusicAlbumRenameJob = {
  retagId: number;
};

// Spec 146, NFR-1
export const MUSIC_CLEAN_JOB = 'music-clean';

export type MusicCleanJob = {
  cleanItemId: number;
};

// Spec 156, REQ-7
export const MUSIC_DEVICE_REBUILD_JOB = 'music-device-rebuild';

export type MusicDeviceRebuildJob = {
  rebuildId: number;
};

// Spec 131, REQ-7 NFR-3 T012
export const MUSIC_TORRENT_SCAN_JOB = 'music-torrent-scan';

export type MusicTorrentScanJob = {
  mediaSourceId: number;
};

// Spec 105, REQ-11
export const SUBTITLE_TRANSLATION_QUEUE = 'subtitle-translation';
export const SUBTITLE_TRANSLATION_STAGE_JOB = 'stage-source';

export type SubtitleTranslationJob = {
  subtitleTranslationId: number;
};

// Spec 178, REQ-6 REQ-10
export const MUSIC_ALBUM_GAIN_JOB = 'music-album-gain';

export type MusicAlbumGainJob = {
  albumGainId: number;
};
