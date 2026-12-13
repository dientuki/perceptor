import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { LanguagesService } from '@/languages/languages.service';

// This suite exists because otherwise a `default_languages` value that
// parses loosely fails with no error anywhere: "es,,en" or a trailing comma
// yields an empty-string code, and if that reached storage un-normalized the
// encode-time merge (`ProcessJobsService.collectAllowedLanguages`) would
// later read a code that resolves to nothing — a track silently dropped from
// every future encode, discovered weeks later by someone missing an audio
// track, never by a thrown error. Each case is written to fail if the rule
// it defends against is removed (the trim, the empty-segment drop, the
// validate-before-write ordering, or storing the raw input instead of the
// normalized join).
describe('SettingsService — languages kind', () => {
  let service: SettingsService;
  let upsert: jest.Mock;
  let findMany: jest.Mock;
  let validateAndResolveLanguageIds: jest.Mock;

  const spanish = { id: 1, iso2: 'es', iso3: 'spa' };
  const english = { id: 2, iso2: 'en', iso3: 'eng' };
  const spanishLatam = { id: 3, tag: 'es-419', iso2: 'es', iso3: 'spa' };

  beforeEach(async () => {
    upsert = jest.fn().mockResolvedValue({});
    findMany = jest.fn().mockResolvedValue([]);
    validateAndResolveLanguageIds = jest.fn();

    const prisma = {
      setting: { upsert, findMany },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: MediaRootsService,
          useValue: { resolveFromRoot: jest.fn() },
        },
        {
          provide: LanguagesService,
          useValue: { validateAndResolveLanguageIds },
        },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
  });

  it('trims whitespace around each code before validating and storing', async () => {
    validateAndResolveLanguageIds.mockResolvedValue([spanish.id, english.id]);

    await service.updateMany([
      { key: 'default_languages', value: ' es , en ' },
    ]);

    expect(validateAndResolveLanguageIds).toHaveBeenCalledWith(['es', 'en']);
    expect(upsert).toHaveBeenCalledWith({
      where: { key: 'default_languages' },
      update: { value: 'es,en' },
      create: { key: 'default_languages', value: 'es,en' },
    });
  });

  it('drops empty segments from a trailing or double comma rather than validating them', async () => {
    validateAndResolveLanguageIds.mockResolvedValue([spanish.id]);

    await service.updateMany([{ key: 'default_languages', value: 'es,,' }]);

    // The bug this defends against: passing ['es', '', ''] through would
    // make resolveLanguageIds throw "unavailable ''", or worse — if empty
    // codes were ever tolerated upstream — store a code that silently
    // resolves to nothing at encode time.
    expect(validateAndResolveLanguageIds).toHaveBeenCalledWith(['es']);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { value: 'es' } }),
    );
  });

  it('accepts the empty string as the empty list and writes nothing to validate', async () => {
    await service.updateMany([{ key: 'default_languages', value: '' }]);

    expect(validateAndResolveLanguageIds).toHaveBeenCalledWith([]);
    expect(upsert).toHaveBeenCalledWith({
      where: { key: 'default_languages' },
      update: { value: '' },
      create: { key: 'default_languages', value: '' },
    });
  });

  it('rejects an unknown code before writing anything', async () => {
    validateAndResolveLanguageIds.mockRejectedValue(
      new BadRequestException('Language zz is not available'),
    );

    await expect(
      service.updateMany([{ key: 'default_languages', value: 'es,zz' }]),
    ).rejects.toThrow('Language zz is not available');

    expect(upsert).not.toHaveBeenCalled();
  });

  it('rejects a duplicated code before writing anything', async () => {
    validateAndResolveLanguageIds.mockRejectedValue(
      new BadRequestException('Language es is repeated'),
    );

    await expect(
      service.updateMany([{ key: 'default_languages', value: 'es,es' }]),
    ).rejects.toThrow('Language es is repeated');

    expect(upsert).not.toHaveBeenCalled();
  });

  it('a rejected languages entry leaves an earlier, otherwise-valid entry in the same call unwritten', async () => {
    validateAndResolveLanguageIds.mockRejectedValue(
      new BadRequestException('Language zz is not available'),
    );

    await expect(
      service.updateMany([
        { key: 'movies_enabled', value: 'true' },
        { key: 'default_languages', value: 'zz' },
      ]),
    ).rejects.toThrow('Language zz is not available');

    expect(upsert).not.toHaveBeenCalled();
  });

  // Spec 030, T007
  it('accepts a regional variant tag and stores it unmodified', async () => {
    validateAndResolveLanguageIds.mockResolvedValue([spanishLatam.id]);

    await service.updateMany([{ key: 'default_languages', value: 'es-419' }]);

    expect(validateAndResolveLanguageIds).toHaveBeenCalledWith(['es-419']);
    expect(upsert).toHaveBeenCalledWith({
      where: { key: 'default_languages' },
      update: { value: 'es-419' },
      create: { key: 'default_languages', value: 'es-419' },
    });
  });

  it('stores the normalized joined list rather than echoing the raw input', async () => {
    validateAndResolveLanguageIds.mockResolvedValue([spanish.id, english.id]);

    await service.updateMany([{ key: 'default_languages', value: 'es , en' }]);

    const call = upsert.mock.calls[0][0];
    expect(call.update.value).toBe('es,en');
    expect(call.update.value).not.toBe('es , en');
  });
});

// This suite exists because otherwise a `schedule_*_cron` value that
// `new CronTime()` cannot parse would only surface as a scheduler that
// silently never fires — the job registered against a bad cron expression
// throws deep inside `cron`'s own scheduling internals, nowhere near the
// settings write that introduced it, and by then the stored value already
// looks "saved" to whoever set it. Each case fails if the cron-kind branch,
// its i18n key, or the write-nothing-on-failure ordering is removed.
describe('SettingsService — cron kind', () => {
  let service: SettingsService;
  let upsert: jest.Mock;
  let findMany: jest.Mock;

  beforeEach(async () => {
    upsert = jest.fn().mockResolvedValue({});
    findMany = jest.fn().mockResolvedValue([]);

    const prisma = {
      setting: { upsert, findMany },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: MediaRootsService,
          useValue: { resolveFromRoot: jest.fn() },
        },
        {
          provide: LanguagesService,
          useValue: { validateAndResolveLanguageIds: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
  });

  it('rejects a schedule_*_cron value that is not a valid cron expression, without writing it', async () => {
    let caught: unknown;

    try {
      await service.updateMany([
        { key: 'schedule_refresh_movies_cron', value: 'every 5 minutes' },
      ]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      i18n: { key: 'error.setting.expected_cron' },
    });
    expect(upsert).not.toHaveBeenCalled();
  });
});

// This suite exists because otherwise the subtitle format lists fail with no
// error anywhere: a list that accepted an id from the other group (an image id
// in the text list) or dropped an empty value would reach storage, and the
// worker would then keep or discard subtitle tracks in every future encode
// with nothing thrown. Each case fails if the group check, the empty-list
// pass-through, or the dedupe/catalog-order normalization is removed.
describe('SettingsService — enum_list kind', () => {
  let service: SettingsService;
  let upsert: jest.Mock;

  beforeEach(async () => {
    upsert = jest.fn().mockResolvedValue({});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        {
          provide: PrismaService,
          useValue: {
            setting: { upsert, findMany: jest.fn().mockResolvedValue([]) },
          },
        },
        {
          provide: MediaRootsService,
          useValue: { resolveFromRoot: jest.fn() },
        },
        {
          provide: LanguagesService,
          useValue: { validateAndResolveLanguageIds: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
  });

  it.each(['srt,pgs', 'srt,foo'])(
    'refuses %s in the text list without writing anything',
    async (value) => {
      let caught: unknown;

      try {
        await service.updateMany([
          { key: 'subtitles_enabled', value: 'true' },
          { key: 'subtitles_text_formats', value },
        ]);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(BadRequestException);
      expect((caught as BadRequestException).getResponse()).toMatchObject({
        i18n: {
          key: 'error.setting.expected_enum_list',
          params: {
            key: 'subtitles_text_formats',
            options: 'srt, ass, webvtt, mov_text',
          },
        },
      });
      expect(upsert).not.toHaveBeenCalled();
    },
  );

  it('stores an empty selection as an empty string instead of refusing or skipping it', async () => {
    await service.updateMany([{ key: 'subtitles_text_formats', value: '' }]);

    expect(upsert).toHaveBeenCalledWith({
      where: { key: 'subtitles_text_formats' },
      update: { value: '' },
      create: { key: 'subtitles_text_formats', value: '' },
    });
  });

  it('trims, dedupes and stores ids in catalog order', async () => {
    await service.updateMany([
      { key: 'subtitles_text_formats', value: 'ass, srt,srt' },
    ]);

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { value: 'srt,ass' } }),
    );
  });
});

// This suite exists because the subtitle provider credentials must never be
// writable through `updateSettings`: only `saveSubtitleProvider` validates
// them together, and a key written around it would read as configured with no
// error anywhere. None has a catalog entry, so the not-editable refusal is the
// only guard; a case fails if one of them is ever added to the catalog.
describe('SettingsService — subtitle provider credentials', () => {
  // Spec 121, AC-13; Spec 133, AC-12
  it.each([
    'opensubtitles_username',
    'opensubtitles_password',
    'opensubtitles_api_key',
    'subdivx_api_key',
  ])('refuses %s as not editable and writes nothing', async (key) => {
    const upsert = jest.fn().mockResolvedValue({});
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        {
          provide: PrismaService,
          useValue: {
            setting: { upsert, findMany: jest.fn().mockResolvedValue([]) },
          },
        },
        {
          provide: MediaRootsService,
          useValue: { resolveFromRoot: jest.fn() },
        },
        {
          provide: LanguagesService,
          useValue: { validateAndResolveLanguageIds: jest.fn() },
        },
      ],
    }).compile();

    let caught: unknown;
    try {
      await module.get(SettingsService).updateMany([{ key, value: 'x' }]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      i18n: { key: 'error.setting.not_editable', params: { key } },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('refuses an opensubtitles_api_key entry as not editable and writes nothing', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        {
          provide: PrismaService,
          useValue: {
            setting: { upsert, findMany: jest.fn().mockResolvedValue([]) },
          },
        },
        {
          provide: MediaRootsService,
          useValue: { resolveFromRoot: jest.fn() },
        },
        {
          provide: LanguagesService,
          useValue: { validateAndResolveLanguageIds: jest.fn() },
        },
      ],
    }).compile();
    const service = module.get<SettingsService>(SettingsService);

    let caught: unknown;
    try {
      await service.updateMany([
        { key: 'opensubtitles_api_key', value: 'fake-key' },
      ]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      i18n: {
        key: 'error.setting.not_editable',
        params: { key: 'opensubtitles_api_key' },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });
});

// This suite exists because otherwise a `music_format` the worker has no
// encoder for (an `aac` typed into the catalog options, or the entry
// downgraded to a free string) would be stored with no error anywhere and
// only surface later as every music conversion failing. It also pins the
// two keys as editable: a missing catalog entry would refuse every save of
// the music settings tab.
describe('SettingsService — music audio format', () => {
  let service: SettingsService;
  let upsert: jest.Mock;

  beforeEach(async () => {
    upsert = jest.fn().mockResolvedValue({});
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        {
          provide: PrismaService,
          useValue: {
            setting: { upsert, findMany: jest.fn().mockResolvedValue([]) },
          },
        },
        {
          provide: MediaRootsService,
          useValue: { resolveFromRoot: jest.fn() },
        },
        {
          provide: LanguagesService,
          useValue: { validateAndResolveLanguageIds: jest.fn() },
        },
      ],
    }).compile();
    service = module.get<SettingsService>(SettingsService);
  });

  // Spec 127, AC-10
  it('refuses music_format = aac with expected_enum and writes nothing', async () => {
    let caught: unknown;
    try {
      await service.updateMany([
        { key: 'music_conversion_enabled', value: 'true' },
        { key: 'music_format', value: 'aac' },
      ]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      i18n: {
        key: 'error.setting.expected_enum',
        params: { key: 'music_format', options: 'flac, opus, mp3' },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  // Spec 127, REQ-1
  it.each(['flac', 'opus', 'mp3'])(
    'accepts music_format = %s',
    async (value) => {
      await service.updateMany([
        { key: 'music_format', value },
        { key: 'music_conversion_enabled', value: 'false' },
      ]);

      expect(upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { key: 'music_format' } }),
      );
      expect(upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { key: 'music_conversion_enabled' } }),
      );
    },
  );
});

// This suite exists because otherwise a `music_compilations_folder` holding a
// slash, a `..` or an edge space would be stored with no error anywhere and
// later become the first path segment of every Various Artists album: a
// nested or escaping folder, or one Jellyfin and the hand-kept library spell
// differently, so compilations land beside the existing ones instead of in
// them. The all-or-nothing case defends the "writes nothing" half of the refusal:
// a valid layout in the same save must not be written either.
describe('SettingsService — music library filing', () => {
  let service: SettingsService;
  let upsert: jest.Mock;
  let resolveFromRoot: jest.Mock;

  beforeEach(async () => {
    upsert = jest.fn().mockResolvedValue({});
    resolveFromRoot = jest.fn().mockResolvedValue('/library/Music');
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        {
          provide: PrismaService,
          useValue: {
            setting: { upsert, findMany: jest.fn().mockResolvedValue([]) },
          },
        },
        { provide: MediaRootsService, useValue: { resolveFromRoot } },
        {
          provide: LanguagesService,
          useValue: { validateAndResolveLanguageIds: jest.fn() },
        },
      ],
    }).compile();
    service = module.get<SettingsService>(SettingsService);
  });

  async function refusal(value: string): Promise<unknown> {
    try {
      await service.updateMany([
        { key: 'music_library_layout', value: 'album_year' },
        { key: 'music_compilations_folder', value },
      ]);
    } catch (error) {
      return error;
    }
    return undefined;
  }

  // Spec 128, REQ-1 AC-10
  it.each([
    ['a/b', 'a/b'],
    ['a backslash', 'a\\b'],
    ['..', '..'],
    ['.', '.'],
    ['a leading space', ' x'],
    ['a trailing space', 'x '],
    ['the empty string', ''],
    ['a NUL byte', 'a\0b'],
    ['256 bytes of multibyte text', 'é'.repeat(128)],
  ])(
    'refuses %s with expected_folder_name and writes nothing',
    async (_label, value) => {
      const caught = await refusal(value);

      expect(caught).toBeInstanceOf(BadRequestException);
      expect((caught as BadRequestException).getResponse()).toMatchObject({
        i18n: {
          key: 'error.setting.expected_folder_name',
          params: { key: 'music_compilations_folder' },
        },
      });
      expect(upsert).not.toHaveBeenCalled();
    },
  );

  // Spec 128, REQ-1
  it.each([
    'Recopilaciones',
    'Various Artists',
    'S&M',
    '...And Justice',
    'é'.repeat(127) + 'a',
  ])('accepts %s as a folder name and stores it unchanged', async (value) => {
    await service.updateMany([{ key: 'music_compilations_folder', value }]);

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: 'music_compilations_folder' },
        update: { value },
      }),
    );
  });

  // Spec 128, REQ-1
  it('refuses a music_library_layout outside the three layouts with expected_enum', async () => {
    await expect(
      service.updateMany([{ key: 'music_library_layout', value: 'flat' }]),
    ).rejects.toMatchObject({
      response: {
        i18n: {
          key: 'error.setting.expected_enum',
          params: {
            key: 'music_library_layout',
            options: 'perceptor, album_year, disc_folders',
          },
        },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  // Spec 128, REQ-1
  it('validates path_music against the library root, not the downloads root', async () => {
    await service.updateMany([{ key: 'path_music', value: 'Music' }]);

    expect(resolveFromRoot).toHaveBeenCalledWith('library', 'Music');
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: 'path_music' } }),
    );
  });
});

// This suite exists because otherwise a `music_cover_size` of 50000 or a
// `music_genres_max` of 0 would be stored with no error anywhere and only
// surface later as every filed track carrying an absurd cover or no genre at
// all. It also pins the range as opt-in per catalog entry: a range leaking
// onto `media_server_port` would refuse valid ports, and a refused entry must
// not let an earlier valid one in the same save be written.
describe('SettingsService — int range', () => {
  let service: SettingsService;
  let upsert: jest.Mock;

  beforeEach(async () => {
    upsert = jest.fn().mockResolvedValue({});
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        {
          provide: PrismaService,
          useValue: {
            setting: { upsert, findMany: jest.fn().mockResolvedValue([]) },
          },
        },
        {
          provide: MediaRootsService,
          useValue: { resolveFromRoot: jest.fn() },
        },
        {
          provide: LanguagesService,
          useValue: { validateAndResolveLanguageIds: jest.fn() },
        },
      ],
    }).compile();
    service = module.get<SettingsService>(SettingsService);
  });

  // Spec 138, NFR-2 AC-8
  it.each([
    ['music_cover_size', '99', 100, 3000],
    ['music_cover_size', '3001', 100, 3000],
    ['music_genres_max', '0', 1, 10],
    ['music_genres_max', '11', 1, 10],
    // Spec 153, AC-2
    ['music_cover_quality', '0', 1, 100],
    ['music_cover_quality', '101', 1, 100],
  ])(
    'refuses %s = %s with out_of_range and its bounds',
    async (key, value, min, max) => {
      await expect(service.updateMany([{ key, value }])).rejects.toMatchObject({
        response: {
          i18n: {
            key: 'error.setting.out_of_range',
            params: { key, min, max },
          },
        },
      });
      expect(upsert).not.toHaveBeenCalled();
    },
  );

  // Spec 138, REQ-1 REQ-6
  it.each([
    ['music_cover_size', '100'],
    ['music_cover_size', '3000'],
    ['music_genres_max', '1'],
    ['music_genres_max', '10'],
  ])('accepts %s = %s', async (key, value) => {
    await service.updateMany([{ key, value }]);

    expect(upsert).toHaveBeenCalledWith({
      where: { key },
      update: { value },
      create: { key, value },
    });
  });

  // Spec 138, NFR-2
  it('refuses a non-integer cover size with expected_int', async () => {
    await expect(
      service.updateMany([{ key: 'music_cover_size', value: '500.5' }]),
    ).rejects.toMatchObject({
      response: {
        i18n: {
          key: 'error.setting.expected_int',
          params: { key: 'music_cover_size' },
        },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  // Spec 153, AC-2
  it('refuses a non-integer cover quality with expected_int', async () => {
    await expect(
      service.updateMany([{ key: 'music_cover_quality', value: 'abc' }]),
    ).rejects.toMatchObject({
      response: {
        i18n: {
          key: 'error.setting.expected_int',
          params: { key: 'music_cover_quality' },
        },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('still accepts media_server_port = 70000, which declares no range', async () => {
    await service.updateMany([{ key: 'media_server_port', value: '70000' }]);

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: 'media_server_port' } }),
    );
  });

  // Spec 138, NFR-2 AC-8
  it('a refused entry leaves the other entries of the same call unwritten', async () => {
    await expect(
      service.updateMany([
        { key: 'music_cover_size', value: '1000' },
        { key: 'music_format', value: 'flac' },
        { key: 'music_genres_max', value: '11' },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(upsert).not.toHaveBeenCalled();
  });
});

// This suite exists because otherwise a client re-submitting the `stored` mask
// it was shown would overwrite the real Discogs token with that word, and the
// only symptom would be Discogs rejecting later requests. Spec 140, NFR-6.
describe('SettingsService discogs_token mask', () => {
  const build = () => {
    const upsert = jest.fn().mockResolvedValue({});
    const service = new SettingsService(
      {
        setting: { upsert, findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService,
      {} as MediaRootsService,
      {} as LanguagesService,
    );
    return { service, upsert };
  };

  it('ignores the mask and still writes the rest of the submission', async () => {
    const { service, upsert } = build();

    await service.updateMany([
      { key: 'discogs_token', value: 'stored' },
      { key: 'music_enabled', value: 'true' },
    ]);

    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: 'music_enabled' } }),
    );
  });

  it.each(['new-token', ''])(
    'writes %j over the stored token',
    async (value) => {
      const { service, upsert } = build();

      await service.updateMany([{ key: 'discogs_token', value }]);

      expect(upsert).toHaveBeenCalledWith(
        expect.objectContaining({ update: { value } }),
      );
    },
  );
});

// This suite exists because the album artist is written into files: a blank or
// oversized value stored tags every compilation with it, a change that marks no
// album leaves the library on the old value forever, and a save that changes
// nothing but marks every album rewrites the whole library for no reason
// (Spec 154, REQ-5 REQ-6 AC-7).
describe('SettingsService — compilations album artist', () => {
  const KEY = 'music_compilations_album_artist';
  let stored: string;
  let upsert: jest.Mock;
  let updateMany: jest.Mock;
  let service: SettingsService;

  beforeEach(() => {
    stored = 'Various Artists';
    upsert = jest.fn(({ update }) => {
      stored = update.value;
      return Promise.resolve({});
    });
    updateMany = jest.fn().mockResolvedValue({ count: 1 });
    service = new SettingsService(
      {
        setting: {
          upsert,
          findMany: jest.fn(async () => [{ key: KEY, value: stored }]),
        },
        musicAlbum: { updateMany },
      } as unknown as PrismaService,
      {} as MediaRootsService,
      {} as LanguagesService,
    );
  });

  it.each([
    ['blank', '   '],
    ['256 characters long', 'a'.repeat(256)],
  ])('refuses a value that is %s and writes nothing', async (_label, value) => {
    await expect(
      service.updateMany([{ key: KEY, value }], 'user-a'),
    ).rejects.toMatchObject({
      status: 400,
      response: { i18n: { key: 'error.setting.expected_album_artist' } },
    });
    expect(upsert).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('stores a changed value trimmed and marks only compilations holding a file Perceptor filed', async () => {
    await service.updateMany(
      [{ key: KEY, value: '  Varios Artistas ' }],
      'user-a',
    );

    expect(stored).toBe('Varios Artistas');
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        compilation: true,
        tracks: { some: { filePath: { not: null }, fileAdopted: false } },
      },
      data: { retagOwedAt: expect.any(Date), retagOwedById: 'user-a' },
    });
  });

  it('marks nothing when the value is the one already stored', async () => {
    await service.updateMany(
      [{ key: KEY, value: ' Various Artists ' }],
      'user-a',
    );

    expect(updateMany).not.toHaveBeenCalled();
  });
});

// This suite exists because otherwise an overlapping `path_devices` fails with
// no error anywhere: saved inside `path_music`, the media server indexes every
// hardlinked phone copy as a second library, and saved around it, the folder
// the worker is allowed to delete from holds the library itself. Moving it
// while a phone is linked is as quiet: the shared folder stays behind, never
// rebuilt or removed again.
describe('SettingsService — devices folder', () => {
  let service: SettingsService;
  let upsert: jest.Mock;
  let count: jest.Mock;
  let devices: { removedAt: Date | null }[];
  let stored: Record<string, string>;

  beforeEach(async () => {
    stored = {
      path_devices: 'Devices',
      path_music: 'Media/Music',
      path_movies: 'Movies',
      path_shows: 'Shows',
      path_shorts: 'Shorts',
    };
    upsert = jest.fn().mockResolvedValue({});
    devices = [];
    count = jest.fn(
      async (args?: { where?: { removedAt: null } }) =>
        devices.filter(
          (device) => !args?.where || device.removedAt === args.where.removedAt,
        ).length,
    );
    const findMany = jest.fn(async () =>
      Object.entries(stored).map(([key, value]) => ({ key, value })),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        {
          provide: PrismaService,
          useValue: { setting: { upsert, findMany }, musicDevice: { count } },
        },
        {
          provide: MediaRootsService,
          useValue: { resolveFromRoot: jest.fn() },
        },
        { provide: LanguagesService, useValue: {} },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
  });

  const overlap = {
    status: 400,
    response: { i18n: { key: 'error.settings.path_devices_overlap' } },
  };
  const inUse = {
    status: 400,
    response: { i18n: { key: 'error.settings.path_devices_in_use' } },
  };

  it.each([
    ['equal to the music folder', 'Media/Music'],
    ['equal to it with a trailing slash', 'Media/Music/'],
    ['inside the music folder', 'Media/Music/Phones'],
    ['containing the music folder', 'Media'],
    ['the library root itself', '.'],
    ['inside the movies folder', 'Movies/Phones'],
    ['inside the series folder', './Shows/Phones'],
    ['equal to the shorts folder', 'Shorts'],
  ])(
    'refuses a devices folder %s and writes nothing',
    async (_label, value) => {
      await expect(
        service.updateMany([{ key: 'path_devices', value }]),
      ).rejects.toMatchObject(overlap);
      expect(upsert).not.toHaveBeenCalled();
    },
  );

  it.each(['path_music', 'path_movies', 'path_shows', 'path_shorts'])(
    'refuses moving %s into or around the devices folder',
    async (key) => {
      stored.path_devices = 'Phones/Sync';

      for (const value of ['Phones/Sync', 'Phones/Sync/Inside', 'Phones']) {
        await expect(
          service.updateMany([{ key, value }]),
        ).rejects.toMatchObject(overlap);
      }
      expect(upsert).not.toHaveBeenCalled();
    },
  );

  it('refuses one request that moves both keys onto each other', async () => {
    await expect(
      service.updateMany([
        { key: 'path_music', value: 'Elsewhere' },
        { key: 'path_devices', value: 'Elsewhere/Phones' },
      ]),
    ).rejects.toMatchObject(overlap);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('judges one request by the values it leaves behind, not the stored ones', async () => {
    await service.updateMany([
      { key: 'path_music', value: 'Elsewhere' },
      { key: 'path_devices', value: 'Media/Music' },
    ]);

    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it('accepts a sibling that only shares a name prefix', async () => {
    await service.updateMany([
      { key: 'path_devices', value: 'Media/Music-phones' },
    ]);

    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a phone is linked', null],
    ['a removed phone still has its row', new Date()],
  ])(
    'refuses moving the devices folder while %s and writes nothing',
    async (_label, removedAt) => {
      devices = [{ removedAt }];

      await expect(
        service.updateMany([{ key: 'path_devices', value: 'Phones' }]),
      ).rejects.toMatchObject(inUse);
      expect(upsert).not.toHaveBeenCalled();
    },
  );

  it('allows moving it when no device row is left', async () => {
    await service.updateMany([{ key: 'path_devices', value: 'Phones' }]);

    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('saves a form that resends the current devices folder while a phone is linked', async () => {
    devices = [{ removedAt: null }];

    await service.updateMany([
      { key: 'path_devices', value: 'Devices' },
      { key: 'path_music', value: 'Media/Music' },
    ]);

    expect(upsert).toHaveBeenCalledTimes(2);
  });
});
