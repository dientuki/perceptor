// Spec 018, REQ-11

import {
  ERROR_LIBRARY_TAGS_FILE_MISSING,
  ERROR_LIBRARY_TAGS_ITEM_NOT_FOUND,
  ERROR_LIBRARY_TAGS_ITEM_SETTLED,
  ERROR_LIBRARY_TAGS_VERIFY_FAILED,
  ERROR_LIBRARY_TAGS_WRITE_FAILED,
  ERROR_ENCODE_DISC_REMUX_FAILED,
  ERROR_SOURCE_DISC_PLAYLIST_AMBIGUOUS,
  ERROR_ENCODE_DISCARDED,
  ERROR_ENCODE_STOPPED,
  ERROR_ENCODE_ALREADY_COMPLETED,
  ERROR_ENCODE_EPISODE_NUMBERS_MISSING,
  ERROR_ENCODE_FFMPEG_FAILED,
  ERROR_ENCODE_MKVMERGE_FAILED,
  ERROR_ENCODE_MOVE_FAILED,
  ERROR_ENCODE_NO_ALLOWED_AUDIO,
  ERROR_ENCODE_NO_ORIGINAL_AUDIO,
  ERROR_ENCODE_ORIGINAL_AUDIO_UNDETERMINED,
  ERROR_ENCODE_NO_OUTPUT,
  ERROR_ENCODE_OUTPUT_INVALID,
  ERROR_ENCODE_NO_VIDEO_STREAM,
  ERROR_ENCODE_PROBE_FAILED,
  ERROR_ENCODE_UNEXPECTED,
  ERROR_ENCODE_UNKNOWN_DRIVER,
  ERROR_PROCESS_JOB_NOT_FOUND,
  ERROR_SOURCE_NO_DOWNLOAD_PATH,
  ERROR_SOURCE_NO_TARGET,
  ERROR_SOURCE_SCAN_FAILED,
  ERROR_SUBTITLE_EMBED_CHARSET_UNDETECTED,
  ERROR_SUBTITLE_EMBED_NOT_WRITABLE,
  ERROR_SUBTITLE_EMBED_REMUX_FAILED,
  ERROR_SUBTITLE_EMBED_SIDECAR_DELETE_FAILED,
  ERROR_SUBTITLE_EMBED_SUBTITLE_UNREADABLE,
  ERROR_SUBTITLE_EMBED_VERIFY_FAILED,
  ERROR_SUBTITLE_SEARCH_INTERRUPTED,
  ERROR_SUBTITLE_SEARCH_PROBE_FAILED,
  ERROR_SUBTITLE_EMBED_SYNC_FAILED,
  ERROR_SUBTITLE_SEARCH_SYNC_FAILED,
  ERROR_MUSIC_CONVERT_FAILED,
  ERROR_MUSIC_CONVERT_UNREADABLE,
  ERROR_MUSIC_DOWNLOAD_GONE,
  ERROR_MUSIC_FILE_FAILED,
  ERROR_MUSIC_FILE_INPUT_MISSING,
  ERROR_MUSIC_SCAN_FAILED,
  ERROR_MUSIC_RETAG_UNWRITABLE,
  ERROR_MUSIC_RETAG_AUDIO_CHANGED,
  ERROR_MUSIC_RETAG_FAILED,
  ERROR_MUSIC_RENAME_REFUSED,
  ERROR_MUSIC_RENAME_FAILED,
  ERROR_MUSIC_CLEAN_REFUSED,
  ERROR_MUSIC_CLEAN_FAILED,
  ERROR_MUSIC_SYNC_LINK_FAILED,
  ERROR_MUSIC_SYNC_REBUILD_REFUSED,
  ERROR_MUSIC_SYNC_DEVICE_GONE,
  ERROR_SUBTITLE_TRANSLATION_SOURCE_MISMATCH,
  ERROR_SUBTITLE_TRANSLATION_SOURCE_UNREADABLE,
} from './error-keys';

export const messagesEn: Record<string, string> = {
  [ERROR_ENCODE_NO_VIDEO_STREAM]: 'The input file has no video stream',
  [ERROR_ENCODE_NO_ORIGINAL_AUDIO]:
    'The file has no audio track in the original language ({iso3})',
  [ERROR_ENCODE_NO_ALLOWED_AUDIO]:
    'The file has no audio track in the chosen languages ({languages})',
  [ERROR_ENCODE_ORIGINAL_AUDIO_UNDETERMINED]:
    'No audio track is tagged with the original language ({iso3}) and the language of the untagged tracks could not be detected',
  [ERROR_ENCODE_PROBE_FAILED]: 'Could not analyse the video file ({filePath}): {detail}',
  [ERROR_ENCODE_FFMPEG_FAILED]: 'ffmpeg exited with code {code}: {stderr}',
  [ERROR_ENCODE_NO_OUTPUT]: 'ffmpeg exited 0 but produced no {path}',
  [ERROR_ENCODE_OUTPUT_INVALID]: 'The encoded file does not match its source and was discarded: {detail}',
  [ERROR_ENCODE_MKVMERGE_FAILED]: 'mkvmerge failed with code {code}: {stderr}',
  [ERROR_ENCODE_MOVE_FAILED]: 'Could not move the file to its destination: {detail}',
  [ERROR_ENCODE_EPISODE_NUMBERS_MISSING]:
    'Episode has no season/episode number: cannot build the output path',
  [ERROR_ENCODE_UNKNOWN_DRIVER]: 'Unknown ENCODE_DRIVER: {driver}',
  [ERROR_ENCODE_DISCARDED]: 'Encode was discarded by the user',
  [ERROR_ENCODE_STOPPED]: 'Encode was stopped by the user',
  [ERROR_ENCODE_ALREADY_COMPLETED]: 'Encode already completed',
  [ERROR_ENCODE_UNEXPECTED]: 'Unexpected encode failure: {detail}',
  [ERROR_PROCESS_JOB_NOT_FOUND]: 'Process job {id} does not exist',
  [ERROR_SOURCE_NO_DOWNLOAD_PATH]:
    'Completed with no download path recorded — cannot enqueue',
  [ERROR_SOURCE_NO_TARGET]: 'Media source {id} points at no movie, episode or season',
  [ERROR_SOURCE_SCAN_FAILED]: 'The download could not be read: {detail}',
  [ERROR_SOURCE_DISC_PLAYLIST_AMBIGUOUS]:
    "Could not determine the Blu-ray's main playlist ({playlists}). Assemble the MKV manually and import it from the film's page",
  [ERROR_ENCODE_DISC_REMUX_FAILED]:
    'Could not assemble the MKV from the Blu-ray (code {code}): {stderr}',
  [ERROR_SUBTITLE_EMBED_SUBTITLE_UNREADABLE]: 'Could not read subtitle file {file}: {detail}',
  [ERROR_SUBTITLE_EMBED_CHARSET_UNDETECTED]:
    'Could not detect the character encoding of subtitle file {file}',
  [ERROR_SUBTITLE_EMBED_REMUX_FAILED]: 'Subtitle embed failed: {detail}',
  [ERROR_SUBTITLE_EMBED_VERIFY_FAILED]: 'The remuxed file failed verification: {detail}',
  [ERROR_SUBTITLE_EMBED_NOT_WRITABLE]:
    'The library folder is not writable or the file owner cannot be preserved: {detail}',
  [ERROR_SUBTITLE_EMBED_SIDECAR_DELETE_FAILED]:
    'Subtitles embedded, but the external .srt file could not be deleted',
  [ERROR_SUBTITLE_EMBED_SYNC_FAILED]: 'The subtitle offset could not be measured.',
  [ERROR_SUBTITLE_SEARCH_SYNC_FAILED]:
    "The subtitle's synchronization could not be validated.",
  [ERROR_SUBTITLE_SEARCH_INTERRUPTED]: 'The search was interrupted.',
  [ERROR_SUBTITLE_SEARCH_PROBE_FAILED]: 'The library file could not be inspected.',
  [ERROR_LIBRARY_TAGS_FILE_MISSING]: 'The library file no longer exists.',
  [ERROR_LIBRARY_TAGS_WRITE_FAILED]: 'The library file tags could not be rewritten: {detail}',
  [ERROR_LIBRARY_TAGS_VERIFY_FAILED]: 'The library file failed verification after the tag rewrite.',
  [ERROR_LIBRARY_TAGS_ITEM_NOT_FOUND]: 'The tag migration item does not exist.',
  [ERROR_LIBRARY_TAGS_ITEM_SETTLED]: 'The tag migration item is already settled.',
  [ERROR_MUSIC_CONVERT_FAILED]: 'The track could not be converted. Try again.',
  [ERROR_MUSIC_CONVERT_UNREADABLE]:
    'The downloaded file has no readable audio. Retry to download it again.',
  [ERROR_MUSIC_DOWNLOAD_GONE]: 'This track download was discarded, deleted or replaced.',
  [ERROR_MUSIC_FILE_FAILED]: 'The track could not be saved to the library. Try again.',
  [ERROR_MUSIC_FILE_INPUT_MISSING]: 'The downloaded file was not found. Retry to download it again.',
  [ERROR_MUSIC_SCAN_FAILED]: 'The downloaded torrent could not be scanned. Try again.',
  [ERROR_MUSIC_RETAG_UNWRITABLE]: 'The file could not be written.',
  [ERROR_MUSIC_RETAG_AUDIO_CHANGED]:
    'The audio of the file changed while writing the tags; check it by hand.',
  [ERROR_MUSIC_RETAG_FAILED]: 'The tags could not be written.',
  [ERROR_MUSIC_RENAME_REFUSED]: 'The album folder could not be renamed; nothing was changed.',
  [ERROR_MUSIC_RENAME_FAILED]: 'The album folder could not be renamed.',
  [ERROR_MUSIC_CLEAN_REFUSED]: 'The file is not where Perceptor left it; it was not deleted.',
  [ERROR_MUSIC_CLEAN_FAILED]: 'The file could not be deleted.',
  [ERROR_MUSIC_SYNC_LINK_FAILED]: 'The files could not be linked for this phone.',
  [ERROR_MUSIC_SYNC_REBUILD_REFUSED]:
    'The phone folder holds something Perceptor did not put there; it was not touched.',
  [ERROR_MUSIC_SYNC_DEVICE_GONE]: 'The device was removed.',
  [ERROR_SUBTITLE_TRANSLATION_SOURCE_MISMATCH]:
    'The chosen track does not match the one in the file',
  [ERROR_SUBTITLE_TRANSLATION_SOURCE_UNREADABLE]: 'The source subtitle could not be read',
};

// Fills `{param}` placeholders in a message template with the corresponding
// value from `params`. A placeholder with no matching param is left as-is
// rather than silently dropped, so a missing param is visible in the row
// instead of producing a message with a hole in it.
export function renderMessage(
  key: string,
  params?: Record<string, string | number>,
): string {
  const template = messagesEn[key];
  if (!template) {
    throw new Error(`No English message registered for i18n key "${key}"`);
  }
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}
