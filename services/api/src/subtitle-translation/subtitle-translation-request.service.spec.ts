// A request accepted when it should be refused runs for an hour against the wrong track, the wrong
// file or a second copy of itself, and a mode derived backwards sends the wrong prompt. None of
// these raises an error.
import { HttpException } from '@nestjs/common';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { SubtitleTranslationRequestService } from './subtitle-translation-request.service';
import {
  translationHarness,
  TranslationHarness,
} from './testing/translation-harness';

describe('SubtitleTranslationRequestService', () => {
  let h: TranslationHarness;
  let location: { locate: jest.Mock };
  let service: SubtitleTranslationRequestService;
  let iso3: string;

  beforeEach(async () => {
    h = await translationHarness();
    location = { locate: jest.fn() };
    iso3 = 'spa';
    h.prisma.language.findUnique.mockImplementation(() =>
      Promise.resolve({ iso3 }),
    );
    Object.assign(h.movie, {
      fileSubtitleSources: [
        { ordinal: 0, codec: 'subrip', languageIso3: 'spa', title: 'España' },
        { ordinal: 2, codec: 'ass', languageIso3: null, title: null },
      ],
    });
    service = new SubtitleTranslationRequestService(
      h.prisma as never,
      h.embed,
      location as never,
      h.driver,
      h.staging,
    );
  });

  afterEach(() => h.cleanup());

  const request = (over: Record<string, unknown> = {}) =>
    service.request(
      { movieId: 1, sourceId: 'track:0', targetTag: 'es-419', ...over },
      'u1',
    );

  const refusal = async (over: Record<string, unknown> = {}) => {
    const error = await request(over).then(
      () => undefined,
      (e: HttpException) => e,
    );
    expect(h.translations.filter((row) => row.status === 'QUEUED')).toEqual([]);
    return (error?.getResponse() as { i18n: { key: string } }).i18n.key;
  };

  const notOwned = () => h.prisma.movie.findFirst.mockResolvedValue(null);
  const noFile = () => Object.assign(h.movie, { filePath: null });
  const held = () =>
    Object.assign(h.movie, {
      filePath: null,
      mediaServerPresentAt: new Date(),
    });

  it('refuses in order: capability before ownership', async () => {
    h.models.length = 0;
    notOwned();

    expect(await refusal()).toBe(ERROR_KEYS.SUBTITLE_TRANSLATION_UNAVAILABLE);
  });

  it('refuses a title the caller does not own before looking at its file', async () => {
    notOwned();
    noFile();

    expect(await refusal()).toBe(ERROR_KEYS.MOVIE_NOT_FOUND);
  });

  it('refuses a title with no file and no media server holding it', async () => {
    noFile();

    expect(await refusal()).toBe(
      ERROR_KEYS.SUBTITLE_TRANSLATION_NO_LIBRARY_PATH,
    );
  });

  it.each([
    ['unavailable', ERROR_KEYS.SUBTITLE_TRANSLATION_MEDIA_SERVER_UNAVAILABLE],
    ['outside_library', ERROR_KEYS.SUBTITLE_EMBED_OUTSIDE_LIBRARY],
    ['not_held', ERROR_KEYS.SUBTITLE_TRANSLATION_NO_LIBRARY_PATH],
    ['no_client', ERROR_KEYS.SUBTITLE_TRANSLATION_NO_LIBRARY_PATH],
  ])('maps a %s library lookup', async (reason, key) => {
    held();
    location.locate.mockResolvedValue({ reason });

    expect(await refusal()).toBe(key);
  });

  it('stores the path the media server reports', async () => {
    held();
    location.locate.mockResolvedValue({ path: h.mkv });

    await request();

    expect(h.translations[0].libraryPath).toBe(h.mkv);
  });

  it('refuses a source that is not stored, a source with no language and an unknown target', async () => {
    expect(await refusal({ sourceId: 'track:9' })).toBe(
      ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_NOT_FOUND,
    );
    expect(await refusal({ sourceId: 'track:2' })).toBe(
      ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_LANGUAGE_UNKNOWN,
    );
    h.prisma.language.findUnique.mockResolvedValue(null as never);
    expect(await refusal()).toBe(
      ERROR_KEYS.SUBTITLE_TRANSLATION_TARGET_NOT_FOUND,
    );
  });

  it('refuses a second request while one is in flight', async () => {
    h.seed({ status: 'EMBEDDING' });

    expect(await refusal()).toBe(ERROR_KEYS.SUBTITLE_TRANSLATION_BUSY);
    expect(h.translations).toHaveLength(1);
  });

  it('is busy when the guarded create loses a race', async () => {
    const { Prisma } =
      jest.requireActual<typeof import('@prisma/client')>('@prisma/client');
    h.prisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('conflict', {
        code: 'P2034',
        clientVersion: '7',
      }),
    );

    expect(await refusal()).toBe(ERROR_KEYS.SUBTITLE_TRANSLATION_BUSY);
    expect(h.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });

  it('is not refused by an embed in flight', async () => {
    h.embeds.push({ id: 1, movieId: 1, status: 'RUNNING' });

    await expect(request()).resolves.toMatchObject({ status: 'EXTRACTING' });
  });

  it.each([
    ['eng', 'spa', 'es', 'TRANSLATE'],
    ['spa', 'spa', 'es-419', 'ADAPT'],
    ['spa', 'spa', 'es', 'ADAPT'],
  ])('derives %s to %s (%s) as %s', async (from, to, targetTag, mode) => {
    Object.assign(h.movie, {
      fileSubtitleSources: [
        { ordinal: 0, codec: 'subrip', languageIso3: from, title: null },
      ],
    });
    iso3 = to;

    await request({ targetTag });

    expect(h.translations[0]).toMatchObject({
      mode,
      targetTag,
      modelId: 3,
      modelDisplayName: 'gemma',
      requestedById: 'u1',
      sourceOrdinal: 0,
      sourceLanguageIso3: from,
    });
  });
});
