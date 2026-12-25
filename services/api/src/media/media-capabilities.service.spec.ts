import { Test, TestingModule } from '@nestjs/testing';
import { MediaCapabilitiesService } from './media-capabilities.service';
import { SettingsService } from '@/settings/settings.service';
import { PrismaService } from '@/prisma/prisma.service';
import { MEDIA_TYPE } from '@/types/media';
import { ERROR_KEYS } from '@/i18n/error-keys';

// This test exists because otherwise a hand-edited or pre-seed `settings`
// table — one missing `movies_enabled`/`shows_enabled` row — presents the
// whole install as switched off with no error anywhere: the sidebar empty,
// the carousels gone, search dead, and nothing in the logs to say why. The
// only thing standing between that and Spec 045, REQ-7's "absent reads as enabled" is
// the `!== 'false'` comparison below, so this suite pins that direction and
// fails loudly if it is ever flipped to `=== 'true'`.
describe('MediaCapabilitiesService', () => {
  let service: MediaCapabilitiesService;
  let settingsService: { getMap: jest.Mock };
  let findFirst: jest.Mock;

  const build = async (map: Record<string, string>) => {
    settingsService = { getMap: jest.fn().mockResolvedValue(map) };
    findFirst = jest.fn().mockResolvedValue(null);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MediaCapabilitiesService,
        { provide: SettingsService, useValue: settingsService },
        { provide: PrismaService, useValue: { llmModel: { findFirst } } },
      ],
    }).compile();
    service = module.get(MediaCapabilitiesService);
  };

  it('reads an empty settings map as both types enabled, shorts disabled', async () => {
    await build({});
    await expect(service.read()).resolves.toEqual({
      moviesEnabled: true,
      showsEnabled: true,
      shortsEnabled: false,
      catalogKeyConfigured: false,
      subtitleSearchAvailable: false,
      subtitleTranslationAvailable: false,
      listImportEnabled: false,
      musicEnabled: false,
      musicAutoAcquireEnabled: false,
      phoneSyncAvailable: false,
      musicGenresMax: 3,
    });
  });

  it('reads a map with unrelated keys as both types enabled, shorts disabled', async () => {
    await build({ movie_db_api_key: 'abc' });
    await expect(service.read()).resolves.toEqual({
      moviesEnabled: true,
      showsEnabled: true,
      shortsEnabled: false,
      catalogKeyConfigured: true,
      subtitleSearchAvailable: false,
      subtitleTranslationAvailable: false,
      listImportEnabled: false,
      musicEnabled: false,
      musicAutoAcquireEnabled: false,
      phoneSyncAvailable: false,
      musicGenresMax: 3,
    });
  });

  it('reads any value other than the literal "false" as enabled', async () => {
    await build({ movies_enabled: 'TRUE', shows_enabled: 'nope' });
    await expect(service.read()).resolves.toEqual({
      moviesEnabled: true,
      showsEnabled: true,
      shortsEnabled: false,
      catalogKeyConfigured: false,
      subtitleSearchAvailable: false,
      subtitleTranslationAvailable: false,
      listImportEnabled: false,
      musicEnabled: false,
      musicAutoAcquireEnabled: false,
      phoneSyncAvailable: false,
      musicGenresMax: 3,
    });
  });

  it('reads the literal "false" as disabled, per flag independently', async () => {
    await build({ movies_enabled: 'false', shows_enabled: 'true' });
    await expect(service.read()).resolves.toEqual({
      moviesEnabled: false,
      showsEnabled: true,
      shortsEnabled: false,
      catalogKeyConfigured: false,
      subtitleSearchAvailable: false,
      subtitleTranslationAvailable: false,
      listImportEnabled: false,
      musicEnabled: false,
      musicAutoAcquireEnabled: false,
      phoneSyncAvailable: false,
      musicGenresMax: 3,
    });
  });

  it('reads shorts as enabled only when both movies and shorts are on', async () => {
    await build({ movies_enabled: 'true', shorts_enabled: 'true' });
    await expect(service.read()).resolves.toEqual({
      moviesEnabled: true,
      showsEnabled: true,
      shortsEnabled: true,
      catalogKeyConfigured: false,
      subtitleSearchAvailable: false,
      subtitleTranslationAvailable: false,
      listImportEnabled: false,
      musicEnabled: false,
      musicAutoAcquireEnabled: false,
      phoneSyncAvailable: false,
      musicGenresMax: 3,
    });
  });

  it('reads shorts as disabled when movies is off, even if shorts_enabled is "true"', async () => {
    await build({ movies_enabled: 'false', shorts_enabled: 'true' });
    await expect(service.read()).resolves.toEqual({
      moviesEnabled: false,
      showsEnabled: true,
      shortsEnabled: false,
      catalogKeyConfigured: false,
      subtitleSearchAvailable: false,
      subtitleTranslationAvailable: false,
      listImportEnabled: false,
      musicEnabled: false,
      musicAutoAcquireEnabled: false,
      phoneSyncAvailable: false,
      musicGenresMax: 3,
    });
  });

  // Otherwise a blank or absent TMDB key reads as configured and `web` never
  // shows the onboarding prompt, leaving an empty home page with no error.
  describe('listImportEnabled', () => {
    it.each([
      ['true', true],
      ['false', false],
      ['', false],
      [undefined, false],
    ])('reads %p as %p', async (value, expected) => {
      await build(
        value === undefined ? {} : { schedule_import_lists_enabled: value },
      );
      await expect(service.read()).resolves.toMatchObject({
        listImportEnabled: expected,
      });
    });
  });

  // Spec 138, REQ-6
  describe('musicGenresMax', () => {
    it.each([
      ['5', 5],
      ['1', 1],
      ['0', 3],
      ['abc', 3],
      [undefined, 3],
    ])('reads music_genres_max %p as %p', async (raw, expected) => {
      await build(raw === undefined ? {} : { music_genres_max: raw });
      await expect(service.read()).resolves.toMatchObject({
        musicGenresMax: expected,
      });
    });
  });

  // Spec 156, REQ-1
  describe('phoneSyncAvailable, on only with both music and the phone sync switch on', () => {
    it.each([
      ['true', 'true', true],
      ['true', 'false', false],
      ['false', 'true', false],
      ['true', undefined, false],
    ])(
      'reads music %p and phone sync %p as %p',
      async (music, sync, expected) => {
        await build({
          music_enabled: music,
          ...(sync !== undefined && { music_phone_sync_enabled: sync }),
        });
        await expect(service.read()).resolves.toMatchObject({
          phoneSyncAvailable: expected,
        });
      },
    );
  });

  describe('musicEnabled, off unless the row reads the literal "true", so an older install grows no music area', () => {
    it.each([
      ['true', true],
      ['false', false],
      ['TRUE', false],
      ['', false],
      [undefined, false],
    ])('reads %p as %p', async (value, expected) => {
      await build(value === undefined ? {} : { music_enabled: value });
      await expect(service.read()).resolves.toMatchObject({
        musicEnabled: expected,
      });
    });

    it('throws MEDIA_TYPE_DISABLED with type "music" when the row is absent', async () => {
      await build({});
      await expect(service.assertMusicEnabled()).rejects.toMatchObject({
        status: 403,
        response: {
          i18n: {
            key: ERROR_KEYS.MEDIA_TYPE_DISABLED,
            params: { type: 'music' },
          },
        },
      });
    });

    it('resolves silently when music_enabled is "true"', async () => {
      await build({ music_enabled: 'true' });
      await expect(service.assertMusicEnabled()).resolves.toBeUndefined();
    });

    it('leaves enabledTypes to films and series', async () => {
      await build({ music_enabled: 'true' });
      await expect(service.enabledTypes()).resolves.toEqual([
        MEDIA_TYPE.MOVIE,
        MEDIA_TYPE.SHOW,
      ]);
    });
  });

  describe('catalogKeyConfigured', () => {
    it.each([
      ['empty', { movie_db_api_key: '' }, false],
      ['whitespace-only', { movie_db_api_key: '  \t ' }, false],
      ['absent', {}, false],
      ['set', { movie_db_api_key: 'abc' }, true],
    ])('is derived from the %s key', async (_n, map, expected) => {
      await build(map);
      await expect(service.read()).resolves.toMatchObject({
        catalogKeyConfigured: expected,
      });
    });
  });

  describe('isEnabled', () => {
    it('answers per type from the same map', async () => {
      await build({ shows_enabled: 'false' });
      await expect(service.isEnabled(MEDIA_TYPE.MOVIE)).resolves.toBe(true);
      await expect(service.isEnabled(MEDIA_TYPE.SHOW)).resolves.toBe(false);
    });
  });

  describe('assertEnabled', () => {
    it('resolves silently for an enabled type', async () => {
      await build({});
      await expect(
        service.assertEnabled(MEDIA_TYPE.MOVIE),
      ).resolves.toBeUndefined();
    });

    it('throws a forbidden i18n error for a disabled type', async () => {
      await build({ shows_enabled: 'false' });
      await expect(
        service.assertEnabled(MEDIA_TYPE.SHOW),
      ).rejects.toMatchObject({
        status: 403,
        response: {
          i18n: {
            key: ERROR_KEYS.MEDIA_TYPE_DISABLED,
            params: { type: MEDIA_TYPE.SHOW },
          },
        },
      });
    });

    it('resolves silently for a type it does not recognise, leaving MEDIA_UNSUPPORTED_TYPE to MediaDispatchService', async () => {
      await build({ movies_enabled: 'false', shows_enabled: 'false' });
      await expect(service.assertEnabled('podcast')).resolves.toBeUndefined();
    });
  });

  describe('assertShortsEnabled', () => {
    it('resolves silently when movies and shorts are both enabled', async () => {
      await build({ shorts_enabled: 'true' });
      await expect(service.assertShortsEnabled()).resolves.toBeUndefined();
    });

    it('throws MEDIA_SHORTS_DISABLED when shorts_enabled is absent', async () => {
      await build({});
      await expect(service.assertShortsEnabled()).rejects.toMatchObject({
        status: 403,
        response: { i18n: { key: ERROR_KEYS.MEDIA_SHORTS_DISABLED } },
      });
    });

    it('throws MEDIA_SHORTS_DISABLED when movies is off even if shorts_enabled is "true"', async () => {
      await build({ movies_enabled: 'false', shorts_enabled: 'true' });
      await expect(service.assertShortsEnabled()).rejects.toMatchObject({
        status: 403,
        response: { i18n: { key: ERROR_KEYS.MEDIA_SHORTS_DISABLED } },
      });
    });
  });

  describe('enabledTypes', () => {
    it('lists both types when nothing is stored', async () => {
      await build({});
      await expect(service.enabledTypes()).resolves.toEqual([
        MEDIA_TYPE.MOVIE,
        MEDIA_TYPE.SHOW,
      ]);
    });

    it('excludes a disabled type', async () => {
      await build({ shows_enabled: 'false' });
      await expect(service.enabledTypes()).resolves.toEqual([MEDIA_TYPE.MOVIE]);
    });

    it('is empty when both are disabled', async () => {
      await build({ movies_enabled: 'false', shows_enabled: 'false' });
      await expect(service.enabledTypes()).resolves.toEqual([]);
    });
  });

  // Spec 121, REQ-16: before this feature the flag meant "OpenSubtitles is
  // configured", so an installation that only holds a Subdivx key read false
  // and the "Buscar subtítulos" button stayed disabled with no error anywhere.
  describe('subtitleSearchAvailable', () => {
    it('is true when only Subdivx is configured', async () => {
      await build({ subdivx_api_key: 'key' });
      expect((await service.read()).subtitleSearchAvailable).toBe(true);
    });

    it('is true when only OpenSubtitles is configured', async () => {
      await build({
        opensubtitles_username: 'user',
        opensubtitles_password: 'pw',
        opensubtitles_api_key: 'app-key',
      });
      expect((await service.read()).subtitleSearchAvailable).toBe(true);
    });

    it('is false when nothing is configured', async () => {
      await build({ opensubtitles_username: 'user', subdivx_api_key: '  ' });
      expect((await service.read()).subtitleSearchAvailable).toBe(false);
    });

    // Spec 133, REQ-2 AC-11
    it('is false for OpenSubtitles credentials without the API key', async () => {
      await build({
        opensubtitles_username: 'user',
        opensubtitles_password: 'pw',
      });
      expect((await service.read()).subtitleSearchAvailable).toBe(false);
    });
  });

  // Spec 105, REQ-6
  describe('subtitleTranslationAvailable, true only while the model in use has an enabled provider', () => {
    it('asks for a model in use under an enabled provider and nothing looser', async () => {
      await build({});
      await service.read();
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { inUse: true, provider: { enabled: true } },
        }),
      );
    });

    it.each([
      [null, false],
      [{ id: 1, model: 'gemma', label: null }, true],
    ])('reads the model %p as %p', async (model, expected) => {
      await build({});
      findFirst.mockResolvedValue(model);
      await expect(service.read()).resolves.toMatchObject({
        subtitleTranslationAvailable: expected,
      });
    });
  });
});
