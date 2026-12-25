import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { findModelInUse } from '@/subtitle-translation/model-in-use';
import { SettingsService } from '@/settings/settings.service';
import { MediaCapabilities } from './entities/media-capabilities.entity';
import { MEDIA_TYPE, MediaType } from '@/types/media';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { anyProviderConfigured } from '@/subtitle-providers/registry';
import { DEFAULT_MUSIC_GENRES_MAX } from '@/settings/settings.catalog';

// Spec 138, REQ-6
function parseGenresMax(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 10
    ? value
    : DEFAULT_MUSIC_GENRES_MAX;
}

// Spec 045, REQ-11; Spec 045, REQ-10
@Injectable()
export class MediaCapabilitiesService {
  constructor(
    private readonly settingsService: SettingsService,
    // Spec 105, REQ-6
    private readonly prisma: PrismaService,
  ) {}

  // Spec 048, NFR-3
  async read(): Promise<MediaCapabilities> {
    const [map, modelInUse] = await Promise.all([
      this.settingsService.getMap(),
      findModelInUse(this.prisma),
    ]);
    const moviesEnabled = this.isEnabledInMap(map, MEDIA_TYPE.MOVIE);
    return {
      moviesEnabled,
      showsEnabled: this.isEnabledInMap(map, MEDIA_TYPE.SHOW),
      shortsEnabled: moviesEnabled && map['shorts_enabled'] === 'true',
      catalogKeyConfigured: (map['movie_db_api_key'] ?? '').trim() !== '',
      // Spec 121, REQ-16
      subtitleSearchAvailable: anyProviderConfigured(map),
      // Spec 105, REQ-6
      subtitleTranslationAvailable: modelInUse !== null,
      // Spec 109, REQ-12
      listImportEnabled: map['schedule_import_lists_enabled'] === 'true',
      // Spec 125, REQ-1
      musicEnabled: map['music_enabled'] === 'true',
      // Spec 155, REQ-4
      musicAutoAcquireEnabled: map['schedule_acquire_music_enabled'] === 'true',
      // Spec 156, REQ-1
      phoneSyncAvailable:
        map['music_enabled'] === 'true' &&
        map['music_phone_sync_enabled'] === 'true',
      // Spec 138, REQ-6
      musicGenresMax: parseGenresMax(map['music_genres_max']),
    };
  }

  // Spec 107, REQ-2
  async isSubtitleSearchAvailable(): Promise<boolean> {
    const capabilities = await this.read();
    return capabilities.subtitleSearchAvailable;
  }

  // Spec 107, REQ-2
  async assertSubtitleSearchAvailable(): Promise<void> {
    if (!(await this.isSubtitleSearchAvailable())) {
      throw i18nError.badRequest(
        ERROR_KEYS.SUBTITLE_SEARCH_PROVIDER_NOT_CONFIGURED,
      );
    }
  }

  async isEnabled(type: MediaType): Promise<boolean> {
    const map = await this.settingsService.getMap();
    return this.isEnabledInMap(map, type);
  }

  // Throws for a disabled type it recognises. A type it does not recognise
  // (a bogus string) returns silently — deciding that a type is unsupported
  // stays MediaDispatchService's job (MEDIA_UNSUPPORTED_TYPE), and duplicating
  // that decision here would produce the wrong error key for a caller that
  // sends garbage.
  async assertEnabled(type: string): Promise<void> {
    if (type !== MEDIA_TYPE.MOVIE && type !== MEDIA_TYPE.SHOW) {
      return;
    }
    const enabled = await this.isEnabled(type);
    if (!enabled) {
      throw i18nError.forbidden(ERROR_KEYS.MEDIA_TYPE_DISABLED, { type });
    }
  }

  // Spec 048, REQ-3 REQ-4
  async isShortsEnabled(): Promise<boolean> {
    const capabilities = await this.read();
    return capabilities.shortsEnabled;
  }

  // Spec 048, REQ-14
  async assertShortsEnabled(): Promise<void> {
    const enabled = await this.isShortsEnabled();
    if (!enabled) {
      throw i18nError.forbidden(ERROR_KEYS.MEDIA_SHORTS_DISABLED);
    }
  }

  // Spec 125, REQ-2
  async assertMusicEnabled(): Promise<void> {
    const capabilities = await this.read();
    if (!capabilities.musicEnabled) {
      throw i18nError.forbidden(ERROR_KEYS.MEDIA_TYPE_DISABLED, {
        type: 'music',
      });
    }
  }

  // Spec 156, REQ-1
  async assertPhoneSyncAvailable(): Promise<void> {
    await this.assertMusicEnabled();
    if (!(await this.read()).phoneSyncAvailable) {
      throw i18nError.forbidden(ERROR_KEYS.MUSIC_SYNC_UNAVAILABLE);
    }
  }

  async enabledTypes(): Promise<MediaType[]> {
    const capabilities = await this.read();
    const types: MediaType[] = [];
    if (capabilities.moviesEnabled) {
      types.push(MEDIA_TYPE.MOVIE);
    }
    if (capabilities.showsEnabled) {
      types.push(MEDIA_TYPE.SHOW);
    }
    return types;
  }

  // Spec 045, REQ-7
  private isEnabledInMap(
    map: Record<string, string>,
    type: MediaType,
  ): boolean {
    const key = type === MEDIA_TYPE.MOVIE ? 'movies_enabled' : 'shows_enabled';
    return map[key] !== 'false';
  }
}
