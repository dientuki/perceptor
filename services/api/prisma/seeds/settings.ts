import { PrismaClient } from '@prisma/client';

export async function seedSettings(prisma: PrismaClient) {
  console.log('Seeding settings...');

  const settings: { key: string; value: string; backfillEmpty?: boolean }[] = [
    // Relativos a las raíces declaradas en .env (HOST_DOWNLOADS_DIR/
    // HOST_DESTINATIONS_DIR, ver media-roots/): '.' es la raíz misma, así
    // que estos tres literales preservan el layout de biblioteca de siempre
    // (Movies/Shows como subcarpetas) sin depender de leer CONTAINER_*_DIR
    // acá. Ver settings.service.ts::updateMany, que valida y normaliza
    // cualquier valor nuevo contra esas mismas raíces.
    { key: 'path_movies', value: 'Movies' },
    { key: 'path_shows', value: 'Shows' },
    { key: 'path_shorts', value: 'Shorts' },
    // Spec 128, REQ-1
    { key: 'path_music', value: 'Music' },
    // Spec 156, NFR-2
    { key: 'path_devices', value: 'Devices' },
    { key: 'path_downloads', value: '.' },

    { key: 'torrent_client', value: 'qbittorrent' },
    { key: 'torrent_host', value: 'torrent' },
    { key: 'torrent_port', value: '8080' },

    { key: 'tracker_client', value: 'prowlarr' },
    { key: 'tracker_host', value: 'indexer' },
    { key: 'tracker_port', value: '9696' },
    { key: 'tracker_api_key', value: process.env.INDEXER_API_KEY ?? '' },

    // 'none' por default: una instalación limpia no le habla a nadie. Host
    // vacío a propósito: 'localhost' parece un valor válido pero adentro del
    // container api apunta al propio api, no a la PC del usuario — sembrarlo
    // ahí sólo esconde el error hasta que alguien elige Jellyfin y falla en
    // silencio. Vacío obliga a completarlo con el valor real (ver el hint en
    // MediaServerFields.tsx).
    { key: 'media_server_client', value: 'none' },
    { key: 'media_server_host', value: '' },
    { key: 'media_server_port', value: '8096' },
    { key: 'media_server_api_key', value: '' },

    { key: 'opensubtitles_username', value: '' },
    { key: 'opensubtitles_password', value: '' },
    // Spec 133, REQ-1 NFR-1: outside the catalog, written by the subtitle-providers module only.
    { key: 'opensubtitles_api_key', value: '' },

    // Spec 121, REQ-1, REQ-5: outside the catalog, written by the subtitle-providers module only.
    { key: 'subdivx_api_key', value: '' },
    { key: 'subtitle_provider_default', value: '' },
    { key: 'subtitle_provider_languages', value: '[]', backfillEmpty: false },

    { key: 'ia_model', value: 'gemini-3-flash-preview' },
    { key: 'ia_key', value: '' },

    { key: 'movie_db_client', value: 'tmdb' },
    { key: 'movie_db_host', value: 'https://api.themoviedb.org' },
    // Spec 133, REQ-6
    { key: 'movie_db_api_key', value: '' },
    { key: 'movie_db_api_version', value: '3' },

    { key: 'movies_enabled', value: 'true' },
    { key: 'shows_enabled', value: 'false' },
    { key: 'shorts_enabled', value: 'false' },
    // Spec 125, REQ-1 REQ-3 NFR-7
    { key: 'music_enabled', value: 'false' },
    { key: 'musicbrainz_contact', value: '' },
    // Spec 130, REQ-12
    { key: 'fanart_client_key', value: '' },
    // Spec 133, REQ-9
    { key: 'theaudiodb_api_key', value: '123', backfillEmpty: false },
    // Spec 140, REQ-2 REQ-3
    { key: 'discogs_token', value: '' },
    { key: 'music_catalog_discogs_enabled', value: 'true' },
    { key: 'music_catalog_itunes_enabled', value: 'true' },
    // Spec 127, REQ-1
    { key: 'music_format', value: 'opus' },
    { key: 'music_conversion_enabled', value: 'false' },
    // Spec 128, REQ-1
    { key: 'music_library_layout', value: 'perceptor' },
    { key: 'music_compilations_folder', value: 'Recopilaciones' },
    // Spec 154, REQ-5
    { key: 'music_compilations_album_artist', value: 'Various Artists' },
    // Spec 131, REQ-10
    { key: 'music_torrent_fallback_enabled', value: 'false' },
    // Spec 156, REQ-1
    { key: 'music_phone_sync_enabled', value: 'false' },
    // Spec 156, REQ-1c
    { key: 'music_phone_sync_internet_enabled', value: 'false' },
    // Spec 138, REQ-1 REQ-6 NFR-1
    { key: 'music_cover_size', value: '500' },
    { key: 'music_genres_max', value: '3' },
    // Spec 153, REQ-1
    { key: 'music_cover_quality', value: '75' },
    { key: 'compression_enabled', value: 'true' },
    { key: 'compression_resolution', value: '1080p' },
    // Spec 092, REQ-2: off by default — a heuristic nobody enabled must not
    // switch itself on at upgrade.
    { key: 'grain_auto_enabled', value: 'false' },
    // Spec 098, REQ-2: off by default.
    { key: 'dub_trim_enabled', value: 'false' },
    // Spec 099, REQ-2: off by default.
    { key: 'stream_end_trim_enabled', value: 'false' },
    { key: 'subtitles_enabled', value: 'true' },
    { key: 'subtitles_text_enabled', value: 'true' },
    { key: 'subtitles_text_formats', value: 'srt,ass,webvtt,mov_text', backfillEmpty: false },
    { key: 'subtitles_image_enabled', value: 'false' },
    { key: 'subtitles_image_formats', value: 'pgs,vobsub,dvb', backfillEmpty: false },

    { key: 'ui_locale', value: '' },
    { key: 'date_month_first', value: '' },
    { key: 'default_languages', value: '' },

    // Cadence + enablement for the scheduler (src/scheduler/). Every task ships
    // disabled: an upgrade must not silently start hitting TMDB/the indexer on a
    // schedule nobody chose. Crons are 5-field expressions validated by the
    // 'cron' SettingKind in settings.catalog.ts.
    { key: 'schedule_refresh_movies_enabled', value: 'false' },
    { key: 'schedule_refresh_movies_cron', value: '0 4 * * *' },
    { key: 'schedule_refresh_shows_enabled', value: 'false' },
    { key: 'schedule_refresh_shows_cron', value: '0 5 * * *' },
    { key: 'schedule_refresh_episodes_enabled', value: 'false' },
    { key: 'schedule_refresh_episodes_cron', value: '0 6 * * *' },
    { key: 'schedule_acquire_episodes_enabled', value: 'false' },
    { key: 'schedule_acquire_episodes_cron', value: '0 3 * * *' },
    { key: 'auto_acquire_episodes_since', value: '' },
    { key: 'schedule_acquire_movies_enabled', value: 'false' },
    { key: 'schedule_acquire_movies_cron', value: '0 2 * * *' },
    { key: 'schedule_import_lists_enabled', value: 'false' },
    { key: 'schedule_import_lists_cron', value: '0 */6 * * *' },
    // Spec 130, REQ-10
    { key: 'schedule_refresh_artist_images_enabled', value: 'false' },
    { key: 'schedule_refresh_artist_images_cron', value: '0 7 * * *' },
    // Spec 145, NFR-2
    { key: 'schedule_refresh_artists_enabled', value: 'false' },
    { key: 'schedule_refresh_artists_cron', value: '0 8 * * *' },
    // Spec 155, NFR-2
    { key: 'schedule_acquire_music_enabled', value: 'false' },
    { key: 'schedule_acquire_music_cron', value: '0 9 * * *' },

    // State the system writes about the media-server index rebuild (034), not
    // configuration a person sets — deliberately absent from
    // settings.catalog.ts so updateSettings keeps rejecting them, same as
    // torrent_port.
    { key: 'media_server_index_state', value: 'never' },
    { key: 'media_server_index_synced_at', value: '' },
    { key: 'media_server_index_count', value: '0' },

    // Spec 126, REQ-14 NFR-5
    { key: 'youtube_cookies', value: '' },
    { key: 'youtube_cookies_uploaded_at', value: '' },
    { key: 'yt_dlp_version', value: '' },
  ];

  // Create-only: unlike an upsert, this never overwrites a real value already
  // configured (tracker_api_key, movie_db_api_key, etc.) on a later run of the
  // seed. The one exception is a row that already exists but is still empty —
  // the state every installation is in before a human (or, for
  // tracker_api_key, INDEXER_API_KEY) supplies a real value — which gets
  // backfilled instead of left blank forever.
  for (const { backfillEmpty, ...setting } of settings) {
    const existing = await prisma.setting.findUnique({ where: { key: setting.key } });
    if (!existing) {
      await prisma.setting.create({ data: setting });
    } else if (backfillEmpty !== false && existing.value === '' && setting.value !== '') {
      await prisma.setting.update({ where: { key: setting.key }, data: { value: setting.value } });
    }
  }

  console.log('Settings seeded');
}
