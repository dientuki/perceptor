/**
 * The frozen error-key vocabulary from `docs/spec/features/018-ui-i18n/spec.md`'s
 * "GraphQL Contract Delta" error tables. `api` owns every key here; `worker`'s own
 * `error.encode.*` keys live in `worker` and are not transcribed here — the two
 * exceptions are `error.processJob.not_found`, `error.encode.discarded`, `error.encode.stopped` and `error.source.no_download_path` /
 * `error.source.no_target`, which `worker` reuses but `api` defines and owns.
 *
 * This is the read-only vocabulary the rest of the slice keys its throw sites
 * against — do not rename or add to it without amending `spec.md` first
 * (Constitution, Article VIII).
 */
export const ERROR_KEYS = {
  // auth
  AUTH_UNAUTHENTICATED: 'error.auth.unauthenticated',
  AUTH_SESSION_EXPIRED: 'error.auth.session_expired',
  AUTH_INVALID_CREDENTIALS: 'error.auth.invalid_credentials',
  AUTH_ACCOUNT_DISABLED: 'error.auth.account_disabled',
  AUTH_ADMIN_REQUIRED: 'error.auth.admin_required',

  // users
  USER_USERNAME_TAKEN: 'error.user.username_taken',
  USER_NOT_FOUND: 'error.user.not_found',
  USER_CANNOT_DISABLE_SELF: 'error.user.cannot_disable_self',
  USER_CANNOT_DISABLE_LAST_ADMIN: 'error.user.cannot_disable_last_admin',
  USER_CANNOT_DELETE_SELF: 'error.user.cannot_delete_self',
  USER_CANNOT_DELETE_LAST_ADMIN: 'error.user.cannot_delete_last_admin',
  USER_UNSUPPORTED_LOCALE: 'error.user.unsupported_locale',

  // movies, shows, seasons, episodes
  MOVIE_NOT_FOUND: 'error.movie.not_found',
  MOVIE_NOT_IN_CATALOG: 'error.movie.not_in_catalog',
  MOVIE_ALREADY_COMPLETED: 'error.movie.already_completed',
  SHOW_NOT_AVAILABLE: 'error.show.not_available',
  SHOW_NOT_IN_CATALOG: 'error.show.not_in_catalog',
  SEASON_NOT_FOUND: 'error.season.not_found',
  SEASON_ALREADY_COMPLETED: 'error.season.already_completed',
  EPISODE_NOT_FOUND: 'error.episode.not_found',
  EPISODE_ALREADY_COMPLETED: 'error.episode.already_completed',
  MAGNET_ALREADY_ATTACHED: 'error.magnet.already_attached',
  MAGNET_ALREADY_ATTACHED_SEASON: 'error.magnet.already_attached_season',
  MEDIA_UNSUPPORTED_TYPE: 'error.media.unsupported_type',
  MEDIA_CATALOG_UNAVAILABLE: 'error.media.catalog_unavailable',
  MEDIA_CATALOG_UNAUTHORIZED: 'error.media.catalog_unauthorized',
  MEDIA_TYPE_DISABLED: 'error.media.type_disabled',
  MEDIA_SEARCH_UNAVAILABLE: 'error.media.search_unavailable',
  MEDIA_SHORTS_DISABLED: 'error.media.shorts_disabled',
  MEDIA_REFRESH_IN_PROGRESS: 'error.media.refresh_in_progress',
  MUSIC_CATALOG_UNAVAILABLE: 'error.music.catalog_unavailable',
  MUSIC_NOT_FOUND: 'error.music.not_found',
  MUSIC_NOT_AVAILABLE: 'error.music.not_available',
  // Spec 145, REQ-10
  MUSIC_DISCOGRAPHY_REFRESH_IN_PROGRESS:
    'error.music.discography_refresh_in_progress',
  MUSIC_EDITION_NOT_IN_ALBUM: 'error.music.edition_not_in_album',
  MUSIC_EDITION_UNSUPPORTED: 'error.music.edition_unsupported',
  // Spec 148, REQ-9
  MUSIC_ENRICHMENT_UNSUPPORTED: 'error.music.enrichment_unsupported',
  MUSIC_ENRICHMENT_NOT_APPLICABLE: 'error.music.enrichment_not_applicable',
  MUSIC_ENRICHMENT_IN_PROGRESS: 'error.music.enrichment_in_progress',
  // Spec 167, REQ-2 REQ-3 REQ-5 REQ-6
  MUSIC_MUSICBRAINZ_LINK_INVALID: 'error.music.musicbrainz_link_invalid',
  MUSIC_MUSICBRAINZ_LINK_NOT_FOUND: 'error.music.musicbrainz_link_not_found',
  MUSIC_MUSICBRAINZ_LINK_NO_MATCH: 'error.music.musicbrainz_link_no_match',
  MUSIC_MUSICBRAINZ_LINK_TAKEN: 'error.music.musicbrainz_link_taken',
  // Spec 140, REQ-7
  MUSIC_INVALID_CATALOG_REFERENCE: 'error.music.invalid_catalog_reference',
  MUSIC_CATALOG_SOURCE_DISABLED: 'error.music.catalog_source_disabled',
  MUSIC_CATALOG_SOURCE_UNAVAILABLE: 'error.music.catalog_source_unavailable',
  MUSIC_DISCOGS_UNAUTHORIZED: 'error.music.discogs_unauthorized',
  // Spec 126
  MUSIC_INVALID_YOUTUBE_LINK: 'error.music.invalid_youtube_link',
  MUSIC_EDITION_LOCKED: 'error.music.edition_locked',
  MUSIC_DOWNLOAD_GONE: 'error.music.download_gone',
  MUSIC_INVALID_COOKIES: 'error.music.invalid_cookies',
  MUSIC_NO_MATCH: 'error.music.no_match',
  MUSIC_YOUTUBE_BLOCKED: 'error.music.youtube_blocked',
  MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES:
    'error.music.youtube_blocked_with_cookies',
  MUSIC_VIDEO_UNAVAILABLE: 'error.music.video_unavailable',
  // Spec 139, REQ-7
  MUSIC_AGE_RESTRICTED: 'error.music.age_restricted',
  MUSIC_AGE_RESTRICTED_WITH_COOKIES: 'error.music.age_restricted_with_cookies',
  MUSIC_DOWNLOAD_FAILED: 'error.music.download_failed',
  MUSIC_INTERRUPTED: 'error.music.interrupted',
  // Spec 127
  MUSIC_CONVERT_FAILED: 'error.music.convert_failed',
  MUSIC_CONVERT_UNREADABLE: 'error.music.convert_unreadable',
  MUSIC_CONVERT_INTERRUPTED: 'error.music.convert_interrupted',
  // Spec 128
  MUSIC_FILE_FAILED: 'error.music.file_failed',
  MUSIC_FILE_INPUT_MISSING: 'error.music.file_input_missing',
  MUSIC_FILE_INTERRUPTED: 'error.music.file_interrupted',
  // Spec 144, REQ-1 REQ-12 NFR-2 NFR-4
  MUSIC_GENRES_INVALID: 'error.music.genres_invalid',
  MUSIC_RETAG_RUNNING: 'error.music.retag_running',
  MUSIC_RETAG_BUSY: 'error.music.retag_busy',
  MUSIC_RETAG_UNWRITABLE: 'error.music.retag_unwritable',
  MUSIC_RETAG_AUDIO_CHANGED: 'error.music.retag_audio_changed',
  MUSIC_RETAG_FAILED: 'error.music.retag_failed',
  MUSIC_RETAG_INTERRUPTED: 'error.music.retag_interrupted',
  MUSIC_TITLE_INVALID: 'error.music.title_invalid',
  MUSIC_TRACK_NOT_IN_ALBUM: 'error.music.track_not_in_album',
  MUSIC_ARTIST_NOT_IN_ALBUM: 'error.music.artist_not_in_album',
  MUSIC_READABLE_NAME_TOO_LONG: 'error.music.readable_name_too_long',
  MUSIC_TRACK_ARTISTS_COUNT: 'error.music.track_artists_count',
  MUSIC_TRACK_ARTIST_INVALID: 'error.music.track_artist_invalid',
  MUSIC_ARTIST_NOT_FOUND: 'error.music.artist_not_found',
  MUSIC_TRACK_ARTIST_DUPLICATE: 'error.music.track_artist_duplicate',
  MUSIC_COMPILATION_LOCKED: 'error.music.compilation_locked',
  MUSIC_RENAME_TARGET_EXISTS: 'error.music.rename_target_exists',
  MUSIC_RENAME_REFUSED: 'error.music.rename_refused',
  MUSIC_RENAME_FAILED: 'error.music.rename_failed',
  // Spec 153, REQ-11
  MUSIC_COVER_REWORK_RUNNING: 'error.music.cover_rework_running',
  // Spec 182, REQ-8
  MUSIC_COVER_CHECK_RUNNING: 'error.music.cover_check_running',
  // Spec 174, REQ-8
  MUSIC_COVER_NOT_IMAGE: 'error.music.cover_not_image',
  MUSIC_COVER_TOO_LARGE: 'error.music.cover_too_large',
  MUSIC_COVER_NOT_SQUARE: 'error.music.cover_not_square',
  MUSIC_COVER_TOO_SMALL: 'error.music.cover_too_small',
  // Spec 146, REQ-7 REQ-9
  MUSIC_CLEAN_RUNNING: 'error.music.clean_running',
  MUSIC_CLEAN_TRACK_INVALID: 'error.music.clean_track_invalid',
  MUSIC_CLEAN_NOTHING: 'error.music.clean_nothing',
  MUSIC_CLEAN_BUSY: 'error.music.clean_busy',
  MUSIC_CLEAN_REFUSED: 'error.music.clean_refused',
  MUSIC_CLEAN_FAILED: 'error.music.clean_failed',
  MUSIC_CLEAN_INTERRUPTED: 'error.music.clean_interrupted',
  // Spec 129
  MUSIC_PLAYLIST_URL_INVALID: 'error.music.playlist_url_invalid',
  MUSIC_PLAYLIST_NOT_FOUND: 'error.music.playlist_not_found',
  MUSIC_PLAYLIST_UNAVAILABLE: 'error.music.playlist_unavailable',
  MUSIC_PLAYLIST_ENTRY_NOT_FOUND: 'error.music.playlist_entry_not_found',
  MUSIC_PLAYLIST_NO_MATCH: 'error.music.playlist_no_match',
  // Spec 162, REQ-5 REQ-6 REQ-15
  MUSIC_YOUTUBE_DISC_VIDEO_NOT_VOD: 'error.music.youtube_disc_video_not_vod',
  MUSIC_YOUTUBE_DISC_SEGMENT_COUNT_MISMATCH:
    'error.music.youtube_disc_segment_count_mismatch',
  MUSIC_YOUTUBE_DISC_SEGMENT_DURATION_MISMATCH:
    'error.music.youtube_disc_segment_duration_mismatch',
  MUSIC_YOUTUBE_DISC_TRACK_DURATION_UNKNOWN:
    'error.music.youtube_disc_track_duration_unknown',
  MUSIC_YOUTUBE_DISC_VIDEO_DURATION_MISMATCH:
    'error.music.youtube_disc_video_duration_mismatch',
  MUSIC_YOUTUBE_DISC_NOTHING_TO_CONFIRM:
    'error.music.youtube_disc_nothing_to_confirm',
  // Spec 162, REQ-19
  MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID:
    'error.music.youtube_disc_segments_invalid',
  MUSIC_PLAYLIST_TRACK_NOT_IN_ALBUM: 'error.music.playlist_track_not_in_album',
  // Spec 129, REQ-15
  MUSIC_SPOTIFY_ALBUM_NO_MATCH: 'error.music.spotify_album_no_match',
  // Spec 131
  MUSIC_ALBUM_SOURCE_BUSY: 'error.music.album_source_busy',
  MUSIC_ALBUM_TORRENT_ACTIVE: 'error.music.album_torrent_active',
  // Spec 170
  MUSIC_TRACK_REPLACE_REQUIRED: 'error.music.track_replace_required',
  MUSIC_ALBUM_UPLOAD_OPEN: 'error.music.album_upload_open',
  // Spec 172
  MUSIC_DISC_UPLOAD_OPEN: 'error.music.disc_upload_open',
  // Spec 132
  MUSIC_ALBUMS_REQUIRED: 'error.music.albums_required',
  MUSIC_ALBUMS_SOURCE_BUSY: 'error.music.albums_source_busy',
  MUSIC_TORRENT_SELECTION_CLOSED: 'error.music.torrent_selection_closed',
  MUSIC_TORRENT_NO_AUDIO_SELECTED: 'error.music.torrent_no_audio_selected',
  // Spec 132, T025
  MUSIC_TORRENT_ALBUMS_WITHOUT_AUDIO:
    'error.music.torrent_albums_without_audio',
  MUSIC_TORRENT_FOLDER_ASSIGNMENT_INVALID:
    'error.music.torrent_folder_assignment_invalid',
  MUSIC_TORRENT_NO_METADATA: 'error.music.torrent_no_metadata',
  MUSIC_CUE_IMAGE_UNSUPPORTED: 'error.music.cue_image_unsupported',
  MUSIC_CUE_INVALID: 'error.music.cue_invalid',
  MUSIC_TORRENT_NO_MATCH: 'error.music.torrent_no_match',
  MUSIC_SCAN_FAILED: 'error.music.scan_failed',
  MUSIC_SCAN_INTERRUPTED: 'error.music.scan_interrupted',
  MUSIC_NOT_IN_TORRENT: 'error.music.not_in_torrent',
  // Spec 165
  MUSIC_MANUAL_MATCH_UNAVAILABLE: 'error.music.manual_match_unavailable',
  MUSIC_MANUAL_MATCH_INVALID: 'error.music.manual_match_invalid',
  MUSIC_MANUAL_MATCH_FILE_UNAVAILABLE:
    'error.music.manual_match_file_unavailable',
  MUSIC_MANUAL_MATCH_TRACK_UNAVAILABLE:
    'error.music.manual_match_track_unavailable',
  MUSIC_TORRENT_FILE_GONE: 'error.music.torrent_file_gone',
  // Spec 147, REQ-4 REQ-7
  MUSIC_ALBUM_REPLACE_REQUIRED: 'error.music.album_replace_required',
  MUSIC_UPLOAD_NOT_AUDIO: 'error.music.upload_not_audio',
  // Spec 161
  MUSIC_YOUTUBE_ALBUM_NO_MATCH: 'error.music.youtube_album_no_match',
  MUSIC_YOUTUBE_DISC_TRACK_COUNT_MISMATCH:
    'error.music.youtube_disc_track_count_mismatch',
  MUSIC_YOUTUBE_DISC_REPLACE_CLEAN_FAILED:
    'error.music.youtube_disc_replace_clean_failed',
  MUSIC_ALBUM_DISC_NOT_FOUND: 'error.music.album_disc_not_found',
  // Spec 155, REQ-3
  MUSIC_NOT_NEW_RELEASE: 'error.music.not_new_release',

  // tmdb-lists (services/api/src/tmdb-lists/)
  TMDB_LIST_INVALID_REFERENCE: 'error.tmdbList.invalid_reference',
  TMDB_LIST_UNREADABLE: 'error.tmdbList.unreadable',
  TMDB_LIST_ALREADY_ATTACHED: 'error.tmdbList.already_attached',
  TMDB_LIST_NOT_FOUND: 'error.tmdbList.not_found',

  // magnet parsing (services/api/src/clients/torrent/magnet.ts)
  MAGNET_NOT_A_MAGNET: 'error.magnet.not_a_magnet',
  MAGNET_INVALID_INFOHASH: 'error.magnet.invalid_infohash',
  MAGNET_V2_UNSUPPORTED: 'error.magnet.v2_unsupported',

  // media-roots
  MEDIA_ROOT_UNKNOWN: 'error.mediaRoot.unknown',
  MEDIA_ROOT_NOT_MOUNTED: 'error.mediaRoot.not_mounted',
  MEDIA_ROOT_INVALID_PATH: 'error.mediaRoot.invalid_path',
  MEDIA_ROOT_ABSOLUTE_PATH: 'error.mediaRoot.absolute_path',
  MEDIA_ROOT_ESCAPES_ROOT: 'error.mediaRoot.escapes_root',
  MEDIA_ROOT_FOLDER_NOT_FOUND: 'error.mediaRoot.folder_not_found',
  MEDIA_ROOT_NOT_A_FOLDER: 'error.mediaRoot.not_a_folder',

  // settings, languages, media-server, indexer
  SETTING_NOT_EDITABLE: 'error.setting.not_editable',
  SETTING_EXPECTED_BOOLEAN: 'error.setting.expected_boolean',
  SETTING_EXPECTED_INT: 'error.setting.expected_int',
  SETTING_EXPECTED_ENUM: 'error.setting.expected_enum',
  SETTING_EXPECTED_ENUM_LIST: 'error.setting.expected_enum_list',
  SETTING_MISSING: 'error.setting.missing',
  SETTING_EXPECTED_CRON: 'error.setting.expected_cron',
  // Spec 128, REQ-1
  SETTING_EXPECTED_FOLDER_NAME: 'error.setting.expected_folder_name',
  // Spec 154, REQ-5
  SETTING_EXPECTED_ALBUM_ARTIST: 'error.setting.expected_album_artist',
  // Spec 138, NFR-2
  SETTING_OUT_OF_RANGE: 'error.setting.out_of_range',
  // Spec 156, NFR-2
  SETTING_PATH_DEVICES_OVERLAP: 'error.settings.path_devices_overlap',
  SETTING_PATH_DEVICES_IN_USE: 'error.settings.path_devices_in_use',
  LANGUAGE_DUPLICATE: 'error.language.duplicate',
  LANGUAGE_UNAVAILABLE: 'error.language.unavailable',
  TORRENT_GROUP_NOT_FOUND: 'error.torrent_group.not_found',
  TORRENT_GROUP_DUPLICATED: 'error.torrent_group.duplicated',
  TORRENT_GROUP_NAME_TAKEN: 'error.torrent_group.name_taken',
  MEDIA_SERVER_UNKNOWN: 'error.mediaServer.unknown',
  MEDIA_SERVER_NOT_CONFIGURED: 'error.mediaServer.not_configured',
  INDEXER_UNAVAILABLE: 'error.indexer.unavailable',
  INDEXER_NO_INFOHASH: 'error.indexer.no_infohash',
  INDEXER_DEFINITION_NOT_ALLOWED: 'error.indexer.definition_not_allowed',
  INDEXER_TEST_FAILED: 'error.indexer.test_failed',
  INDEXER_FLARESOLVERR_MISSING: 'error.indexer.flaresolverr_missing',
  INDEXER_NOT_FOUND: 'error.indexer.not_found',
  SEARCH_TARGET_AMBIGUOUS: 'error.search.target_ambiguous',

  // media-sources, process-jobs, downloads
  SOURCE_NOT_FOUND: 'error.source.not_found',
  SOURCE_NO_TARGET: 'error.source.no_target',
  SOURCE_MATCH_NOT_REPORTED: 'error.source.match_not_reported',
  SOURCE_SCAN_NO_VIDEO: 'error.source.scan_no_video',
  SOURCE_SCAN_NO_DOWNLOADED_VIDEO: 'error.source.scan_no_downloaded_video',
  SOURCE_NO_DOWNLOAD_PATH: 'error.source.no_download_path',
  SOURCE_REPLACED: 'error.source.replaced',
  SOURCE_SUPERSEDED: 'error.source.superseded',
  PROCESS_JOB_NOT_FOUND: 'error.processJob.not_found',
  PROCESS_JOB_RECOVERY_EXHAUSTED: 'error.processJob.recovery_exhausted',
  PROCESS_JOB_NOT_RESUMABLE: 'error.processJob.not_resumable',
  PROCESS_JOB_NOT_DISCARDABLE: 'error.processJob.not_discardable',
  PROCESS_JOB_NOT_RUNNING: 'error.processJob.not_running',
  ENCODE_DISCARDED: 'error.encode.discarded',
  ENCODE_STOPPED: 'error.encode.stopped',
  ENCODE_ALREADY_COMPLETED: 'error.encode.already_completed',
  DOWNLOAD_NOT_A_TORRENT: 'error.download.not_a_torrent',
  TORRENT_CLIENT_REJECTED: 'error.download.torrent_client_rejected',
  TORRENT_CLIENT_UNAUTHORIZED: 'error.download.torrent_client_unauthorized',

  // uploads — GraphQL
  UPLOAD_TARGET_AMBIGUOUS: 'error.upload.target_ambiguous',

  // uploads — REST (`UploadHttpError`, services/api/src/uploads/uploads.service.ts)
  UPLOAD_TICKET_EXPIRED: 'error.upload.ticket_expired',
  UPLOAD_TICKET_WRONG_MOVIE: 'error.upload.ticket_wrong_movie',
  UPLOAD_TICKET_WRONG_EPISODE: 'error.upload.ticket_wrong_episode',
  UPLOAD_METADATA_INCOMPLETE: 'error.upload.metadata_incomplete',
  UPLOAD_SUPERSEDED: 'error.upload.superseded',
  UPLOAD_SESSION_NOT_FOUND: 'error.upload.session_not_found',
  UPLOAD_SESSION_NOT_OPEN: 'error.upload.session_not_open',
  UPLOAD_SESSION_EMPTY: 'error.upload.session_empty',
  UPLOAD_SESSION_CLOSED: 'error.upload.session_closed',
  UPLOAD_TICKET_WRONG_SOURCE: 'error.upload.ticket_wrong_source',

  // ffprobe-logs
  FFPROBE_LOG_NOT_FOUND: 'error.ffprobeLog.not_found',
  FFPROBE_LOG_EMPTY_PAYLOAD: 'error.ffprobeLog.empty_payload',

  // scheduler
  SCHEDULE_TASK_NOT_FOUND: 'error.schedule.task_not_found',
  SCHEDULE_TASK_ALREADY_RUNNING: 'error.schedule.task_already_running',
  SCHEDULE_TASK_UNAVAILABLE: 'error.schedule.task_unavailable',

  DOWNLOAD_TORRENT_CLIENT_ERROR: 'error.download.torrent_client_error',
  SOURCE_SCAN_FAILED: 'error.source.scan_failed',
  DOWNLOAD_RETRY_REPLACED: 'error.download.retry_replaced',
  DOWNLOAD_RETRY_SUPERSEDED: 'error.download.retry_superseded',
  DOWNLOAD_RETRY_UNAVAILABLE: 'error.download.retry_unavailable',
  DOWNLOAD_RETRY_ENQUEUE_FAILED: 'error.download.retry_enqueue_failed',

  // Spec 101
  SUBTITLE_EMBED_UNSUPPORTED_MEDIA_SERVER:
    'error.subtitleEmbed.unsupported_media_server',
  SUBTITLE_EMBED_MEDIA_SERVER_UNAVAILABLE:
    'error.subtitleEmbed.media_server_unavailable',
  SUBTITLE_EMBED_NO_FILE: 'error.subtitleEmbed.no_file',
  SUBTITLE_EMBED_NOT_MKV: 'error.subtitleEmbed.not_mkv',
  SUBTITLE_EMBED_OUTSIDE_LIBRARY: 'error.subtitleEmbed.outside_library',
  SUBTITLE_EMBED_EMPTY_SELECTION: 'error.subtitleEmbed.empty_selection',
  SUBTITLE_EMBED_MULTIPLE_DEFAULTS: 'error.subtitleEmbed.multiple_defaults',
  SUBTITLE_EMBED_DUPLICATE_SUBTITLE: 'error.subtitleEmbed.duplicate_subtitle',
  SUBTITLE_EMBED_UNKNOWN_LANGUAGE: 'error.subtitleEmbed.unknown_language',
  SUBTITLE_EMBED_OFFSET_OUT_OF_RANGE: 'error.subtitleEmbed.offset_out_of_range',
  SUBTITLE_EMBED_STALE_LISTING: 'error.subtitleEmbed.stale_listing',
  LIBRARY_PROBE_INVALID_TARGET: 'error.libraryProbe.invalid_target',
  LIBRARY_PROBE_NOT_FOUND: 'error.libraryProbe.not_found',
  LIBRARY_PROBE_MEDIA_SERVER_UNAVAILABLE:
    'error.libraryProbe.media_server_unavailable',
  SUBTITLE_EMBED_BUSY: 'error.subtitleEmbed.busy',
  // Spec 123, REQ-17 REQ-19
  LIBRARY_TAGS_MIGRATION_RUNNING: 'error.libraryTags.migration_running',
  LIBRARY_TAGS_BUSY: 'error.libraryTags.busy',
  LIBRARY_TAGS_ITEM_NOT_FOUND: 'error.libraryTags.item_not_found',
  LIBRARY_TAGS_ITEM_SETTLED: 'error.libraryTags.item_settled',
  LIBRARY_TAGS_FILE_MISSING: 'error.libraryTags.file_missing',
  LIBRARY_TAGS_WRITE_FAILED: 'error.libraryTags.write_failed',
  LIBRARY_TAGS_VERIFY_FAILED: 'error.libraryTags.verify_failed',
  SUBTITLE_EMBED_SUBTITLE_UNREADABLE: 'error.subtitleEmbed.subtitle_unreadable',
  SUBTITLE_EMBED_CHARSET_UNDETECTED: 'error.subtitleEmbed.charset_undetected',
  SUBTITLE_EMBED_REMUX_FAILED: 'error.subtitleEmbed.remux_failed',
  SUBTITLE_EMBED_VERIFY_FAILED: 'error.subtitleEmbed.verify_failed',
  SUBTITLE_EMBED_NOT_WRITABLE: 'error.subtitleEmbed.not_writable',
  SUBTITLE_EMBED_INTERRUPTED: 'error.subtitleEmbed.interrupted',
  SUBTITLE_EMBED_SIDECAR_DELETE_FAILED:
    'error.subtitleEmbed.sidecar_delete_failed',
  SUBTITLE_EMBED_JELLYFIN_REFRESH_FAILED:
    'error.subtitleEmbed.jellyfin_refresh_failed',

  // Spec 113, REQ-4
  SUBTITLE_EMBED_SYNC_FAILED: 'error.subtitleEmbed.sync_failed',
  SUBTITLE_EMBED_SYNC_FRAMERATE_MISMATCH:
    'error.subtitleEmbed.sync_framerate_mismatch',
  SUBTITLE_EMBED_SYNC_OFFSET_TOO_LARGE:
    'error.subtitleEmbed.sync_offset_too_large',
  SUBTITLE_EMBED_SYNC_INCOMPLETE: 'error.subtitleEmbed.sync_incomplete',
  SUBTITLE_EMBED_SYNC_LOW_SCORE: 'error.subtitleEmbed.sync_low_score',
  SUBTITLE_EMBED_SYNC_NOT_FOUND: 'error.subtitleEmbed.sync_not_found',

  // Spec 124, REQ-4 REQ-9 REQ-12
  SUBTITLE_EMBED_UPLOAD_TOO_MANY: 'error.subtitleEmbed.upload_too_many',
  SUBTITLE_EMBED_UPLOAD_NOT_SRT: 'error.subtitleEmbed.upload_not_srt',
  SUBTITLE_EMBED_UPLOAD_TOO_LARGE: 'error.subtitleEmbed.upload_too_large',
  SUBTITLE_EMBED_REPLACE_FORCED: 'error.subtitleEmbed.replace_forced',
  SUBTITLE_EMBED_UPLOAD_STAGING_FAILED:
    'error.subtitleEmbed.upload_staging_failed',

  // Spec 103
  SUBTITLE_SEARCH_UNSUPPORTED_MEDIA_SERVER:
    'error.subtitleSearch.unsupported_media_server',
  SUBTITLE_SEARCH_SYNC_NOT_FOUND: 'error.subtitleSearch.sync_not_found',
  SUBTITLE_SEARCH_ITEM_NOT_FOUND: 'error.subtitleSearch.item_not_found',
  SUBTITLE_SEARCH_MEDIA_SERVER_UNAVAILABLE:
    'error.subtitleSearch.media_server_unavailable',
  SUBTITLE_SEARCH_FETCH_FAILED: 'error.subtitleSearch.fetch_failed',
  SUBTITLE_SEARCH_SYNC_FAILED: 'error.subtitleSearch.sync_failed',
  SUBTITLE_SEARCH_FRAMERATE_MISMATCH: 'error.subtitleSearch.framerate_mismatch',
  SUBTITLE_SEARCH_OFFSET_TOO_LARGE: 'error.subtitleSearch.offset_too_large',
  SUBTITLE_SEARCH_INCOMPLETE: 'error.subtitleSearch.incomplete',
  SUBTITLE_SEARCH_LOW_SCORE: 'error.subtitleSearch.low_score',
  SUBTITLE_SEARCH_INTERRUPTED: 'error.subtitleSearch.interrupted',
  SUBTITLE_SEARCH_SUPERSEDED: 'error.subtitleSearch.superseded',
  SUBTITLE_SEARCH_IN_PROGRESS: 'error.subtitleSearch.in_progress',
  SUBTITLE_SEARCH_NO_LANGUAGES: 'error.subtitleSearch.no_languages',

  // Spec 107
  SUBTITLE_SEARCH_PROVIDER_NOT_CONFIGURED:
    'error.subtitleSearch.provider_not_configured',
  SUBTITLE_SEARCH_NO_LIBRARY_PATH: 'error.subtitleSearch.no_library_path',
  SUBTITLE_SEARCH_PROBE_NOT_FOUND: 'error.subtitleSearch.probe_not_found',
  SUBTITLE_SEARCH_PROVIDER_UNAUTHORIZED:
    'error.subtitleSearch.provider_unauthorized',
  SUBTITLE_SEARCH_PROVIDER_UNAVAILABLE:
    'error.subtitleSearch.provider_unavailable',
  SUBTITLE_SEARCH_QUOTA_EXHAUSTED: 'error.subtitleSearch.quota_exhausted',
  SUBTITLE_SEARCH_PROBE_FAILED: 'error.subtitleSearch.probe_failed',

  // Spec 118, REQ-15
  SUBTITLE_SEARCH_WRONG_VARIANT: 'error.subtitleSearch.wrong_variant',

  // Spec 119, REQ-3
  SUBTITLE_SEARCH_REPLACE_LANGUAGE_NOT_WANTED:
    'error.subtitleSearch.replace_language_not_wanted',
  SUBTITLE_SEARCH_REPLACE_LANGUAGE_NOT_PRESENT:
    'error.subtitleSearch.replace_language_not_present',

  // Spec 121
  SUBTITLE_SEARCH_NO_PROVIDER: 'error.subtitleSearch.no_provider',
  SUBTITLE_SEARCH_ARCHIVE_UNUSABLE: 'error.subtitleSearch.archive_unusable',
  SUBTITLE_PROVIDER_INCOMPLETE: 'error.subtitleProvider.incomplete',
  SUBTITLE_PROVIDER_FIELD_NOT_ALLOWED:
    'error.subtitleProvider.field_not_allowed',
  SUBTITLE_PROVIDER_APP_KEY_MISSING: 'error.subtitleProvider.app_key_missing',
  SUBTITLE_PROVIDER_NOT_CONFIGURED: 'error.subtitleProvider.not_configured',
  SUBTITLE_PROVIDER_LANGUAGE_UNSUPPORTED:
    'error.subtitleProvider.language_unsupported',
  SUBTITLE_PROVIDER_LANGUAGE_INVALID: 'error.subtitleProvider.language_invalid',
  SUBTITLE_PROVIDER_LANGUAGE_DUPLICATE:
    'error.subtitleProvider.language_duplicate',

  // Spec 156, GraphQL Contract Delta
  MUSIC_SYNC_UNAVAILABLE: 'error.musicSync.unavailable',
  MUSIC_SYNC_DEVICE_ID_INVALID: 'error.musicSync.device_id_invalid',
  MUSIC_SYNC_DEVICE_TAKEN: 'error.musicSync.device_taken',
  MUSIC_SYNC_DEVICE_IS_SERVER: 'error.musicSync.device_is_server',
  MUSIC_SYNC_DEVICE_NAME_INVALID: 'error.musicSync.device_name_invalid',
  MUSIC_SYNC_DEVICE_NOT_FOUND: 'error.musicSync.device_not_found',
  MUSIC_SYNC_DEVICE_GONE: 'error.musicSync.device_gone',
  MUSIC_SYNC_RULE_INVALID: 'error.musicSync.rule_invalid',
  MUSIC_SYNC_RULE_EXISTS: 'error.musicSync.rule_exists',
  MUSIC_SYNC_RULE_NOT_FOUND: 'error.musicSync.rule_not_found',
  MUSIC_SYNC_SYNCTHING_UNAVAILABLE: 'error.musicSync.syncthing_unavailable',
  MUSIC_SYNC_LINK_FAILED: 'error.musicSync.link_failed',
  MUSIC_SYNC_REBUILD_REFUSED: 'error.musicSync.rebuild_refused',
  MUSIC_SYNC_REBUILD_INTERRUPTED: 'error.musicSync.rebuild_interrupted',
  // Spec 105, GraphQL Contract Delta
  LLM_PROVIDER_NAME_EMPTY: 'error.llm.provider_name_empty',
  LLM_INVALID_BASE_URL: 'error.llm.invalid_base_url',
  LLM_PROVIDER_NAME_TAKEN: 'error.llm.provider_name_taken',
  LLM_MODEL_EMPTY: 'error.llm.model_empty',
  LLM_MODEL_TAKEN: 'error.llm.model_taken',
  LLM_PROVIDER_NOT_FOUND: 'error.llm.provider_not_found',
  LLM_MODEL_NOT_FOUND: 'error.llm.model_not_found',
  LLM_RULE_INVALID: 'error.llm.rule_invalid',
  LLM_RULE_TOO_LONG: 'error.llm.rule_too_long',
  LLM_RULES_TOO_MANY: 'error.llm.rules_too_many',
  SUBTITLE_TRANSLATION_UNAVAILABLE: 'error.subtitleTranslation.unavailable',
  SUBTITLE_TRANSLATION_NOT_FOUND: 'error.subtitleTranslation.not_found',
  SUBTITLE_TRANSLATION_NO_LIBRARY_PATH:
    'error.subtitleTranslation.no_library_path',
  SUBTITLE_TRANSLATION_MEDIA_SERVER_UNAVAILABLE:
    'error.subtitleTranslation.media_server_unavailable',
  SUBTITLE_TRANSLATION_SOURCE_NOT_FOUND:
    'error.subtitleTranslation.source_not_found',
  SUBTITLE_TRANSLATION_SOURCE_LANGUAGE_UNKNOWN:
    'error.subtitleTranslation.source_language_unknown',
  SUBTITLE_TRANSLATION_TARGET_NOT_FOUND:
    'error.subtitleTranslation.target_not_found',
  SUBTITLE_TRANSLATION_UPLOAD_TOO_MANY:
    'error.subtitleTranslation.upload_too_many',
  SUBTITLE_TRANSLATION_UPLOAD_FORCED: 'error.subtitleTranslation.upload_forced',
  SUBTITLE_TRANSLATION_BUSY: 'error.subtitleTranslation.busy',
  SUBTITLE_TRANSLATION_MODEL_NOT_FOUND:
    'error.subtitleTranslation.model_not_found',
  SUBTITLE_TRANSLATION_PROVIDER_UNAVAILABLE:
    'error.subtitleTranslation.provider_unavailable',
  SUBTITLE_TRANSLATION_INVALID_RESPONSE:
    'error.subtitleTranslation.invalid_response',
  SUBTITLE_TRANSLATION_MODEL_UNAVAILABLE:
    'error.subtitleTranslation.model_unavailable',
  SUBTITLE_TRANSLATION_UPLOAD_NOT_EMBEDDED:
    'error.subtitleTranslation.upload_not_embedded',
  SUBTITLE_TRANSLATION_SOURCE_MISMATCH:
    'error.subtitleTranslation.source_mismatch',
  SUBTITLE_TRANSLATION_SOURCE_UNREADABLE:
    'error.subtitleTranslation.source_unreadable',
  SUBTITLE_TRANSLATION_FILE_GONE: 'error.subtitleTranslation.file_gone',
  SUBTITLE_TRANSLATION_EMBED_BUSY: 'error.subtitleTranslation.embed_busy',
  SUBTITLE_TRANSLATION_EMBED_FAILED: 'error.subtitleTranslation.embed_failed',
  SUBTITLE_TRANSLATION_INTERRUPTED: 'error.subtitleTranslation.interrupted',

  CALENDAR_INVALID_DATE: 'error.calendar.invalid_date',
  CALENDAR_INVALID_RANGE: 'error.calendar.invalid_range',

  // Spec 018, REQ-9
  VALIDATION_SETTING_KEY_REQUIRED: 'error.validation.setting_key_required',
  VALIDATION_SETTING_VALUE_REQUIRED: 'error.validation.setting_value_required',
  VALIDATION_USER_ID_REQUIRED: 'error.validation.user_id_required',
  VALIDATION_LOGIN_USERNAME_REQUIRED:
    'error.validation.login_username_required',
  VALIDATION_LOGIN_PASSWORD_REQUIRED:
    'error.validation.login_password_required',
  VALIDATION_USER_NAME_REQUIRED: 'error.validation.user_name_required',
  VALIDATION_USERNAME_MIN_LENGTH: 'error.validation.username_min_length',
  VALIDATION_PASSWORD_MIN_LENGTH: 'error.validation.password_min_length',
  VALIDATION_TORRENT_GROUP_NAME_REQUIRED:
    'error.validation.torrent_group_name_required',
} as const;

export type ErrorKey = (typeof ERROR_KEYS)[keyof typeof ERROR_KEYS];
