import { MEDIA_SERVER_IDS } from '@/clients/media-server/registry';
import { SUPPORTED_LOCALES } from '@/i18n/locales';

export type SettingKind =
  | 'path'
  | 'string'
  | 'boolean'
  | 'int'
  | 'secret'
  | 'enum'
  | 'languages'
  | 'enum_list'
  | 'cron'
  | 'folder_name'
  | 'tag_text';

export type SettingCatalogEntry = {
  kind: SettingKind;
  rootId?: string;
  options?: string[];
  min?: number;
  max?: number;
};

// Resolution cap the worker's downscale logic implements today (042/044/058) —
// declared once here so this catalog entry's `options` isn't a bare literal.
// prisma/seeds/settings.ts's seeded default ('1080p') can't import this
// constant (that file runs under plain ts-node with no `@/*` alias support —
// see prisma/seeds/index.ts) but must stay one of these five values.
export const COMPRESSION_RESOLUTIONS = [
  '4k',
  '1080p',
  '720p',
  '480p',
  '360p',
] as const;

// Spec 058, REQ-4
export const DEFAULT_COMPRESSION_RESOLUTION: (typeof COMPRESSION_RESOLUTIONS)[number] =
  '1080p';

// Spec 127, REQ-1
export const MUSIC_FORMATS = ['flac', 'opus', 'mp3'] as const;

// Spec 128, REQ-3
export const MUSIC_LIBRARY_LAYOUTS = [
  'perceptor',
  'album_year',
  'disc_folders',
] as const;

// Spec 138, REQ-1 REQ-6 NFR-1
export const DEFAULT_MUSIC_COVER_SIZE = 500;
export const DEFAULT_MUSIC_GENRES_MAX = 3;
// Spec 153, REQ-1
export const DEFAULT_MUSIC_COVER_QUALITY = 75;

export const SUBTITLE_TEXT_FORMATS = [
  'srt',
  'ass',
  'webvtt',
  'mov_text',
] as const;
export const SUBTITLE_IMAGE_FORMATS = ['pgs', 'vobsub', 'dvb'] as const;

// Spec 140, NFR-6
export const MASKED_SETTING_KEYS: ReadonlySet<string> = new Set([
  'discogs_token',
]);
export const STORED_SETTING_MASK = 'stored';

export const SETTINGS_CATALOG: Record<string, SettingCatalogEntry> = {
  path_downloads: { kind: 'path', rootId: 'downloads' },
  path_movies: { kind: 'path', rootId: 'library' },
  path_shows: { kind: 'path', rootId: 'library' },
  path_shorts: { kind: 'path', rootId: 'library' },
  // Spec 128, REQ-1
  path_music: { kind: 'path', rootId: 'library' },
  // Spec 156, NFR-2
  path_devices: { kind: 'path', rootId: 'library' },
  tracker_api_key: { kind: 'secret' },
  movie_db_api_key: { kind: 'secret' },
  movies_enabled: { kind: 'boolean' },
  shows_enabled: { kind: 'boolean' },
  shorts_enabled: { kind: 'boolean' },
  // Spec 125, REQ-1 REQ-3
  music_enabled: { kind: 'boolean' },
  musicbrainz_contact: { kind: 'string' },
  // Spec 130, REQ-12
  fanart_client_key: { kind: 'secret' },
  // Spec 133, REQ-9
  theaudiodb_api_key: { kind: 'secret' },
  // Spec 140, REQ-2 REQ-3 NFR-6
  discogs_token: { kind: 'secret' },
  music_catalog_discogs_enabled: { kind: 'boolean' },
  music_catalog_itunes_enabled: { kind: 'boolean' },
  // Spec 127, REQ-1
  music_format: { kind: 'enum', options: [...MUSIC_FORMATS] },
  music_conversion_enabled: { kind: 'boolean' },
  // Spec 128, REQ-1
  music_library_layout: { kind: 'enum', options: [...MUSIC_LIBRARY_LAYOUTS] },
  music_compilations_folder: { kind: 'folder_name' },
  // Spec 154, REQ-5
  music_compilations_album_artist: { kind: 'tag_text' },
  // Spec 131, REQ-10
  music_torrent_fallback_enabled: { kind: 'boolean' },
  // Spec 156, REQ-1
  music_phone_sync_enabled: { kind: 'boolean' },
  // Spec 156, REQ-1c
  music_phone_sync_internet_enabled: { kind: 'boolean' },
  // Spec 138, REQ-1 REQ-6 NFR-2
  music_cover_size: { kind: 'int', min: 100, max: 3000 },
  music_genres_max: { kind: 'int', min: 1, max: 10 },
  // Spec 153, REQ-1
  music_cover_quality: { kind: 'int', min: 1, max: 100 },
  compression_enabled: { kind: 'boolean' },
  compression_resolution: {
    kind: 'enum',
    options: [...COMPRESSION_RESOLUTIONS],
  },
  // Spec 092, REQ-1
  grain_auto_enabled: { kind: 'boolean' },
  // Spec 098, REQ-1
  dub_trim_enabled: { kind: 'boolean' },
  // Spec 099, REQ-1
  stream_end_trim_enabled: { kind: 'boolean' },
  subtitles_enabled: { kind: 'boolean' },
  subtitles_text_enabled: { kind: 'boolean' },
  subtitles_text_formats: {
    kind: 'enum_list',
    options: [...SUBTITLE_TEXT_FORMATS],
  },
  subtitles_image_enabled: { kind: 'boolean' },
  subtitles_image_formats: {
    kind: 'enum_list',
    options: [...SUBTITLE_IMAGE_FORMATS],
  },
  media_server_client: { kind: 'enum', options: MEDIA_SERVER_IDS },
  media_server_host: { kind: 'string' },
  media_server_port: { kind: 'int' },
  media_server_api_key: { kind: 'secret' },
  ui_locale: { kind: 'enum', options: [...SUPPORTED_LOCALES] },
  date_month_first: { kind: 'boolean' },
  default_languages: { kind: 'languages' },
  // Cadence and enablement for the scheduler (src/scheduler/) — keys are
  // derived from the registry's task ids, not written out twice.
  schedule_refresh_movies_enabled: { kind: 'boolean' },
  schedule_refresh_movies_cron: { kind: 'cron' },
  schedule_refresh_shows_enabled: { kind: 'boolean' },
  schedule_refresh_shows_cron: { kind: 'cron' },
  schedule_refresh_episodes_enabled: { kind: 'boolean' },
  schedule_refresh_episodes_cron: { kind: 'cron' },
  schedule_acquire_episodes_enabled: { kind: 'boolean' },
  schedule_acquire_episodes_cron: { kind: 'cron' },
  schedule_acquire_movies_enabled: { kind: 'boolean' },
  schedule_acquire_movies_cron: { kind: 'cron' },
  schedule_import_lists_enabled: { kind: 'boolean' },
  schedule_import_lists_cron: { kind: 'cron' },
  // Spec 130, REQ-10
  schedule_refresh_artist_images_enabled: { kind: 'boolean' },
  schedule_refresh_artist_images_cron: { kind: 'cron' },
  // Spec 145, REQ-1
  schedule_refresh_artists_enabled: { kind: 'boolean' },
  schedule_refresh_artists_cron: { kind: 'cron' },
  // Spec 155, REQ-5
  schedule_acquire_music_enabled: { kind: 'boolean' },
  schedule_acquire_music_cron: { kind: 'cron' },
};

export function getSettingCatalogEntry(
  key: string,
): SettingCatalogEntry | undefined {
  return SETTINGS_CATALOG[key];
}
