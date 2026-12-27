// Transcribed by hand from docs/spec/features/018-ui-i18n/spec.md's
// "Error table — worker" section, which is the frozen source of truth
// (Constitution, Article VIII). No compiler checks this list against
// services/api/src/i18n/error-keys.ts — the Docker build context
// (./services/worker) physically cannot see ../api, same reasoning as
// src/queue/types.ts's hand-sync rule.
//
// Seven keys below are NOT owned by this service — they are api's, spelled
// identically on purpose, because they are the same key, not a worker-local
// variant: ERROR_PROCESS_JOB_NOT_FOUND, ERROR_SOURCE_NO_TARGET,
// ERROR_SOURCE_NO_DOWNLOAD_PATH, ERROR_ENCODE_DISCARDED, ERROR_ENCODE_STOPPED,
// ERROR_MUSIC_DOWNLOAD_GONE, ERROR_MUSIC_SYNC_DEVICE_GONE. Confirmed against
// services/api/src/i18n/error-keys.ts:
//   error.processJob.not_found
//   error.source.no_target
//   error.source.no_download_path
//   error.encode.discarded
//   error.encode.stopped
//   error.music.download_gone
//   error.musicSync.device_gone

export const ERROR_ENCODE_NO_VIDEO_STREAM = 'error.encode.no_video_stream';
export const ERROR_ENCODE_NO_ORIGINAL_AUDIO = 'error.encode.no_original_audio';
export const ERROR_ENCODE_ORIGINAL_AUDIO_UNDETERMINED = 'error.encode.original_audio_undetermined';
// Spec 137, REQ-8
export const ERROR_ENCODE_NO_ALLOWED_AUDIO = 'error.encode.no_allowed_audio';
export const ERROR_ENCODE_PROBE_FAILED = 'error.encode.probe_failed';
export const ERROR_ENCODE_FFMPEG_FAILED = 'error.encode.ffmpeg_failed';
export const ERROR_ENCODE_NO_OUTPUT = 'error.encode.no_output';
export const ERROR_ENCODE_OUTPUT_INVALID = 'error.encode.output_invalid';
export const ERROR_ENCODE_MKVMERGE_FAILED = 'error.encode.mkvmerge_failed';
export const ERROR_ENCODE_EPISODE_NUMBERS_MISSING = 'error.encode.episode_numbers_missing';
export const ERROR_ENCODE_UNKNOWN_DRIVER = 'error.encode.unknown_driver';

// Spec 032, REQ-15
export const ERROR_ENCODE_MOVE_FAILED = 'error.encode.move_failed';

// Spec 018, REQ-11 T033
export const ERROR_ENCODE_UNEXPECTED = 'error.encode.unexpected';

// api-owned — spelled identically to services/api/src/i18n/error-keys.ts.
export const ERROR_PROCESS_JOB_NOT_FOUND = 'error.processJob.not_found';
export const ERROR_SOURCE_NO_TARGET = 'error.source.no_target';
export const ERROR_SOURCE_NO_DOWNLOAD_PATH = 'error.source.no_download_path';
export const ERROR_SOURCE_SCAN_FAILED = 'error.source.scan_failed';

// Spec 095, REQ-13
export const ERROR_ENCODE_DISCARDED = 'error.encode.discarded';

// Spec 097, REQ-6
export const ERROR_ENCODE_STOPPED = 'error.encode.stopped';

export const ERROR_ENCODE_ALREADY_COMPLETED = 'error.encode.already_completed';

// Spec 100, REQ-13
export const ERROR_SOURCE_DISC_PLAYLIST_AMBIGUOUS = 'error.source.disc_playlist_ambiguous';

// Spec 100, REQ-9
export const ERROR_ENCODE_DISC_REMUX_FAILED = 'error.encode.disc_remux_failed';

// Spec 101, REQ-5 REQ-8 REQ-10 REQ-12 NFR-4
export const ERROR_SUBTITLE_EMBED_SUBTITLE_UNREADABLE = 'error.subtitleEmbed.subtitle_unreadable';
export const ERROR_SUBTITLE_EMBED_CHARSET_UNDETECTED = 'error.subtitleEmbed.charset_undetected';
export const ERROR_SUBTITLE_EMBED_REMUX_FAILED = 'error.subtitleEmbed.remux_failed';
export const ERROR_SUBTITLE_EMBED_VERIFY_FAILED = 'error.subtitleEmbed.verify_failed';
export const ERROR_SUBTITLE_EMBED_NOT_WRITABLE = 'error.subtitleEmbed.not_writable';
export const ERROR_SUBTITLE_EMBED_SIDECAR_DELETE_FAILED = 'error.subtitleEmbed.sidecar_delete_failed';

// Spec 113, T009
export const ERROR_SUBTITLE_EMBED_SYNC_FAILED = 'error.subtitleEmbed.sync_failed';

// Spec 103, REQ-10
export const ERROR_SUBTITLE_SEARCH_SYNC_FAILED = 'error.subtitleSearch.sync_failed';
export const ERROR_SUBTITLE_SEARCH_INTERRUPTED = 'error.subtitleSearch.interrupted';

// Spec 107, T012
export const ERROR_SUBTITLE_SEARCH_PROBE_FAILED = 'error.subtitleSearch.probe_failed';

// Spec 123, REQ-14 REQ-16 NFR-4
export const ERROR_LIBRARY_TAGS_FILE_MISSING = 'error.libraryTags.file_missing';
export const ERROR_LIBRARY_TAGS_WRITE_FAILED = 'error.libraryTags.write_failed';
export const ERROR_LIBRARY_TAGS_VERIFY_FAILED = 'error.libraryTags.verify_failed';
export const ERROR_LIBRARY_TAGS_ITEM_NOT_FOUND = 'error.libraryTags.item_not_found';
export const ERROR_LIBRARY_TAGS_ITEM_SETTLED = 'error.libraryTags.item_settled';

// Spec 127, REQ-10 NFR-3
export const ERROR_MUSIC_CONVERT_FAILED = 'error.music.convert_failed';
export const ERROR_MUSIC_CONVERT_UNREADABLE = 'error.music.convert_unreadable';
export const ERROR_MUSIC_DOWNLOAD_GONE = 'error.music.download_gone';

// Spec 128, REQ-2 NFR-2
export const ERROR_MUSIC_FILE_FAILED = 'error.music.file_failed';
export const ERROR_MUSIC_FILE_INPUT_MISSING = 'error.music.file_input_missing';

// Spec 131, REQ-7 T012
export const ERROR_MUSIC_SCAN_FAILED = 'error.music.scan_failed';

// Spec 144, REQ-9 NFR-2
export const ERROR_MUSIC_RETAG_UNWRITABLE = 'error.music.retag_unwritable';
export const ERROR_MUSIC_RETAG_AUDIO_CHANGED = 'error.music.retag_audio_changed';
export const ERROR_MUSIC_RETAG_FAILED = 'error.music.retag_failed';

// Spec 144, REQ-19 NFR-8
export const ERROR_MUSIC_RENAME_REFUSED = 'error.music.rename_refused';
export const ERROR_MUSIC_RENAME_FAILED = 'error.music.rename_failed';

// Spec 146, REQ-3 REQ-9
export const ERROR_MUSIC_CLEAN_REFUSED = 'error.music.clean_refused';
export const ERROR_MUSIC_CLEAN_FAILED = 'error.music.clean_failed';

// Spec 156, NFR-1 NFR-3
export const ERROR_MUSIC_SYNC_LINK_FAILED = 'error.musicSync.link_failed';
export const ERROR_MUSIC_SYNC_REBUILD_REFUSED = 'error.musicSync.rebuild_refused';
export const ERROR_MUSIC_SYNC_DEVICE_GONE = 'error.musicSync.device_gone';

// Spec 105, REQ-11
export const ERROR_SUBTITLE_TRANSLATION_SOURCE_MISMATCH = 'error.subtitleTranslation.source_mismatch';
export const ERROR_SUBTITLE_TRANSLATION_SOURCE_UNREADABLE = 'error.subtitleTranslation.source_unreadable';
