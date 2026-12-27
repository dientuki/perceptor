import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { ActiveEmbedGuard } from '@/subtitle-embed/active-embed.guard';
import { EmbedSettled } from '@/subtitle-embed/embed-settled';
import { SubtitleEmbedService } from '@/subtitle-embed/subtitle-embed.service';
import { SubtitleTranslationStaging } from '../staging';
import { SubtitleTranslationDriver } from '../subtitle-translation.driver';

export type Row = Record<string, unknown>;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([field, condition]) => {
    if (field === 'OR') {
      return (condition as Row[]).some((branch) => matches(row, branch));
    }
    const value = row[field] ?? null;
    if (condition === null || typeof condition !== 'object') {
      return value === condition;
    }
    const filter = condition as {
      in?: unknown[];
      not?: unknown;
      gt?: Date;
    };
    if (filter.in) return filter.in.includes(value);
    if (filter.gt) return (value as Date) > filter.gt;
    if ('not' in filter) return value !== filter.not;
    return true;
  });
}

function table(rows: Row[], include: (row: Row) => Row = (row) => row) {
  const find = (where?: Row) => rows.filter((row) => matches(row, where));
  return {
    count: jest.fn(({ where }: { where?: Row } = {}) =>
      Promise.resolve(find(where).length),
    ),
    findMany: jest.fn(({ where }: { where?: Row } = {}) =>
      Promise.resolve(find(where).map((row) => include({ ...row }))),
    ),
    findFirst: jest.fn(({ where }: { where?: Row } = {}) => {
      const found = find(where)[0];
      return Promise.resolve(found ? include({ ...found }) : null);
    }),
    findUnique: jest.fn(({ where }: { where: Row }) => {
      const found = find(where)[0];
      return Promise.resolve(found ? include({ ...found }) : null);
    }),
    create: jest.fn(({ data }: { data: Row }) => {
      const row = {
        id: rows.length + 1,
        createdAt: new Date(),
        errorKey: null,
        warningKey: null,
        finishedAt: null,
        uploadEmbedId: null,
        resultEmbedId: null,
        ...data,
      };
      rows.push(row);
      return Promise.resolve({ ...row });
    }),
    update: jest.fn(({ where, data }: { where: Row; data: Row }) =>
      Promise.resolve(Object.assign(find(where)[0], data)),
    ),
    updateMany: jest.fn(({ where, data }: { where: Row; data: Row }) => {
      const found = find(where);
      for (const row of found) Object.assign(row, data);
      return Promise.resolve({ count: found.length });
    }),
    delete: jest.fn(({ where }: { where: Row }) => {
      rows.splice(rows.indexOf(find(where)[0]), 1);
      return Promise.resolve({});
    }),
  };
}

export const SOURCE_SRT =
  '1\n00:00:01,000 --> 00:00:02,000\nHola\n\n2\n00:00:03,000 --> 00:00:04,000\nVale\n\n';

export async function translationHarness() {
  const base = await mkdtemp(join(tmpdir(), 'translation-spec-'));
  const library = join(base, 'library');
  await mkdir(library);
  await mkdir(join(base, 'downloads'));
  const mkv = join(library, 'Movie (2020).mkv');
  await writeFile(mkv, 'mkv');

  const mediaRoots = new MediaRootsService([
    {
      id: 'library',
      label: 'Biblioteca',
      hostPath: '/host/library',
      containerPath: library,
    },
    {
      id: 'downloads',
      label: 'Descargas',
      hostPath: '/host/downloads',
      containerPath: join(base, 'downloads'),
    },
  ]);

  const translations: Row[] = [];
  const embeds: Row[] = [];
  const models: Row[] = [
    {
      id: 3,
      model: 'gemma',
      label: null,
      inUse: true,
      provider: { enabled: true, baseUrl: 'http://ollama' },
    },
  ];
  const jobs: Row[] = [];
  const sources: Row[] = [];
  const movie = {
    id: 1,
    tmdbId: 603,
    filePath: mkv,
    mediaServerPresentAt: null,
  };
  const embedOf = (id: unknown) => embeds.find((row) => row.id === id) ?? null;

  const prisma = {
    subtitleTranslation: table(translations, (row) => ({
      ...row,
      uploadEmbed: embedOf(row.uploadEmbedId),
      resultEmbed: embedOf(row.resultEmbedId),
      llmModel: models.find((model) => model.id === row.modelId) ?? null,
      movie,
      episode: null,
    })),
    subtitleEmbed: table(embeds),
    llmModel: table(models),
    processJob: table(jobs),
    mediaSource: table(sources),
    movie: table([movie]),
    language: {
      findUnique: jest.fn(() => Promise.resolve({ iso3: 'spa' })),
      findMany: jest.fn(() =>
        Promise.resolve([
          { tag: 'es', iso2: 'es', iso3: 'spa', trackTitle: 'Español' },
        ]),
      ),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
  );

  const stageQueue = {
    addStageSource: jest.fn().mockResolvedValue(undefined),
  };
  const runQueue = {
    setHandler: jest.fn(),
    addTranslate: jest.fn().mockResolvedValue(undefined),
  };
  const ollama = { chat: jest.fn() };
  const embedQueue = { addEmbed: jest.fn().mockResolvedValue(undefined) };
  const settled = new EmbedSettled();
  const embed = new SubtitleEmbedService(
    prisma as never,
    { createClient: jest.fn().mockResolvedValue(null) } as never,
    mediaRoots,
    embedQueue as never,
    new ActiveEmbedGuard(prisma as never),
    { request: jest.fn() } as never,
    {} as never,
    { removeEmbed: jest.fn() } as never,
    settled,
  );
  const rules = {
    own: jest.fn().mockResolvedValue({ vocabulary: '', grammar: '' }),
  };
  const embedStaged = jest.spyOn(embed, 'embedStaged');
  const staging = new SubtitleTranslationStaging(mediaRoots);
  const driver = new SubtitleTranslationDriver(
    prisma as never,
    staging,
    stageQueue as never,
    runQueue as never,
    ollama as never,
    embed,
    rules as never,
    settled,
  );

  const seed = (over: Row = {}): Row => {
    const row: Row = {
      id: translations.length + 1,
      movieId: 1,
      episodeId: null,
      modelId: 3,
      modelDisplayName: 'gemma',
      uploadEmbedId: null,
      resultEmbedId: null,
      libraryPath: mkv,
      mode: 'ADAPT',
      status: 'QUEUED',
      sourceOrdinal: 0,
      sourceLanguageIso3: 'spa',
      sourceTitle: null,
      targetTag: 'es-419',
      cuesDone: 0,
      cuesTotal: null,
      errorKey: null,
      createdAt: new Date(Date.now() - 60_000 + translations.length),
      finishedAt: null,
      ...over,
    };
    translations.push(row);
    return row;
  };

  const stagingDir = (id: number) =>
    join(base, 'downloads', '.perceptor', 'subtitle-translation', String(id));

  return {
    base,
    mkv,
    movie,
    prisma,
    translations,
    embeds,
    models,
    jobs,
    sources,
    stageQueue,
    runQueue,
    ollama,
    rules,
    embedQueue,
    embedStaged,
    embed,
    settled,
    staging,
    driver,
    seed,
    stagingDir,
    cleanup: () => rm(base, { recursive: true, force: true }),
  };
}

export type TranslationHarness = Awaited<ReturnType<typeof translationHarness>>;
