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
        { provide: MediaRootsService, useValue: { resolveFromRoot: jest.fn() } },
        { provide: LanguagesService, useValue: { validateAndResolveLanguageIds } },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
  });

  it('trims whitespace around each code before validating and storing', async () => {
    validateAndResolveLanguageIds.mockResolvedValue([spanish.id, english.id]);

    await service.updateMany([{ key: 'default_languages', value: ' es , en ' }]);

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
        { provide: MediaRootsService, useValue: { resolveFromRoot: jest.fn() } },
        { provide: LanguagesService, useValue: { validateAndResolveLanguageIds: jest.fn() } },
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
        { provide: PrismaService, useValue: { setting: { upsert, findMany: jest.fn().mockResolvedValue([]) } } },
        { provide: MediaRootsService, useValue: { resolveFromRoot: jest.fn() } },
        { provide: LanguagesService, useValue: { validateAndResolveLanguageIds: jest.fn() } },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
  });

  it.each(['srt,pgs', 'srt,foo'])('refuses %s in the text list without writing anything', async (value) => {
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
        params: { key: 'subtitles_text_formats', options: 'srt, ass, webvtt, mov_text' },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('stores an empty selection as an empty string instead of refusing or skipping it', async () => {
    await service.updateMany([{ key: 'subtitles_text_formats', value: '' }]);

    expect(upsert).toHaveBeenCalledWith({
      where: { key: 'subtitles_text_formats' },
      update: { value: '' },
      create: { key: 'subtitles_text_formats', value: '' },
    });
  });

  it('trims, dedupes and stores ids in catalog order', async () => {
    await service.updateMany([{ key: 'subtitles_text_formats', value: 'ass, srt,srt' }]);

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { value: 'srt,ass' } }),
    );
  });
});

// This suite exists because the OpenSubtitles application key must never be
// writable through Settings: Perceptor ships one key per application, and an
// administrator pasting one into the database would be stored in plain text
// and returned by the settings query with no error anywhere. The key has no
// catalog entry, so the not-editable refusal is the only guard; the case
// fails if an `opensubtitles_api_key` entry is ever added to the catalog.
describe('SettingsService — OpenSubtitles application key', () => {
  // Spec 121, AC-13
  it.each(['opensubtitles_username', 'opensubtitles_password', 'subdivx_api_key'])(
    'refuses %s as not editable and writes nothing',
    async (key) => {
      const upsert = jest.fn().mockResolvedValue({});
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SettingsService,
          { provide: PrismaService, useValue: { setting: { upsert, findMany: jest.fn().mockResolvedValue([]) } } },
          { provide: MediaRootsService, useValue: { resolveFromRoot: jest.fn() } },
          { provide: LanguagesService, useValue: { validateAndResolveLanguageIds: jest.fn() } },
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
    },
  );

  it('refuses an opensubtitles_api_key entry as not editable and writes nothing', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        { provide: PrismaService, useValue: { setting: { upsert, findMany: jest.fn().mockResolvedValue([]) } } },
        { provide: MediaRootsService, useValue: { resolveFromRoot: jest.fn() } },
        { provide: LanguagesService, useValue: { validateAndResolveLanguageIds: jest.fn() } },
      ],
    }).compile();
    const service = module.get<SettingsService>(SettingsService);

    let caught: unknown;
    try {
      await service.updateMany([{ key: 'opensubtitles_api_key', value: 'fake-key' }]);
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
        { provide: PrismaService, useValue: { setting: { upsert, findMany: jest.fn().mockResolvedValue([]) } } },
        { provide: MediaRootsService, useValue: { resolveFromRoot: jest.fn() } },
        { provide: LanguagesService, useValue: { validateAndResolveLanguageIds: jest.fn() } },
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
  it.each(['flac', 'opus', 'mp3'])('accepts music_format = %s', async (value) => {
    await service.updateMany([
      { key: 'music_format', value },
      { key: 'music_conversion_enabled', value: 'false' },
    ]);

    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'music_format' } }));
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'music_conversion_enabled' } }));
  });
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
        { provide: PrismaService, useValue: { setting: { upsert, findMany: jest.fn().mockResolvedValue([]) } } },
        { provide: MediaRootsService, useValue: { resolveFromRoot } },
        { provide: LanguagesService, useValue: { validateAndResolveLanguageIds: jest.fn() } },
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
  ])('refuses %s with expected_folder_name and writes nothing', async (_label, value) => {
    const caught = await refusal(value);

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      i18n: {
        key: 'error.setting.expected_folder_name',
        params: { key: 'music_compilations_folder' },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  // Spec 128, REQ-1
  it.each(['Recopilaciones', 'Various Artists', 'S&M', '...And Justice', 'é'.repeat(127) + 'a'])(
    'accepts %s as a folder name and stores it unchanged',
    async (value) => {
      await service.updateMany([{ key: 'music_compilations_folder', value }]);

      expect(upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { key: 'music_compilations_folder' }, update: { value } }),
      );
    },
  );

  // Spec 128, REQ-1
  it('refuses a music_library_layout outside the three layouts with expected_enum', async () => {
    await expect(service.updateMany([{ key: 'music_library_layout', value: 'flat' }])).rejects.toMatchObject({
      response: {
        i18n: {
          key: 'error.setting.expected_enum',
          params: { key: 'music_library_layout', options: 'perceptor, album_year, disc_folders' },
        },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  // Spec 128, REQ-1
  it('validates path_music against the library root, not the downloads root', async () => {
    await service.updateMany([{ key: 'path_music', value: 'Music' }]);

    expect(resolveFromRoot).toHaveBeenCalledWith('library', 'Music');
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'path_music' } }));
  });
});
