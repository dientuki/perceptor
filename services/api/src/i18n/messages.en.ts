import { ERROR_KEYS } from '@/i18n/error-keys';

/**
 * English rendering for every key in `error-keys.ts`, keyed by the key string
 * itself (not the constant name), so a lookup by `extensions.i18n.key` at the
 * formatter or in a test needs no reverse mapping.
 *
 * `{param}` placeholders match the "Params" column of `spec.md`'s error tables
 * exactly — the factories in `i18n-error.ts` are responsible for supplying them.
 * This file only ever produces English (`api/plan.md` § Scope): translating a key
 * into another language is `web`'s job.
 */
export const MESSAGES_EN: Record<string, string> = {
  // auth
  [ERROR_KEYS.AUTH_UNAUTHENTICATED]: 'Not authenticated',
  [ERROR_KEYS.AUTH_SESSION_EXPIRED]: 'Your session expired, sign in again',
  [ERROR_KEYS.AUTH_INVALID_CREDENTIALS]: 'Invalid credentials',
  [ERROR_KEYS.AUTH_ACCOUNT_DISABLED]: 'Your account is disabled',
  [ERROR_KEYS.AUTH_ADMIN_REQUIRED]:
    'You do not have permission to manage users',

  // users
  [ERROR_KEYS.USER_USERNAME_TAKEN]: 'That username is already registered',
  [ERROR_KEYS.USER_NOT_FOUND]: 'User "{id}" not found',
  [ERROR_KEYS.USER_CANNOT_DISABLE_SELF]: 'You cannot disable your own user',
  [ERROR_KEYS.USER_CANNOT_DISABLE_LAST_ADMIN]:
    'You cannot disable the only administrator',
  [ERROR_KEYS.USER_CANNOT_DELETE_SELF]: 'You cannot delete your own user',
  [ERROR_KEYS.USER_CANNOT_DELETE_LAST_ADMIN]:
    'You cannot delete the only administrator',
  [ERROR_KEYS.USER_UNSUPPORTED_LOCALE]: 'Locale "{locale}" is not supported',

  // movies, shows, seasons, episodes
  [ERROR_KEYS.MOVIE_NOT_FOUND]: 'Movie {id} does not exist',
  [ERROR_KEYS.MOVIE_NOT_IN_CATALOG]:
    'We could not find that movie in the catalog',
  [ERROR_KEYS.MOVIE_ALREADY_COMPLETED]:
    'This movie is already downloaded. Confirm to replace the current file.',
  [ERROR_KEYS.SHOW_NOT_AVAILABLE]: 'Resource not available for this user',
  [ERROR_KEYS.SHOW_NOT_IN_CATALOG]:
    'We could not find that series in the catalog',
  [ERROR_KEYS.SEASON_NOT_FOUND]: 'Season {id} does not exist',
  [ERROR_KEYS.SEASON_ALREADY_COMPLETED]:
    'This season already has downloaded episodes. Confirm to replace the current files.',
  [ERROR_KEYS.EPISODE_NOT_FOUND]: 'Episode {id} does not exist',
  [ERROR_KEYS.EPISODE_ALREADY_COMPLETED]:
    'This episode is already downloaded. Confirm to replace the current file.',
  [ERROR_KEYS.MAGNET_ALREADY_ATTACHED]:
    'That magnet is already attached to «{title}»',
  [ERROR_KEYS.MAGNET_ALREADY_ATTACHED_SEASON]:
    'That magnet is already attached to «{show} Season {number}»',
  [ERROR_KEYS.MEDIA_UNSUPPORTED_TYPE]: 'Unsupported media type: {type}',
  [ERROR_KEYS.MEDIA_CATALOG_UNAVAILABLE]:
    'Could not reach the catalog. Check the TMDB API key.',
  [ERROR_KEYS.MEDIA_CATALOG_UNAUTHORIZED]:
    'TMDB rejected the configured API key.',
  [ERROR_KEYS.MEDIA_TYPE_DISABLED]: '{type} is disabled on this system',
  [ERROR_KEYS.MEDIA_SEARCH_UNAVAILABLE]: 'Search is disabled on this system',
  [ERROR_KEYS.MEDIA_SHORTS_DISABLED]: 'Shorts are disabled on this system',
  [ERROR_KEYS.MEDIA_REFRESH_IN_PROGRESS]:
    'This title is already being refreshed, try again in a moment',
  [ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE]:
    'Could not reach any music catalog. Try again in a while.',
  [ERROR_KEYS.MUSIC_NOT_FOUND]: 'The catalog has no such artist or album.',
  [ERROR_KEYS.MUSIC_INVALID_CATALOG_REFERENCE]: 'Invalid catalog reference.',
  [ERROR_KEYS.MUSIC_CATALOG_SOURCE_DISABLED]:
    'That catalog is not enabled on this installation.',
  [ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE]:
    'Could not reach {source}. Try again in a while.',
  [ERROR_KEYS.MUSIC_DISCOGS_UNAUTHORIZED]:
    'Discogs rejected the token configured in Settings → Music.',
  [ERROR_KEYS.MUSIC_NOT_AVAILABLE]: 'Resource not available for this user',
  [ERROR_KEYS.MUSIC_DISCOGRAPHY_REFRESH_IN_PROGRESS]:
    'A discography refresh for this artist is already running.',
  [ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED]: 'This album has only one edition.',
  [ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM]:
    'That edition does not belong to this album.',
  [ERROR_KEYS.MUSIC_ENRICHMENT_UNSUPPORTED]:
    'This album is not completed from MusicBrainz.',
  [ERROR_KEYS.MUSIC_ENRICHMENT_NOT_APPLICABLE]:
    'The selected edition already comes from MusicBrainz.',
  [ERROR_KEYS.MUSIC_ENRICHMENT_IN_PROGRESS]:
    'This album is already being searched on MusicBrainz.',
  [ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_INVALID]:
    'That link is not a MusicBrainz album. Paste the link of a release group or a release.',
  [ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_NOT_FOUND]:
    'MusicBrainz does not have that album.',
  [ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_NO_MATCH]:
    "No release of that MusicBrainz album matches this album's tracks.",
  [ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_TAKEN]:
    'That MusicBrainz album is already another album in the library.',
  [ERROR_KEYS.MUSIC_INVALID_YOUTUBE_LINK]: 'That is not a valid YouTube link.',
  [ERROR_KEYS.MUSIC_EDITION_LOCKED]:
    'The album started downloading while you switched its edition. Try again.',
  [ERROR_KEYS.MUSIC_DOWNLOAD_GONE]:
    'This track download was discarded, deleted or replaced.',
  [ERROR_KEYS.MUSIC_INVALID_COOKIES]:
    'The file is not a valid YouTube cookies.txt.',
  [ERROR_KEYS.MUSIC_NO_MATCH]:
    'This track was not found on YouTube Music. Pick a candidate or paste a link.',
  [ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED]:
    'YouTube is blocking downloads from this installation. Try again later.',
  [ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES]:
    'YouTube is blocking downloads even with cookies uploaded. They may have expired: upload new ones in Settings → Music.',
  [ERROR_KEYS.MUSIC_VIDEO_UNAVAILABLE]:
    'The chosen video is no longer available.',
  [ERROR_KEYS.MUSIC_AGE_RESTRICTED]:
    'YouTube asks to confirm age for this video. Upload a cookies.txt from an adult account in Settings → Music and press Retry.',
  [ERROR_KEYS.MUSIC_AGE_RESTRICTED_WITH_COOKIES]:
    'YouTube asks to confirm age even with cookies uploaded. They may have expired or the account cannot view this content: upload new ones in Settings → Music.',
  [ERROR_KEYS.MUSIC_DOWNLOAD_FAILED]: 'The track download failed.',
  [ERROR_KEYS.MUSIC_INTERRUPTED]:
    'The download was interrupted twice in a row.',
  [ERROR_KEYS.MUSIC_CONVERT_FAILED]:
    'The track could not be converted. Try again.',
  [ERROR_KEYS.MUSIC_CONVERT_UNREADABLE]:
    'The downloaded file has no readable audio. Retry to download it again.',
  [ERROR_KEYS.MUSIC_CONVERT_INTERRUPTED]:
    'The conversion was interrupted twice in a row.',
  [ERROR_KEYS.MUSIC_FILE_FAILED]:
    'The track could not be saved to the library. Try again.',
  [ERROR_KEYS.MUSIC_FILE_INPUT_MISSING]:
    'The downloaded file was not found. Retry to download it again.',
  [ERROR_KEYS.MUSIC_GENRES_INVALID]:
    'The genre list needs between 1 and 10 names of up to 191 characters.',
  [ERROR_KEYS.MUSIC_RETAG_RUNNING]:
    "This album's tags are already being updated.",
  [ERROR_KEYS.MUSIC_RETAG_BUSY]:
    'Some tracks of this album are still in progress. Wait for them to finish before updating the tags.',
  [ERROR_KEYS.MUSIC_RETAG_UNWRITABLE]: 'The file could not be written.',
  [ERROR_KEYS.MUSIC_RETAG_AUDIO_CHANGED]:
    "The file's audio changed while writing the tags; check it by hand.",
  [ERROR_KEYS.MUSIC_RETAG_FAILED]: 'The tags could not be written.',
  [ERROR_KEYS.MUSIC_RETAG_INTERRUPTED]: 'The tag update was interrupted.',
  [ERROR_KEYS.MUSIC_TITLE_INVALID]:
    'The title must be between 1 and 512 characters.',
  [ERROR_KEYS.MUSIC_TRACK_NOT_IN_ALBUM]:
    'That track is not on this album; refresh the page.',
  [ERROR_KEYS.MUSIC_ARTIST_NOT_IN_ALBUM]:
    'That artist is not listed on this album; refresh the page.',
  [ERROR_KEYS.MUSIC_READABLE_NAME_TOO_LONG]: '"{name}" is too long.',
  [ERROR_KEYS.MUSIC_TRACK_ARTISTS_COUNT]: 'Choose between 1 and 10 artists.',
  [ERROR_KEYS.MUSIC_TRACK_ARTIST_INVALID]:
    'The list holds an invalid artist; refresh the page.',
  [ERROR_KEYS.MUSIC_ARTIST_NOT_FOUND]:
    'That artist is no longer in Perceptor; choose another.',
  [ERROR_KEYS.MUSIC_TRACK_ARTIST_DUPLICATE]:
    'That artist is already in the list.',
  [ERROR_KEYS.MUSIC_COMPILATION_LOCKED]:
    'This album is by Various Artists in the catalog: it cannot be unmarked as a compilation.',
  [ERROR_KEYS.MUSIC_RENAME_TARGET_EXISTS]:
    'A folder with that name already exists in the library.',
  [ERROR_KEYS.MUSIC_RENAME_REFUSED]:
    'The album folder could not be renamed; nothing was changed.',
  [ERROR_KEYS.MUSIC_RENAME_FAILED]: 'The album folder could not be renamed.',
  [ERROR_KEYS.MUSIC_COVER_REWORK_RUNNING]:
    "The library's covers are already being redone.",
  [ERROR_KEYS.MUSIC_COVER_CHECK_RUNNING]:
    "The library's covers are already being checked.",
  [ERROR_KEYS.MUSIC_COVER_NOT_IMAGE]:
    'The file is not a JPEG, PNG or WebP image.',
  [ERROR_KEYS.MUSIC_COVER_TOO_LARGE]: 'The image is larger than 15 MB.',
  [ERROR_KEYS.MUSIC_COVER_NOT_SQUARE]:
    'The cover must be square (the image is {width} × {height}).',
  [ERROR_KEYS.MUSIC_COVER_TOO_SMALL]:
    'The cover must be at least 150 × 150 px (the image is {side} px).',
  [ERROR_KEYS.MUSIC_CLEAN_RUNNING]:
    "This album's files are already being deleted.",
  [ERROR_KEYS.MUSIC_CLEAN_TRACK_INVALID]:
    'One of the tracks does not belong to this album.',
  [ERROR_KEYS.MUSIC_CLEAN_NOTHING]:
    'There are no files from Perceptor to delete in this selection.',
  [ERROR_KEYS.MUSIC_CLEAN_BUSY]:
    'Some tracks of this album are still in progress. Wait for them to finish before deleting files.',
  [ERROR_KEYS.MUSIC_CLEAN_REFUSED]:
    'The file is not where Perceptor left it; it was not deleted.',
  [ERROR_KEYS.MUSIC_CLEAN_FAILED]: 'The file could not be deleted.',
  [ERROR_KEYS.MUSIC_CLEAN_INTERRUPTED]: 'The deletion was interrupted.',
  [ERROR_KEYS.MUSIC_FILE_INTERRUPTED]:
    'Saving to the library was interrupted twice in a row.',
  [ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID]:
    'Paste a Spotify link to a playlist, an album or a track (open.spotify.com/…).',
  [ERROR_KEYS.MUSIC_PLAYLIST_NOT_FOUND]:
    'Spotify does not show that link. It has to be public.',
  [ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE]:
    'The link could not be read from Spotify. Try again later.',
  [ERROR_KEYS.MUSIC_PLAYLIST_ENTRY_NOT_FOUND]:
    'That track is no longer in the playlist. Sync and try again.',
  [ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH]:
    'This track was not found on MusicBrainz.',
  [ERROR_KEYS.MUSIC_PLAYLIST_TRACK_NOT_IN_ALBUM]:
    'The album does not have this track in the chosen edition.',
  [ERROR_KEYS.MUSIC_SPOTIFY_ALBUM_NO_MATCH]:
    'This album was not found on MusicBrainz.',
  [ERROR_KEYS.MUSIC_ALBUM_SOURCE_BUSY]:
    'This album is already downloading. If you continue, that download is deleted and this torrent is used.',
  [ERROR_KEYS.MUSIC_TRACK_REPLACE_REQUIRED]:
    'This track already has a file in the library. If you continue, it is deleted and whatever is in progress for the track is cancelled.',
  [ERROR_KEYS.MUSIC_ALBUM_UPLOAD_OPEN]:
    'This album has an upload in progress. Finish or cancel it before choosing a file for one track.',
  [ERROR_KEYS.MUSIC_DISC_UPLOAD_OPEN]:
    'Disc {disc} has an upload in progress. Finish or cancel it before changing it.',
  [ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED]:
    'This album already has {files} files in the library. If you continue, they are deleted and whatever is in progress is cancelled.',
  [ERROR_KEYS.MUSIC_UPLOAD_NOT_AUDIO]:
    'Only audio files and .cue sheets are accepted.',
  [ERROR_KEYS.MUSIC_ALBUMS_REQUIRED]: 'Choose at least one album.',
  [ERROR_KEYS.MUSIC_ALBUMS_SOURCE_BUSY]:
    'Already downloading: {albums}. If you continue, those downloads are deleted and this torrent is used.',
  [ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE]:
    'This album is downloading by torrent. Wait for it to finish or delete that download.',
  [ERROR_KEYS.MUSIC_TORRENT_SELECTION_CLOSED]:
    'This torrent is no longer waiting for you to choose files.',
  [ERROR_KEYS.MUSIC_TORRENT_NO_AUDIO_SELECTED]:
    'Choose at least one audio file from the torrent.',
  [ERROR_KEYS.MUSIC_TORRENT_ALBUMS_WITHOUT_AUDIO]:
    'No chosen audio file belongs to: {albums}. Assign its folder to that album or remove it from this torrent.',
  [ERROR_KEYS.MUSIC_TORRENT_FOLDER_ASSIGNMENT_INVALID]:
    'That folder cannot be assigned to that album.',
  [ERROR_KEYS.MUSIC_TORRENT_NO_METADATA]:
    'The torrent did not get its metadata within 10 minutes. Try again or pick another one.',
  [ERROR_KEYS.MUSIC_CUE_IMAGE_UNSUPPORTED]:
    'This torrent holds the disc as a single file that is not FLAC. Only FLAC images can be split: pick another torrent.',
  [ERROR_KEYS.MUSIC_CUE_INVALID]:
    "This torrent's .cue is incomplete or does not match the audio: pick another torrent.",
  [ERROR_KEYS.MUSIC_TORRENT_NO_MATCH]:
    'No file in the torrent matches the album tracks.',
  [ERROR_KEYS.MUSIC_SCAN_FAILED]: 'Reading the torrent files failed.',
  [ERROR_KEYS.MUSIC_SCAN_INTERRUPTED]:
    'Reading the files was interrupted twice in a row.',
  [ERROR_KEYS.MUSIC_NOT_IN_TORRENT]: 'This track is not in the torrent.',
  [ERROR_KEYS.MUSIC_MANUAL_MATCH_UNAVAILABLE]:
    'This download does not accept files assigned by hand.',
  [ERROR_KEYS.MUSIC_MANUAL_MATCH_INVALID]:
    'Each file and each track can be chosen only once.',
  [ERROR_KEYS.MUSIC_MANUAL_MATCH_FILE_UNAVAILABLE]:
    'That file is no longer available to assign.',
  [ERROR_KEYS.MUSIC_MANUAL_MATCH_TRACK_UNAVAILABLE]:
    'That track no longer waits for a file.',
  [ERROR_KEYS.MUSIC_TORRENT_FILE_GONE]:
    'The file is no longer in the download folder.',
  [ERROR_KEYS.MUSIC_YOUTUBE_ALBUM_NO_MATCH]:
    'We could not find "{name}" by {artist} in the catalogs. Try searching for it by hand.',
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_TRACK_COUNT_MISMATCH]:
    'The playlist has {entries} tracks and this disc has {tracks}. No video was changed.',
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_REPLACE_CLEAN_FAILED]:
    'Not every file of the disc could be deleted; nothing was replaced. Check the album clean.',
  // Spec 162, REQ-5 REQ-6 REQ-15
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_VIDEO_NOT_VOD]:
    'That video is a live stream or has not premiered yet; it cannot be cut.',
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_COUNT_MISMATCH]:
    'The video marks {segments} tracks and this disc has {tracks}. Nothing was changed.',
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_DURATION_MISMATCH]:
    'Cut {position} ("{title}") lasts {segment} and the track lasts {track}. Nothing was changed.',
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_TRACK_DURATION_UNKNOWN]:
    'The video carries no track times and the length of some tracks is unknown; it cannot be cut.',
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_VIDEO_DURATION_MISMATCH]:
    'The video lasts {video} and the disc tracks add up to {tracks}; cutting by duration would not fit.',
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_NOTHING_TO_CONFIRM]:
    'There is nothing to confirm on this disc; refresh the page.',
  // Spec 162, REQ-19
  [ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID]:
    'Check cut {position}: it must start before it ends, not overlap another cut and stay inside the video.',
  [ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND]:
    'This album does not have that disc.',
  [ERROR_KEYS.MUSIC_NOT_NEW_RELEASE]: 'This album is no longer a new release.',
  [ERROR_KEYS.TMDB_LIST_INVALID_REFERENCE]: 'Not a TMDB list ID or link.',
  [ERROR_KEYS.TMDB_LIST_UNREADABLE]:
    'TMDB could not find the list, or it is not public.',
  [ERROR_KEYS.TMDB_LIST_ALREADY_ATTACHED]: 'This list is already attached.',
  [ERROR_KEYS.TMDB_LIST_NOT_FOUND]: 'The list does not exist.',

  // magnet parsing
  [ERROR_KEYS.MAGNET_NOT_A_MAGNET]: 'That does not look like a magnet link',
  [ERROR_KEYS.MAGNET_INVALID_INFOHASH]: 'The magnet has no valid infoHash',
  [ERROR_KEYS.MAGNET_V2_UNSUPPORTED]:
    'BitTorrent v2 magnets are not supported yet',

  // media-roots
  [ERROR_KEYS.MEDIA_ROOT_UNKNOWN]: 'Unknown media root: "{rootId}"',
  [ERROR_KEYS.MEDIA_ROOT_NOT_MOUNTED]:
    'Root "{label}" is not mounted in this container — check {envVar} in your .env and bring the stack back up',
  [ERROR_KEYS.MEDIA_ROOT_INVALID_PATH]: 'Invalid path',
  [ERROR_KEYS.MEDIA_ROOT_ABSOLUTE_PATH]:
    'The path for "{label}" must be relative to {hostPath}, not absolute',
  [ERROR_KEYS.MEDIA_ROOT_ESCAPES_ROOT]:
    'The path escapes "{label}" ({hostPath})',
  [ERROR_KEYS.MEDIA_ROOT_FOLDER_NOT_FOUND]:
    'Folder "{path}" does not exist in "{label}"',
  [ERROR_KEYS.MEDIA_ROOT_NOT_A_FOLDER]: '"{path}" is not a folder',

  // settings, languages, media-server, indexer
  [ERROR_KEYS.SETTING_NOT_EDITABLE]: 'Unknown or read-only setting: "{key}"',
  [ERROR_KEYS.SETTING_EXPECTED_BOOLEAN]: '"{key}" must be "true" or "false"',
  [ERROR_KEYS.SETTING_EXPECTED_INT]: '"{key}" must be a number',
  [ERROR_KEYS.SETTING_OUT_OF_RANGE]: '"{key}" must be between {min} and {max}',
  [ERROR_KEYS.SETTING_EXPECTED_ENUM]: '"{key}" must be one of: {options}',
  [ERROR_KEYS.SETTING_EXPECTED_ENUM_LIST]: '{key} may only contain: {options}',
  [ERROR_KEYS.SETTING_MISSING]:
    'Setting "{key}" is missing — configure it in Settings before encoding',
  [ERROR_KEYS.SETTING_EXPECTED_CRON]: '"{key}" must be a valid cron expression',
  [ERROR_KEYS.SETTING_EXPECTED_FOLDER_NAME]:
    '"{key}" must be a valid folder name, with no slashes',
  [ERROR_KEYS.SETTING_EXPECTED_ALBUM_ARTIST]:
    '"{key}" must be a text of 1 to 255 characters',
  [ERROR_KEYS.SETTING_PATH_DEVICES_OVERLAP]:
    'The devices folder cannot be inside the library or contain it',
  [ERROR_KEYS.SETTING_PATH_DEVICES_IN_USE]:
    'The devices folder cannot be changed while phones are linked',
  [ERROR_KEYS.LANGUAGE_DUPLICATE]: 'Language {tag} is repeated',
  [ERROR_KEYS.LANGUAGE_UNAVAILABLE]: 'Language {tag} is not available',
  [ERROR_KEYS.TORRENT_GROUP_NOT_FOUND]: 'Torrent group {id} does not exist',
  [ERROR_KEYS.TORRENT_GROUP_DUPLICATED]: 'Torrent group {id} is repeated',
  [ERROR_KEYS.TORRENT_GROUP_NAME_TAKEN]:
    'A torrent group named "{name}" already exists',
  [ERROR_KEYS.MEDIA_SERVER_UNKNOWN]: 'Unknown media server: "{id}"',
  [ERROR_KEYS.MEDIA_SERVER_NOT_CONFIGURED]:
    'Configure a media server before syncing the library.',
  [ERROR_KEYS.INDEXER_UNAVAILABLE]: 'Could not reach the indexer',
  [ERROR_KEYS.INDEXER_NO_INFOHASH]: 'Could not resolve an infoHash',
  [ERROR_KEYS.INDEXER_DEFINITION_NOT_ALLOWED]:
    "That indexer can't be added from Perceptor.",
  [ERROR_KEYS.INDEXER_TEST_FAILED]:
    "The indexer didn't respond to the test. Try again later or add it from Prowlarr.",
  [ERROR_KEYS.INDEXER_FLARESOLVERR_MISSING]:
    "FlareSolverr isn't set up in the indexer, so this site can't be reached.",
  [ERROR_KEYS.INDEXER_NOT_FOUND]: 'That indexer no longer exists.',
  [ERROR_KEYS.SEARCH_TARGET_AMBIGUOUS]: 'Specify a single search target',

  // media-sources, process-jobs, downloads
  [ERROR_KEYS.SOURCE_NOT_FOUND]: 'Media source {id} does not exist',
  [ERROR_KEYS.SOURCE_NO_TARGET]:
    'Media source {id} points at no movie, episode or season',
  [ERROR_KEYS.SOURCE_MATCH_NOT_REPORTED]:
    'matchedFilePath {filePath} is not in the reported file list',
  [ERROR_KEYS.SOURCE_SCAN_NO_VIDEO]:
    'Scan found no main video file: empty folder or no video',
  [ERROR_KEYS.SOURCE_SCAN_NO_DOWNLOADED_VIDEO]:
    'No video file in this download has any content — check which files are selected in the torrent client',
  [ERROR_KEYS.SOURCE_NO_DOWNLOAD_PATH]:
    'Completed with no download path recorded — cannot enqueue',
  [ERROR_KEYS.SOURCE_REPLACED]: 'Replaced by a new download',
  [ERROR_KEYS.SOURCE_SUPERSEDED]:
    'Another source of this title was already processing',
  [ERROR_KEYS.PROCESS_JOB_NOT_FOUND]: 'Process job {id} does not exist',
  [ERROR_KEYS.PROCESS_JOB_RECOVERY_EXHAUSTED]:
    'Automatic recovery for this encode has already been used once and failed again',
  [ERROR_KEYS.PROCESS_JOB_NOT_RESUMABLE]: 'This file cannot be retried',
  [ERROR_KEYS.PROCESS_JOB_NOT_DISCARDABLE]:
    'This file can no longer be discarded',
  [ERROR_KEYS.PROCESS_JOB_NOT_RUNNING]: 'This file is not being encoded',
  [ERROR_KEYS.ENCODE_DISCARDED]: 'Encode was discarded by the user',
  [ERROR_KEYS.ENCODE_STOPPED]: 'Encode was stopped by the user',
  [ERROR_KEYS.ENCODE_ALREADY_COMPLETED]: 'Encode already completed',
  [ERROR_KEYS.DOWNLOAD_NOT_A_TORRENT]:
    'This download has no associated torrent',
  [ERROR_KEYS.TORRENT_CLIENT_REJECTED]:
    'The torrent client rejected the request ({status})',
  [ERROR_KEYS.TORRENT_CLIENT_UNAUTHORIZED]:
    "The torrent client rejected Perceptor's credential: an administrator needs to check TORRENT_API_KEY",

  // uploads — GraphQL
  [ERROR_KEYS.UPLOAD_TARGET_AMBIGUOUS]:
    'Provide exactly one of movieId or episodeId',

  // uploads — REST
  [ERROR_KEYS.UPLOAD_TICKET_EXPIRED]: 'The upload ticket expired, try again',
  [ERROR_KEYS.UPLOAD_TICKET_WRONG_MOVIE]:
    'The upload ticket does not belong to this movie',
  [ERROR_KEYS.UPLOAD_TICKET_WRONG_EPISODE]:
    'The upload ticket does not belong to this episode',
  [ERROR_KEYS.UPLOAD_METADATA_INCOMPLETE]: 'Upload metadata is incomplete',
  [ERROR_KEYS.UPLOAD_SUPERSEDED]: 'Superseded by a newer upload',
  [ERROR_KEYS.UPLOAD_SESSION_NOT_FOUND]:
    'Upload session {id} does not exist or is already closed',
  [ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN]: 'The upload session is already closed',
  [ERROR_KEYS.UPLOAD_SESSION_EMPTY]: 'No file was uploaded to this session',
  [ERROR_KEYS.UPLOAD_SESSION_CLOSED]: 'The upload session is no longer open',
  [ERROR_KEYS.UPLOAD_TICKET_WRONG_SOURCE]:
    'The upload ticket does not belong to this session',

  // ffprobe-logs
  [ERROR_KEYS.FFPROBE_LOG_NOT_FOUND]: 'ffprobe log {id} does not exist',
  [ERROR_KEYS.FFPROBE_LOG_EMPTY_PAYLOAD]:
    'recordFfprobe requires a non-empty file and ffprobe payload',

  // Spec 101
  [ERROR_KEYS.SUBTITLE_EMBED_UNSUPPORTED_MEDIA_SERVER]:
    'Embedding subtitles requires Jellyfin as the media server.',
  [ERROR_KEYS.SUBTITLE_EMBED_MEDIA_SERVER_UNAVAILABLE]:
    'Could not reach Jellyfin. Try again in a while.',
  [ERROR_KEYS.SUBTITLE_EMBED_NO_FILE]: 'This title has no file in the library.',
  [ERROR_KEYS.SUBTITLE_EMBED_NOT_MKV]:
    'Subtitles can only be embedded in MKV files.',
  [ERROR_KEYS.SUBTITLE_EMBED_OUTSIDE_LIBRARY]:
    "The file is not inside Perceptor's library.",
  [ERROR_KEYS.SUBTITLE_EMBED_EMPTY_SELECTION]: 'Choose at least one subtitle.',
  [ERROR_KEYS.SUBTITLE_EMBED_MULTIPLE_DEFAULTS]:
    'Only one subtitle can be the default.',
  [ERROR_KEYS.SUBTITLE_EMBED_DUPLICATE_SUBTITLE]:
    'The same subtitle was chosen twice.',
  [ERROR_KEYS.SUBTITLE_EMBED_UNKNOWN_LANGUAGE]: 'Unknown language: {language}.',
  [ERROR_KEYS.SUBTITLE_EMBED_OFFSET_OUT_OF_RANGE]:
    'The offset must be between -600000 and 600000 ms.',
  [ERROR_KEYS.SUBTITLE_EMBED_STALE_LISTING]:
    "Jellyfin's subtitle list changed. Reopen the dialog.",
  [ERROR_KEYS.LIBRARY_PROBE_INVALID_TARGET]:
    'The library probe target is invalid.',
  [ERROR_KEYS.LIBRARY_PROBE_NOT_FOUND]: 'The title was not found.',
  [ERROR_KEYS.LIBRARY_PROBE_MEDIA_SERVER_UNAVAILABLE]:
    'The media server is unavailable.',
  [ERROR_KEYS.SUBTITLE_EMBED_UPLOAD_TOO_MANY]:
    'You can upload up to 8 subtitles at a time.',
  [ERROR_KEYS.SUBTITLE_EMBED_UPLOAD_NOT_SRT]:
    'Only .srt files can be uploaded.',
  [ERROR_KEYS.SUBTITLE_EMBED_UPLOAD_TOO_LARGE]:
    'Each subtitle can be up to 2 MB.',
  [ERROR_KEYS.SUBTITLE_EMBED_REPLACE_FORCED]:
    'A forced subtitle cannot replace the others.',
  [ERROR_KEYS.SUBTITLE_EMBED_UPLOAD_STAGING_FAILED]:
    'The uploaded subtitle could not be saved. Try again.',
  [ERROR_KEYS.SUBTITLE_EMBED_BUSY]:
    'This title has a download, encode or subtitle embed in progress.',
  [ERROR_KEYS.LIBRARY_TAGS_MIGRATION_RUNNING]:
    'A tag migration is already running.',
  [ERROR_KEYS.LIBRARY_TAGS_BUSY]:
    "This file's tags are being rewritten; try again in a moment.",
  [ERROR_KEYS.LIBRARY_TAGS_ITEM_NOT_FOUND]:
    'The migration item does not exist.',
  [ERROR_KEYS.LIBRARY_TAGS_ITEM_SETTLED]:
    'The migration item was already settled.',
  [ERROR_KEYS.LIBRARY_TAGS_FILE_MISSING]: 'The file was not found.',
  [ERROR_KEYS.LIBRARY_TAGS_WRITE_FAILED]: 'The file could not be written.',
  [ERROR_KEYS.LIBRARY_TAGS_VERIFY_FAILED]:
    'The rewritten file does not match the original; it was left unchanged.',
  [ERROR_KEYS.SUBTITLE_EMBED_SUBTITLE_UNREADABLE]:
    'One of the subtitles could not be read. The original file was not touched.',
  [ERROR_KEYS.SUBTITLE_EMBED_CHARSET_UNDETECTED]:
    "The subtitle's character encoding could not be detected.",
  [ERROR_KEYS.SUBTITLE_EMBED_REMUX_FAILED]:
    'mkvmerge failed to embed the subtitles. The original file was not touched.',
  [ERROR_KEYS.SUBTITLE_EMBED_VERIFY_FAILED]:
    'The generated file failed verification. The original was not touched.',
  [ERROR_KEYS.SUBTITLE_EMBED_NOT_WRITABLE]:
    'The worker cannot replace this file (folder or owner permissions).',
  [ERROR_KEYS.SUBTITLE_EMBED_INTERRUPTED]:
    'The embed was interrupted by a worker restart. Check the file before trying again.',
  [ERROR_KEYS.SUBTITLE_EMBED_SIDECAR_DELETE_FAILED]:
    'Subtitles embedded, but the external .srt could not be deleted. Delete it by hand or from Jellyfin.',
  [ERROR_KEYS.SUBTITLE_EMBED_JELLYFIN_REFRESH_FAILED]:
    'Subtitles embedded, but Jellyfin could not be notified. They will appear on its next scan.',

  // Spec 113, REQ-4
  [ERROR_KEYS.SUBTITLE_EMBED_SYNC_FAILED]:
    'The automatic offset of a subtitle could not be computed. The file was not touched.',
  [ERROR_KEYS.SUBTITLE_EMBED_SYNC_FRAMERATE_MISMATCH]:
    'A subtitle is from a release with a different framerate. The file was not touched.',
  [ERROR_KEYS.SUBTITLE_EMBED_SYNC_OFFSET_TOO_LARGE]:
    'A subtitle is too far out of sync to be fixed automatically. The file was not touched.',
  [ERROR_KEYS.SUBTITLE_EMBED_SYNC_INCOMPLETE]:
    'A subtitle only covers part of the file. The file was not touched.',
  [ERROR_KEYS.SUBTITLE_EMBED_SYNC_LOW_SCORE]:
    'A subtitle does not match this file. Try the manual offset. The file was not touched.',
  [ERROR_KEYS.SUBTITLE_EMBED_SYNC_NOT_FOUND]:
    'No automatic offset measurement is pending for that subtitle.',

  // Spec 103
  [ERROR_KEYS.SUBTITLE_SEARCH_UNSUPPORTED_MEDIA_SERVER]:
    'Subtitle search requires Jellyfin as the media server.',
  [ERROR_KEYS.SUBTITLE_SEARCH_SYNC_NOT_FOUND]:
    'Subtitle sync check {id} does not exist',
  [ERROR_KEYS.SUBTITLE_SEARCH_ITEM_NOT_FOUND]:
    'Jellyfin did not index the file in time; no subtitles were searched.',
  [ERROR_KEYS.SUBTITLE_SEARCH_MEDIA_SERVER_UNAVAILABLE]:
    'Could not reach the media server to locate the file.',
  [ERROR_KEYS.SUBTITLE_SEARCH_FETCH_FAILED]:
    'The subtitle could not be downloaded.',
  [ERROR_KEYS.SUBTITLE_SEARCH_SYNC_FAILED]:
    "The subtitle's synchronization could not be validated.",
  [ERROR_KEYS.SUBTITLE_SEARCH_FRAMERATE_MISMATCH]:
    'The subtitle is for a version with a different framerate.',
  [ERROR_KEYS.SUBTITLE_SEARCH_OFFSET_TOO_LARGE]:
    'The subtitle is too far out of sync.',
  [ERROR_KEYS.SUBTITLE_SEARCH_INCOMPLETE]:
    'The subtitle does not cover the whole file.',
  [ERROR_KEYS.SUBTITLE_SEARCH_LOW_SCORE]:
    'The subtitle does not match this file.',
  [ERROR_KEYS.SUBTITLE_SEARCH_INTERRUPTED]: 'The search was interrupted.',
  [ERROR_KEYS.SUBTITLE_SEARCH_SUPERSEDED]:
    'A newer delivery replaced this search.',
  [ERROR_KEYS.SUBTITLE_SEARCH_IN_PROGRESS]:
    'A subtitle search is already in progress for this title.',
  [ERROR_KEYS.SUBTITLE_SEARCH_NO_LANGUAGES]:
    'No subtitle languages are chosen for this title.',

  // Spec 107
  [ERROR_KEYS.SUBTITLE_SEARCH_PROVIDER_NOT_CONFIGURED]:
    'Subtitle search requires a configured subtitle provider in Settings → Subtitles.',
  [ERROR_KEYS.SUBTITLE_SEARCH_NO_LIBRARY_PATH]:
    "Perceptor doesn't know where this title's file is.",
  [ERROR_KEYS.SUBTITLE_SEARCH_PROBE_NOT_FOUND]:
    'Subtitle probe {id} does not exist or is not waiting',
  [ERROR_KEYS.SUBTITLE_SEARCH_PROVIDER_UNAUTHORIZED]:
    'The subtitle provider rejected the credentials.',
  [ERROR_KEYS.SUBTITLE_SEARCH_PROVIDER_UNAVAILABLE]:
    'Could not reach the subtitle provider.',
  [ERROR_KEYS.SUBTITLE_SEARCH_QUOTA_EXHAUSTED]:
    'The subtitle provider daily downloads are exhausted.',
  [ERROR_KEYS.SUBTITLE_SEARCH_PROBE_FAILED]:
    'The file could not be read to see which subtitles it has.',
  [ERROR_KEYS.SUBTITLE_SEARCH_WRONG_VARIANT]:
    'The subtitle found is in the other variant of the language.',
  [ERROR_KEYS.SUBTITLE_SEARCH_REPLACE_LANGUAGE_NOT_WANTED]:
    'That language is not one of the languages searched for this title.',
  [ERROR_KEYS.SUBTITLE_SEARCH_REPLACE_LANGUAGE_NOT_PRESENT]:
    'The file has no subtitle in that language to replace.',

  // Spec 121
  [ERROR_KEYS.SUBTITLE_SEARCH_NO_PROVIDER]:
    'No configured provider has subtitles in this language.',
  [ERROR_KEYS.SUBTITLE_SEARCH_ARCHIVE_UNUSABLE]:
    'The downloaded archive does not hold a single usable .srt subtitle.',
  [ERROR_KEYS.SUBTITLE_PROVIDER_INCOMPLETE]:
    'Fill in every field of the provider.',
  [ERROR_KEYS.SUBTITLE_PROVIDER_FIELD_NOT_ALLOWED]:
    'That field does not apply to this provider.',
  [ERROR_KEYS.SUBTITLE_PROVIDER_APP_KEY_MISSING]:
    'The OpenSubtitles API key is missing.',
  [ERROR_KEYS.SUBTITLE_PROVIDER_NOT_CONFIGURED]:
    'That provider is not configured.',
  [ERROR_KEYS.SUBTITLE_PROVIDER_LANGUAGE_UNSUPPORTED]:
    '{provider} has no subtitles in {languageTag}.',
  [ERROR_KEYS.SUBTITLE_PROVIDER_LANGUAGE_INVALID]:
    'That language entry is not valid: the provider must be configured and not be the default.',
  [ERROR_KEYS.SUBTITLE_PROVIDER_LANGUAGE_DUPLICATE]:
    'There are two entries for the same language.',

  // scheduler
  [ERROR_KEYS.SCHEDULE_TASK_NOT_FOUND]: 'Scheduled task not found',
  [ERROR_KEYS.SCHEDULE_TASK_ALREADY_RUNNING]:
    'This scheduled task is already running',
  [ERROR_KEYS.SCHEDULE_TASK_UNAVAILABLE]:
    'This task is not available: its content type is disabled',

  [ERROR_KEYS.DOWNLOAD_TORRENT_CLIENT_ERROR]:
    'The torrent client stopped the download ({state}): check disk space and permissions',
  [ERROR_KEYS.SOURCE_SCAN_FAILED]: 'The download could not be read: {detail}',
  [ERROR_KEYS.DOWNLOAD_RETRY_REPLACED]:
    'This item was replaced by another one and cannot be resumed',
  [ERROR_KEYS.DOWNLOAD_RETRY_SUPERSEDED]:
    'Another source of this title is already being processed',
  [ERROR_KEYS.DOWNLOAD_RETRY_UNAVAILABLE]:
    'Cannot resume: the download is missing on disk',
  [ERROR_KEYS.DOWNLOAD_RETRY_ENQUEUE_FAILED]:
    'The job could not be queued again, try again',

  [ERROR_KEYS.MUSIC_SYNC_UNAVAILABLE]:
    'Phone sync is not enabled on this system',
  [ERROR_KEYS.MUSIC_SYNC_DEVICE_ID_INVALID]:
    'The Syncthing device ID is not valid',
  [ERROR_KEYS.MUSIC_SYNC_DEVICE_TAKEN]: 'That device is already linked',
  [ERROR_KEYS.MUSIC_SYNC_DEVICE_IS_SERVER]:
    "That is Perceptor's own ID, not the phone's",
  [ERROR_KEYS.MUSIC_SYNC_DEVICE_NAME_INVALID]: 'Give the phone a name',
  [ERROR_KEYS.MUSIC_SYNC_DEVICE_NOT_FOUND]:
    'Resource not available for this user',
  [ERROR_KEYS.MUSIC_SYNC_DEVICE_GONE]: 'The device was removed',
  [ERROR_KEYS.MUSIC_SYNC_RULE_INVALID]: 'The rule is not valid',
  [ERROR_KEYS.MUSIC_SYNC_RULE_EXISTS]: 'That phone already has this',
  [ERROR_KEYS.MUSIC_SYNC_RULE_NOT_FOUND]:
    'Resource not available for this user',
  [ERROR_KEYS.MUSIC_SYNC_SYNCTHING_UNAVAILABLE]:
    'Syncthing could not be reached, try again in a while',
  [ERROR_KEYS.MUSIC_SYNC_LINK_FAILED]:
    'The files could not be linked for this phone',
  [ERROR_KEYS.MUSIC_SYNC_REBUILD_REFUSED]:
    'The phone folder holds something Perceptor did not put there; it was left untouched',
  [ERROR_KEYS.MUSIC_SYNC_REBUILD_INTERRUPTED]:
    'Preparing the phone folder was interrupted',
  // Spec 105
  [ERROR_KEYS.LLM_PROVIDER_NAME_EMPTY]: 'The provider name cannot be empty',
  [ERROR_KEYS.LLM_INVALID_BASE_URL]: 'The base URL is not valid',
  [ERROR_KEYS.LLM_PROVIDER_NAME_TAKEN]:
    'A provider with that name already exists',
  [ERROR_KEYS.LLM_MODEL_EMPTY]: 'The model cannot be empty',
  [ERROR_KEYS.LLM_MODEL_TAKEN]:
    'That model is already registered under this provider',
  [ERROR_KEYS.LLM_PROVIDER_NOT_FOUND]: 'The provider does not exist',
  [ERROR_KEYS.LLM_MODEL_NOT_FOUND]: 'The model does not exist',
  [ERROR_KEYS.LLM_RULE_INVALID]:
    'Line {line} of the {field} rules must read "from -> to (note)"',
  [ERROR_KEYS.LLM_RULE_TOO_LONG]:
    'Line {line} of the {field} rules cannot be longer than {max} characters',
  [ERROR_KEYS.LLM_RULES_TOO_MANY]:
    'The {field} rules cannot be more than {max}',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_UNAVAILABLE]:
    'Subtitle translation is not available on this installation',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_NOT_FOUND]: 'Subtitle translation not found',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_NO_LIBRARY_PATH]:
    'Perceptor does not know where the file of this title is',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_MEDIA_SERVER_UNAVAILABLE]:
    'The media server could not be reached to locate the file',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_NOT_FOUND]:
    'The source subtitle is no longer available',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_LANGUAGE_UNKNOWN]:
    'The language of the source subtitle is unknown',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_TARGET_NOT_FOUND]:
    'The target language does not exist',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_UPLOAD_TOO_MANY]:
    'Only one subtitle per upload can be translated',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_UPLOAD_FORCED]:
    'A forced subtitle cannot be translated',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_BUSY]:
    'A translation is already in progress for this title',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_MODEL_NOT_FOUND]:
    'The server does not have that model',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_PROVIDER_UNAVAILABLE]:
    'The model server could not be reached',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_INVALID_RESPONSE]:
    'The model returned an answer that does not match the original',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_MODEL_UNAVAILABLE]:
    'The model is no longer available',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_UPLOAD_NOT_EMBEDDED]:
    'The uploaded subtitle could not be embedded, so it was not translated',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_MISMATCH]:
    'The chosen track does not match the one in the file',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_UNREADABLE]:
    'The source subtitle could not be read',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_FILE_GONE]:
    'The library file changed; the translation was not embedded',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_BUSY]:
    'The title stayed busy and the translation could not be embedded',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_FAILED]:
    'Translated, but it could not be embedded in the file',
  [ERROR_KEYS.SUBTITLE_TRANSLATION_INTERRUPTED]:
    'The translation was interrupted',

  [ERROR_KEYS.CALENDAR_INVALID_DATE]: 'Invalid date: {value}',
  [ERROR_KEYS.CALENDAR_INVALID_RANGE]: 'Invalid calendar range',

  // class-validator DTO constraints
  [ERROR_KEYS.VALIDATION_SETTING_KEY_REQUIRED]: 'The key is required',
  [ERROR_KEYS.VALIDATION_SETTING_VALUE_REQUIRED]: 'The value is required',
  [ERROR_KEYS.VALIDATION_USER_ID_REQUIRED]: 'The user id is required',
  [ERROR_KEYS.VALIDATION_LOGIN_USERNAME_REQUIRED]: 'The username is required',
  [ERROR_KEYS.VALIDATION_LOGIN_PASSWORD_REQUIRED]: 'The password is required',
  [ERROR_KEYS.VALIDATION_USER_NAME_REQUIRED]: 'The name is required',
  [ERROR_KEYS.VALIDATION_USERNAME_MIN_LENGTH]:
    'The username must be at least 3 characters long',
  [ERROR_KEYS.VALIDATION_PASSWORD_MIN_LENGTH]:
    'The password must be at least 6 characters long',
  [ERROR_KEYS.VALIDATION_TORRENT_GROUP_NAME_REQUIRED]:
    'The torrent group name is required',
};
