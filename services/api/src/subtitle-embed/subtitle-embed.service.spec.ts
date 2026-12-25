import { EmbedSettled } from '@/subtitle-embed/embed-settled';
import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { mkdtemp, mkdir, rm as removeTree, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import type { AuthPrincipal } from '@/auth/auth.types';
import { ActiveEmbedGuard } from './active-embed.guard';
import { SubtitleEmbedService, newRequestMemo } from './subtitle-embed.service';
import { SubtitleEmbedInput } from './dto/subtitle-embed.input';
import { SubtitleEmbedSyncService } from './subtitle-embed-sync.service';

const anyDate = (): Date => expect.any(Date) as Date;
const containing = <T extends object>(shape: T): T =>
  expect.objectContaining(shape) as T;
const firstArg = <T>(mock: jest.Mock): T => (mock.mock.calls[0] as [T])[0];

// This suite exists because every failure of the subtitle-embed API side is
// silent. A listing that throws instead of returning [] breaks the whole
// film/series detail page; an embed queued while a replacement encode is in
// flight makes two writers race on one library file and the loser vanishes with
// no error anywhere; a regional track title (`Latino`) written instead of the
// base row's (`Español`) mislabels every embedded track forever; a Jellyfin
// refresh failure that fails the completion report leaves a finished embed
// reading RUNNING; a repeated worker report that notifies Jellyfin twice or
// overwrites a warning hides the very problem the warning exists to show. It
// runs against a real temp directory, the real MediaRootsService and the real
// ActiveEmbedGuard so the path rules and busy rules under test are the
// production ones, with only Prisma, Jellyfin and the queue faked (Article IX,
// Spec 101, REQ-1 REQ-2 REQ-4 REQ-5 REQ-12 REQ-13 REQ-15 REQ-16).
describe('SubtitleEmbedService', () => {
  let libraryProbeQueue: { request: jest.Mock };
  let baseDir: string;
  let libDir: string;
  let mkv: string;
  let mediaRoots: MediaRootsService;
  type Model = Record<string, jest.Mock>;
  let prisma: {
    user: Model;
    movie: Model;
    episode: Model;
    language: Model;
    mediaSource: Model;
    processJob: Model;
    subtitleEmbed: Model;
    $transaction: jest.Mock;
  };
  let client: Record<string, jest.Mock>;
  let mediaServer: { createClient: jest.Mock };
  let queue: { addEmbed: jest.Mock };
  let syncQueue: { addEmbedSync: jest.Mock };
  let uploadStaging: { removeEmbed: jest.Mock };
  let settled: EmbedSettled;
  let settledIds: number[];
  let service: SubtitleEmbedService;

  const admin: AuthPrincipal = {
    type: 'user',
    id: 'u1',
    username: 'admin',
    jti: 'j',
  };
  const hostLib = '/host/library';

  const stream = (name: string, over: Record<string, unknown> = {}) => ({
    hostPath: `${hostLib}/${name}`,
    languageIso3: 'spa',
    isForced: false,
    displayTitle: 'Spanish - SUBRIP - External',
    ...over,
  });

  const input = (
    over: Partial<SubtitleEmbedInput> = {},
  ): SubtitleEmbedInput => ({
    fileName: 'Movie (2020).spa.srt',
    languageIso3: 'spa',
    isDefault: false,
    offsetMs: 0,
    autoOffset: false,
    ...over,
  });

  async function key(promise: Promise<unknown>): Promise<string | undefined> {
    try {
      await promise;
    } catch (error) {
      return (
        (error as HttpException).getResponse() as { i18n?: { key: string } }
      ).i18n?.key;
    }
    return undefined;
  }

  beforeAll(async () => {
    baseDir = await mkdtemp(join(tmpdir(), 'subtitle-embed-spec-'));
    libDir = join(baseDir, 'library');
    await mkdir(libDir, { recursive: true });
    mkv = join(libDir, 'Movie (2020).mkv');
    await writeFile(mkv, 'mkv');
    await writeFile(join(libDir, 'Movie (2020).spa.srt'), '1');
    await writeFile(join(libDir, 'Movie (2020).eng.srt'), '1');
    await writeFile(join(libDir, 'Movie (2020).mp4'), 'mp4');
    mediaRoots = new MediaRootsService([
      {
        id: 'library',
        label: 'Biblioteca',
        hostPath: hostLib,
        containerPath: libDir,
      },
      {
        id: 'downloads',
        label: 'Descargas',
        hostPath: '/host/downloads',
        containerPath: join(baseDir, 'downloads'),
      },
    ]);
  });

  afterAll(async () => {
    await removeTree(baseDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ isAdmin: true }) },
      movie: {
        findUnique: jest.fn().mockResolvedValue({ tmdbId: 603 }),
        findFirst: jest.fn().mockResolvedValue({
          tmdbId: 603,
          filePath: mkv,
          mediaServerPresentAt: null,
        }),
      },
      episode: {
        findUnique: jest.fn().mockResolvedValue({
          episodeNumber: 2,
          season: { seasonNumber: 1, show: { tmdbId: 77 } },
        }),
        findFirst: jest.fn().mockResolvedValue({
          filePath: mkv,
          mediaServerPresentAt: null,
          releaseDate: new Date('2020-01-01'),
          episodeNumber: 2,
          seasonId: 9,
          season: { seasonNumber: 1, show: { tmdbId: 77 } },
        }),
      },
      language: {
        findMany: jest.fn().mockResolvedValue([
          { tag: 'es-419', iso2: 'es', iso3: 'spa', trackTitle: 'Latino' },
          { tag: 'es', iso2: 'es', iso3: 'spa', trackTitle: 'Español' },
          { tag: 'en', iso2: 'en', iso3: 'eng', trackTitle: 'English' },
        ]),
      },
      mediaSource: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      processJob: { count: jest.fn().mockResolvedValue(0) },
      subtitleEmbed: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(({ data }: { data: object }) =>
          Promise.resolve({
            id: 5,
            status: 'QUEUED',
            errorKey: null,
            warningKey: null,
            createdAt: new Date('2026-10-23'),
            finishedAt: null,
            ...data,
          }),
        ),
        delete: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
    );

    client = {
      findByTmdbId: jest.fn().mockResolvedValue('jf-1'),
      listItemSubtitles: jest.fn().mockResolvedValue({
        itemId: 'jf-1',
        mediaHostPath: `${hostLib}/Movie (2020).mkv`,
        subtitles: [
          stream('Movie (2020).spa.srt', { isForced: true }),
          stream('Movie (2020).eng.srt', { languageIso3: 'eng' }),
        ],
      }),
      listSeriesEpisodeSubtitles: jest.fn().mockResolvedValue(
        new Map([
          [
            '1:2',
            {
              itemId: 'e2',
              mediaHostPath: `${hostLib}/Movie (2020).mkv`,
              subtitles: [stream('Movie (2020).spa.srt')],
            },
          ],
          [
            '1:3',
            {
              itemId: 'e3',
              mediaHostPath: `${hostLib}/x.mkv`,
              subtitles: [stream('x.eng.srt', { languageIso3: 'eng' })],
            },
          ],
        ]),
      ),
      modifiedMedia: jest.fn().mockResolvedValue(undefined),
    };
    mediaServer = { createClient: jest.fn().mockResolvedValue(client) };
    queue = { addEmbed: jest.fn().mockResolvedValue(undefined) };
    syncQueue = { addEmbedSync: jest.fn().mockResolvedValue(undefined) };

    libraryProbeQueue = { request: jest.fn().mockResolvedValue(undefined) };
    uploadStaging = { removeEmbed: jest.fn().mockResolvedValue(undefined) };
    settled = new EmbedSettled();
    settledIds = [];
    settled.on((id) => {
      settledIds.push(id);
      return Promise.resolve();
    });

    service = new SubtitleEmbedService(
      prisma as never,
      mediaServer as never,
      mediaRoots,
      queue as never,
      new ActiveEmbedGuard(prisma as never),
      libraryProbeQueue as never,
      new SubtitleEmbedSyncService(
        prisma as never,
        syncQueue as never,
        queue as never,
        uploadStaging as never,
        settled,
      ),
      uploadStaging as never,
      settled,
    );
  });

  describe('listing (REQ-1 REQ-2 NFR-2)', () => {
    it('answers [] and never builds a client for a non-administrator', async () => {
      prisma.user.findUnique.mockResolvedValue({ isAdmin: false });

      await expect(
        service.externalSubtitlesForMovie(1, admin),
      ).resolves.toEqual([]);
      await expect(
        service.externalSubtitlesForMovie(1, {
          type: 'service',
          name: 'worker',
        }),
      ).resolves.toEqual([]);

      expect(mediaServer.createClient).not.toHaveBeenCalled();
      expect(client.listItemSubtitles).not.toHaveBeenCalled();
    });

    it('answers [] instead of throwing when Jellyfin is unreachable', async () => {
      client.listItemSubtitles.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(
        service.externalSubtitlesForMovie(1, admin),
      ).resolves.toEqual([]);
    });

    it('answers [] for a media server that cannot list sidecars (none, Plex)', async () => {
      mediaServer.createClient.mockResolvedValue({ findByTmdbId: jest.fn() });
      await expect(
        service.externalSubtitlesForMovie(1, admin),
      ).resolves.toEqual([]);

      mediaServer.createClient.mockResolvedValue(null);
      await expect(
        service.externalSubtitlesForMovie(1, admin),
      ).resolves.toEqual([]);
    });

    it('answers [] when Jellyfin has no item for the title', async () => {
      client.findByTmdbId.mockResolvedValue(null);

      await expect(
        service.externalSubtitlesForMovie(1, admin),
      ).resolves.toEqual([]);
      expect(client.listItemSubtitles).not.toHaveBeenCalled();
    });

    it('exposes the file name as a base name, never a path, with no stream index', async () => {
      const result = await service.externalSubtitlesForMovie(1, admin);

      expect(result).toEqual([
        {
          fileName: 'Movie (2020).spa.srt',
          languageIso3: 'spa',
          isForced: true,
          title: 'Spanish - SUBRIP - External',
        },
        {
          fileName: 'Movie (2020).eng.srt',
          languageIso3: 'eng',
          isForced: false,
          title: 'Spanish - SUBRIP - External',
        },
      ]);
      expect(JSON.stringify(result)).not.toContain(hostLib);
    });

    it('costs one client call for N episodes of one series, and one admin read', async () => {
      const memo = newRequestMemo();

      const [a, b, c] = await Promise.all([
        service.externalSubtitlesForEpisode(1, admin, memo),
        service.externalSubtitlesForEpisode(2, admin, memo),
        service.externalSubtitlesForEpisode(3, admin, memo),
      ]);

      expect(client.listSeriesEpisodeSubtitles).toHaveBeenCalledTimes(1);
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
      expect(a).toHaveLength(1);
      expect(b).toHaveLength(1);
      expect(c).toHaveLength(1);
    });

    it('answers [] for an episode when the series read fails, and does not retry per episode', async () => {
      client.listSeriesEpisodeSubtitles.mockRejectedValue(new Error('boom'));
      const memo = newRequestMemo();

      await expect(
        service.externalSubtitlesForEpisode(1, admin, memo),
      ).resolves.toEqual([]);
      await expect(
        service.externalSubtitlesForEpisode(2, admin, memo),
      ).resolves.toEqual([]);
      expect(client.listSeriesEpisodeSubtitles).toHaveBeenCalledTimes(1);
    });

    it('reads the latest embed by creation time, newest id breaking a tie', async () => {
      prisma.subtitleEmbed.findFirst.mockResolvedValue({
        id: 9,
        status: 'FAILED',
        errorKey: 'error.subtitleEmbed.remux_failed',
        warningKey: null,
        createdAt: new Date('2026-10-23'),
        finishedAt: new Date('2026-10-23'),
        filePath: mkv,
        tracks: [],
        movieId: 1,
        episodeId: null,
      });

      const embed = await service.latestEmbedForMovie(1);

      expect(prisma.subtitleEmbed.findFirst).toHaveBeenCalledWith({
        where: { movieId: 1 },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      expect(embed).toEqual({
        id: 9,
        status: 'FAILED',
        errorKey: 'error.subtitleEmbed.remux_failed',
        warningKey: null,
        createdAt: new Date('2026-10-23'),
        finishedAt: new Date('2026-10-23'),
      });

      prisma.subtitleEmbed.findFirst.mockResolvedValue(null);
      await expect(service.latestEmbedForEpisode(4)).resolves.toBeNull();
      expect(prisma.subtitleEmbed.findFirst).toHaveBeenLastCalledWith({
        where: { episodeId: 4 },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    });
  });

  describe('embedding refusals, in the plan order (REQ-3 REQ-4 REQ-13 REQ-15 REQ-16)', () => {
    const embed = (subs: SubtitleEmbedInput[] = [input()]) =>
      service.embedMovie(1, subs, 'u1');

    function expectNothingQueued() {
      expect(prisma.subtitleEmbed.create).not.toHaveBeenCalled();
      expect(queue.addEmbed).not.toHaveBeenCalled();
    }

    it('refuses a film or episode the caller cannot see with the existing not-found keys', async () => {
      prisma.movie.findFirst.mockResolvedValue(null);
      expect(await key(embed())).toBe(ERROR_KEYS.MOVIE_NOT_FOUND);

      prisma.episode.findFirst.mockResolvedValue(null);
      expect(await key(service.embedEpisode(1, [input()], 'u1'))).toBe(
        ERROR_KEYS.EPISODE_NOT_FOUND,
      );
      expectNothingQueued();
    });

    it('refuses a media server that cannot list sidecars before any validation', async () => {
      mediaServer.createClient.mockResolvedValue({ findByTmdbId: jest.fn() });
      expect(await key(embed([]))).toBe(
        ERROR_KEYS.SUBTITLE_EMBED_UNSUPPORTED_MEDIA_SERVER,
      );

      mediaServer.createClient.mockResolvedValue(null);
      expect(await key(embed())).toBe(
        ERROR_KEYS.SUBTITLE_EMBED_UNSUPPORTED_MEDIA_SERVER,
      );
      expectNothingQueued();
    });

    it('refuses an empty selection', async () => {
      expect(await key(embed([]))).toBe(
        ERROR_KEYS.SUBTITLE_EMBED_EMPTY_SELECTION,
      );
    });

    it('refuses the same file name twice', async () => {
      expect(await key(embed([input(), input({ languageIso3: 'eng' })]))).toBe(
        ERROR_KEYS.SUBTITLE_EMBED_DUPLICATE_SUBTITLE,
      );
    });

    it('refuses two default tracks', async () => {
      expect(
        await key(
          embed([
            input({ isDefault: true }),
            input({
              fileName: 'Movie (2020).eng.srt',
              languageIso3: 'eng',
              isDefault: true,
            }),
          ]),
        ),
      ).toBe(ERROR_KEYS.SUBTITLE_EMBED_MULTIPLE_DEFAULTS);
    });

    it.each([600_001, -600_001])(
      'refuses an offset of %i',
      async (offsetMs) => {
        expect(await key(embed([input({ offsetMs })]))).toBe(
          ERROR_KEYS.SUBTITLE_EMBED_OFFSET_OUT_OF_RANGE,
        );
      },
    );

    it.each([600_000, -600_000])(
      'accepts the boundary offset %i',
      async (offsetMs) => {
        expect(await key(embed([input({ offsetMs })]))).toBeUndefined();
      },
    );

    it('refuses a language that is not in the Language table', async () => {
      prisma.language.findMany.mockResolvedValue([]);

      let thrown: HttpException | undefined;
      try {
        await embed([input({ languageIso3: 'zzz' })]);
      } catch (error) {
        thrown = error as HttpException;
      }
      expect((thrown!.getResponse() as { i18n: unknown }).i18n).toEqual({
        key: ERROR_KEYS.SUBTITLE_EMBED_UNKNOWN_LANGUAGE,
        params: { language: 'zzz' },
      });
    });

    it.each(['../Movie.srt', 'sub/Movie.srt', 'sub\\Movie.srt', '..'])(
      'treats the file name %p as a stale listing, never as a path',
      async (fileName) => {
        expect(await key(embed([input({ fileName })]))).toBe(
          ERROR_KEYS.SUBTITLE_EMBED_STALE_LISTING,
        );
        expectNothingQueued();
      },
    );

    it('refuses a title holding no file', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        tmdbId: 603,
        filePath: null,
        mediaServerPresentAt: null,
      });
      expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_NO_FILE);
    });

    it('refuses a library file that is not an .mkv', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        tmdbId: 603,
        filePath: join(libDir, 'Movie (2020).mp4'),
        mediaServerPresentAt: null,
      });
      expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_NOT_MKV);
    });

    it('refuses an .mkv outside the library root', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        tmdbId: 603,
        filePath: join(libDir, '..', 'elsewhere', 'Movie.mkv'),
        mediaServerPresentAt: null,
      });
      expect(await key(embed())).toBe(
        ERROR_KEYS.SUBTITLE_EMBED_OUTSIDE_LIBRARY,
      );
    });

    it('refuses an .mkv that is gone from disk as no_file', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        tmdbId: 603,
        filePath: join(libDir, 'Gone.mkv'),
        mediaServerPresentAt: null,
      });
      expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_NO_FILE);
    });

    describe('a title held only through the media server (REQ-13)', () => {
      beforeEach(() => {
        prisma.movie.findFirst.mockResolvedValue({
          tmdbId: 603,
          filePath: null,
          mediaServerPresentAt: new Date(),
        });
      });

      it("uses Jellyfin's path translated host to container", async () => {
        await embed();

        expect(prisma.subtitleEmbed.create).toHaveBeenCalledWith({
          data: containing({ movieId: 1, filePath: mkv }),
        });
      });

      it('refuses a Jellyfin path outside the library mount as outside_library', async () => {
        client.listItemSubtitles.mockResolvedValue({
          itemId: 'jf-1',
          mediaHostPath: '/other/mount/Movie (2020).mkv',
          subtitles: [stream('Movie (2020).spa.srt')],
        });
        expect(await key(embed())).toBe(
          ERROR_KEYS.SUBTITLE_EMBED_OUTSIDE_LIBRARY,
        );
      });

      it('refuses with no_file when Jellyfin has no item', async () => {
        client.findByTmdbId.mockResolvedValue(null);
        expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_NO_FILE);
      });
    });

    describe('busy (REQ-16)', () => {
      it('refuses while a source of the target is downloading, before reading Jellyfin', async () => {
        prisma.mediaSource.count.mockResolvedValue(1);

        expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_BUSY);

        expect(prisma.mediaSource.count).toHaveBeenCalledWith({
          where: {
            movieId: 1,
            retiredAt: null,
            status: { notIn: ['ERROR', 'SCANNED'] },
          },
        });
        expect(client.listItemSubtitles).not.toHaveBeenCalled();
        expectNothingQueued();
      });

      it('refuses while a job of the target is STOPPED, which still counts as in flight', async () => {
        prisma.processJob.count.mockResolvedValue(1);

        expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_BUSY);

        const where = firstArg<{
          where: { movieId: number; status: { in: string[] } };
        }>(prisma.processJob.count).where;
        expect(where.movieId).toBe(1);
        expect(where.status.in).toEqual(
          expect.arrayContaining(['WAITING', 'QUEUED', 'ENCODING', 'STOPPED']),
        );
        expectNothingQueued();
      });

      it('refuses an episode whose season has a pack in flight and the episode has aired', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([
          { status: 'DOWNLOADING' },
        ]);

        expect(await key(service.embedEpisode(1, [input()], 'u1'))).toBe(
          ERROR_KEYS.SUBTITLE_EMBED_BUSY,
        );
        expect(prisma.mediaSource.findMany).toHaveBeenCalledWith({
          where: { seasonId: 9 },
          select: { status: true },
        });
        expectNothingQueued();
      });

      it('does not treat a scanned season pack as in flight', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([{ status: 'SCANNED' }]);

        expect(
          await key(service.embedEpisode(1, [input()], 'u1')),
        ).toBeUndefined();
      });

      it('refuses while another embed of the target is queued or running', async () => {
        prisma.subtitleEmbed.count.mockResolvedValue(1);

        expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_BUSY);
        expect(prisma.subtitleEmbed.count).toHaveBeenCalledWith({
          where: {
            status: { in: ['SYNCING', 'QUEUED', 'RUNNING'] },
            movieId: 1,
          },
        });
        expectNothingQueued();
      });

      it('refuses the second of two concurrent embeds that both passed the early check', async () => {
        prisma.subtitleEmbed.count
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(1);

        expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_BUSY);

        expect(prisma.subtitleEmbed.create).not.toHaveBeenCalled();
        expect(queue.addEmbed).not.toHaveBeenCalled();
      });

      // Spec 113, T002
      it('counts a SYNCING row as active inside the creating transaction and stores the requested initial status', async () => {
        const guarded = service as unknown as {
          createGuarded: (
            column: { movieId: number },
            filePath: string,
            tracks: unknown[],
            status?: string,
          ) => Promise<unknown>;
        };
        const createGuarded = (
          ...args: Parameters<typeof guarded.createGuarded>
        ) => guarded.createGuarded(...args);
        prisma.subtitleEmbed.count.mockResolvedValue(0);
        prisma.subtitleEmbed.create.mockResolvedValue({ id: 9 });

        await createGuarded({ movieId: 1 }, '/x.mkv', [], 'SYNCING');

        expect(prisma.subtitleEmbed.count).toHaveBeenCalledWith({
          where: {
            movieId: 1,
            status: { in: ['SYNCING', 'QUEUED', 'RUNNING'] },
          },
        });
        expect(prisma.subtitleEmbed.create).toHaveBeenCalledWith({
          data: containing({ status: 'SYNCING' }),
        });

        prisma.subtitleEmbed.count.mockResolvedValue(1);
        await expect(
          createGuarded({ movieId: 1 }, '/x.mkv', [], 'SYNCING'),
        ).rejects.toBeDefined();
      });

      it('maps a lost serializable transaction (P2034) to busy', async () => {
        prisma.$transaction.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('conflict', {
            code: 'P2034',
            clientVersion: 'test',
          }),
        );

        expect(await key(embed())).toBe(ERROR_KEYS.SUBTITLE_EMBED_BUSY);
        expect(queue.addEmbed).not.toHaveBeenCalled();
      });
    });

    describe('the Jellyfin re-read (REQ-15)', () => {
      it('maps an unreachable Jellyfin to media_server_unavailable', async () => {
        client.listItemSubtitles.mockRejectedValue(new Error('ECONNREFUSED'));

        expect(await key(embed())).toBe(
          ERROR_KEYS.SUBTITLE_EMBED_MEDIA_SERVER_UNAVAILABLE,
        );
        expectNothingQueued();
      });

      it('refuses a file name Jellyfin no longer lists', async () => {
        client.listItemSubtitles.mockResolvedValue({
          itemId: 'jf-1',
          mediaHostPath: `${hostLib}/Movie (2020).mkv`,
          subtitles: [stream('Movie (2020).eng.srt')],
        });

        expect(await key(embed())).toBe(
          ERROR_KEYS.SUBTITLE_EMBED_STALE_LISTING,
        );
        expectNothingQueued();
      });

      it('refuses a file name Jellyfin lists but that is gone from disk', async () => {
        client.listItemSubtitles.mockResolvedValue({
          itemId: 'jf-1',
          mediaHostPath: `${hostLib}/Movie (2020).mkv`,
          subtitles: [stream('Vanished.spa.srt')],
        });

        expect(
          await key(embed([input({ fileName: 'Vanished.spa.srt' })])),
        ).toBe(ERROR_KEYS.SUBTITLE_EMBED_STALE_LISTING);
        expectNothingQueued();
      });
    });
  });

  describe('a valid embed (REQ-5 REQ-14)', () => {
    it('stores the base language row title, never a regional variant, and enqueues once', async () => {
      const result = await service.embedMovie(
        1,
        [
          input({ offsetMs: 1200, isDefault: true }),
          input({ fileName: 'Movie (2020).eng.srt', languageIso3: 'eng' }),
        ],
        'u1',
      );

      const { data } = firstArg<{
        data: { filePath: string; movieId: number; tracks: unknown };
      }>(prisma.subtitleEmbed.create);
      expect(data.filePath).toBe(mkv);
      expect(data.movieId).toBe(1);
      expect(data.tracks).toEqual([
        {
          fileName: 'Movie (2020).spa.srt',
          languageIso3: 'spa',
          trackTitle: 'Español',
          isDefault: true,
          isForced: true,
          offsetMs: 1200,
          provenance: 'user',
          provider: 'user',
        },
        {
          fileName: 'Movie (2020).eng.srt',
          languageIso3: 'eng',
          trackTitle: 'English',
          isDefault: false,
          isForced: false,
          offsetMs: 0,
          provenance: 'user',
          provider: 'user',
        },
      ]);
      expect(queue.addEmbed).toHaveBeenCalledWith({ subtitleEmbedId: 5 });
      expect(result).toMatchObject({ id: 5, status: 'QUEUED' });
      expect(result).not.toHaveProperty('filePath');
    });

    it('falls back to the bare ISO code when only a variant row carries the language', async () => {
      prisma.language.findMany.mockResolvedValue([
        { tag: 'es-419', iso2: 'es', iso3: 'spa', trackTitle: 'Latino' },
      ]);

      await service.embedMovie(1, [input()], 'u1');

      expect(
        firstArg<{ data: { tracks: { trackTitle: string }[] } }>(
          prisma.subtitleEmbed.create,
        ).data.tracks[0].trackTitle,
      ).toBe('spa');
    });

    it('embeds an episode against its own row', async () => {
      await service.embedEpisode(1, [input()], 'u1');

      expect(prisma.subtitleEmbed.create).toHaveBeenCalledWith({
        data: containing({ episodeId: 1, filePath: mkv }),
      });
      expect(client.listSeriesEpisodeSubtitles).toHaveBeenCalledTimes(1);
    });

    it('removes the row when the enqueue fails, so the title is not busy forever', async () => {
      queue.addEmbed.mockRejectedValue(new Error('redis down'));

      await expect(service.embedMovie(1, [input()], 'u1')).rejects.toThrow(
        'redis down',
      );

      expect(prisma.subtitleEmbed.delete).toHaveBeenCalledWith({
        where: { id: 5 },
      });
    });
  });

  // Spec 113, REQ-2 REQ-3: an automatic embed that was queued for the remux
  // before its offsets were measured would burn in offset 0 with no error
  // anywhere.
  describe('an automatic embed (Spec 113, REQ-2 REQ-3)', () => {
    const auto = (over: Partial<SubtitleEmbedInput> = {}) =>
      input({ autoOffset: true, ...over });

    it('creates the row SYNCING, enqueues one measurement per automatic track and never the remux', async () => {
      const result = await service.embedMovie(
        1,
        [
          auto(),
          auto({ fileName: 'Movie (2020).eng.srt', languageIso3: 'eng' }),
        ],
        'u1',
      );

      const { data } = firstArg<{
        data: {
          status: string;
          tracks: { autoOffset?: boolean; offsetMs: number }[];
        };
      }>(prisma.subtitleEmbed.create);
      expect(data.status).toBe('SYNCING');
      expect(data.tracks.map((t) => t.autoOffset)).toEqual([true, true]);
      expect(syncQueue.addEmbedSync).toHaveBeenCalledTimes(2);
      expect(syncQueue.addEmbedSync).toHaveBeenCalledWith(
        { subtitleEmbedId: 5, fileName: 'Movie (2020).spa.srt' },
        0,
      );
      expect(queue.addEmbed).not.toHaveBeenCalled();
      expect(result).toMatchObject({ id: 5, status: 'SYNCING' });
    });

    it('does not range-check the offset of an automatic track, but still does for a manual one', async () => {
      await expect(
        service.embedMovie(1, [auto({ offsetMs: 999999 })], 'u1'),
      ).resolves.toMatchObject({ status: 'SYNCING' });

      expect(
        await key(service.embedMovie(1, [input({ offsetMs: 999999 })], 'u1')),
      ).toBe(ERROR_KEYS.SUBTITLE_EMBED_OFFSET_OUT_OF_RANGE);
    });

    it('measures only the automatic tracks of a mixed embed and keeps the typed offset of the manual one', async () => {
      await service.embedMovie(
        1,
        [
          auto(),
          input({
            fileName: 'Movie (2020).eng.srt',
            languageIso3: 'eng',
            offsetMs: 1500,
          }),
        ],
        'u1',
      );

      const { data } = firstArg<{
        data: { tracks: { offsetMs: number }[] };
      }>(prisma.subtitleEmbed.create);
      expect(data.tracks.map((t) => t.offsetMs)).toEqual([0, 1500]);
      expect(syncQueue.addEmbedSync).toHaveBeenCalledTimes(1);
    });

    it('creates a manual-only embed QUEUED and queues the remux', async () => {
      const result = await service.embedMovie(1, [input()], 'u1');

      expect(result.status).toBe('QUEUED');
      expect(syncQueue.addEmbedSync).not.toHaveBeenCalled();
      expect(queue.addEmbed).toHaveBeenCalledTimes(1);
    });

    it('removes the row when a measurement cannot be enqueued', async () => {
      syncQueue.addEmbedSync.mockRejectedValue(new Error('redis down'));

      await expect(service.embedMovie(1, [auto()], 'u1')).rejects.toThrow(
        'redis down',
      );

      expect(prisma.subtitleEmbed.delete).toHaveBeenCalledWith({
        where: { id: 5 },
      });
    });
  });

  describe('worker reports (REQ-11 REQ-12)', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      id: 5,
      status: 'RUNNING',
      filePath: mkv,
      tracks: [],
      ...over,
    });

    it('started is true only when the row moved out of QUEUED', async () => {
      expect(await service.started(5)).toBe(true);
      expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledWith({
        where: { id: 5, status: 'QUEUED' },
        data: { status: 'RUNNING' },
      });

      prisma.subtitleEmbed.updateMany.mockResolvedValue({ count: 0 });
      expect(await service.started(5)).toBe(false);
    });

    describe('completed', () => {
      it('moves RUNNING to COMPLETED and notifies Jellyfin once with the host path', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(row());

        expect(await service.completed(5, null)).toBe(true);

        expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledWith({
          where: { id: 5, status: 'RUNNING' },
          data: {
            status: 'COMPLETED',
            warningKey: null,
            finishedAt: anyDate(),
          },
        });
        expect(client.modifiedMedia).toHaveBeenCalledTimes(1);
        expect(client.modifiedMedia).toHaveBeenCalledWith(
          `${hostLib}/Movie (2020).mkv`,
        );
        expect(prisma.subtitleEmbed.update).not.toHaveBeenCalled();
      });

      it('writes and notifies nothing on a repeat, and when it lost the claim', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({ status: 'COMPLETED' }),
        );
        expect(await service.completed(5, null)).toBe(true);

        prisma.subtitleEmbed.findUnique.mockResolvedValue(row());
        prisma.subtitleEmbed.updateMany.mockResolvedValue({ count: 0 });
        expect(await service.completed(5, null)).toBe(true);

        expect(client.modifiedMedia).not.toHaveBeenCalled();
        expect(prisma.subtitleEmbed.update).not.toHaveBeenCalled();
        expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledTimes(1);
      });

      // Spec 108, REQ-3
      it('requests a library track read for the embed title only when it won the claim', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({ movieId: 42, episodeId: null }),
        );
        await service.completed(5, null);
        expect(libraryProbeQueue.request).toHaveBeenCalledWith({ movieId: 42 });

        libraryProbeQueue.request.mockClear();
        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({ movieId: null, episodeId: 9 }),
        );
        await service.completed(5, null);
        expect(libraryProbeQueue.request).toHaveBeenCalledWith({
          episodeId: 9,
        });

        libraryProbeQueue.request.mockClear();
        prisma.subtitleEmbed.updateMany.mockResolvedValue({ count: 0 });
        await service.completed(5, null);
        expect(libraryProbeQueue.request).not.toHaveBeenCalled();
      });

      it('answers false for an embed that does not exist', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(null);
        expect(await service.completed(5, null)).toBe(false);
      });

      it('records jellyfin_refresh_failed when the notification throws, and still answers true', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(row());
        client.modifiedMedia.mockRejectedValue(new Error('503'));

        expect(await service.completed(5, null)).toBe(true);

        expect(prisma.subtitleEmbed.update).toHaveBeenCalledWith({
          where: { id: 5 },
          data: {
            warningKey: ERROR_KEYS.SUBTITLE_EMBED_JELLYFIN_REFRESH_FAILED,
          },
        });
      });

      it.each([
        [
          'no client at all',
          () => mediaServer.createClient.mockResolvedValue(null),
        ],
        [
          'a client that cannot be notified',
          () => mediaServer.createClient.mockResolvedValue({}),
        ],
      ])(
        'no client -> completed stores no warning (%s)',
        async (_name, arrange) => {
          prisma.subtitleEmbed.findUnique.mockResolvedValue(row());
          arrange();

          expect(await service.completed(5, null)).toBe(true);
          expect(prisma.subtitleEmbed.update).not.toHaveBeenCalled();
        },
      );

      it('records jellyfin_refresh_failed when the path has no host translation', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({ filePath: '/not/in/the/library.mkv' }),
        );

        await service.completed(5, null);

        expect(client.modifiedMedia).not.toHaveBeenCalled();
        expect(prisma.subtitleEmbed.update).toHaveBeenCalledWith({
          where: { id: 5 },
          data: {
            warningKey: ERROR_KEYS.SUBTITLE_EMBED_JELLYFIN_REFRESH_FAILED,
          },
        });
      });

      it("keeps the worker's sidecar_delete_failed over a refresh failure", async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(row());
        client.modifiedMedia.mockRejectedValue(new Error('503'));

        await service.completed(
          5,
          ERROR_KEYS.SUBTITLE_EMBED_SIDECAR_DELETE_FAILED,
        );

        expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledWith({
          where: { id: 5, status: 'RUNNING' },
          data: containing({
            warningKey: ERROR_KEYS.SUBTITLE_EMBED_SIDECAR_DELETE_FAILED,
          }),
        });
        expect(prisma.subtitleEmbed.update).not.toHaveBeenCalled();
      });

      it('stores an unexpected worker warning as sidecar_delete_failed', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(row());

        await service.completed(5, 'error.something.else');

        expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledWith({
          where: { id: 5, status: 'RUNNING' },
          data: containing({
            warningKey: ERROR_KEYS.SUBTITLE_EMBED_SIDECAR_DELETE_FAILED,
          }),
        });
      });
    });

    describe('failed', () => {
      it('stores a known key with a finishedAt', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(row());

        expect(
          await service.failed(5, ERROR_KEYS.SUBTITLE_EMBED_CHARSET_UNDETECTED),
        ).toBe(true);

        expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledWith({
          where: { id: 5, status: { in: ['SYNCING', 'QUEUED', 'RUNNING'] } },
          data: {
            status: 'FAILED',
            errorKey: ERROR_KEYS.SUBTITLE_EMBED_CHARSET_UNDETECTED,
            finishedAt: anyDate(),
          },
        });
      });

      it('stores an unknown key as remux_failed', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(row());

        await service.failed(5, 'error.nonsense');

        expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledWith({
          where: { id: 5, status: { in: ['SYNCING', 'QUEUED', 'RUNNING'] } },
          data: containing({
            errorKey: ERROR_KEYS.SUBTITLE_EMBED_REMUX_FAILED,
          }),
        });
      });

      it.each(['FAILED', 'COMPLETED'])(
        'writes nothing for a repeat on a %s row and answers true',
        async (status) => {
          prisma.subtitleEmbed.findUnique.mockResolvedValue(row({ status }));

          expect(
            await service.failed(5, ERROR_KEYS.SUBTITLE_EMBED_REMUX_FAILED),
          ).toBe(true);
          expect(prisma.subtitleEmbed.updateMany).not.toHaveBeenCalled();
        },
      );
    });

    describe('details', () => {
      it('answers for a FAILED row, with every sourcePath in the directory of filePath', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({
            status: 'FAILED',
            tracks: [
              {
                fileName: 'Movie (2020).spa.srt',
                languageIso3: 'spa',
                trackTitle: 'Español',
                isDefault: true,
                isForced: false,
                offsetMs: 1200,
              },
            ],
          }),
        );

        const details = await service.details(5);

        expect(details).toEqual({
          id: 5,
          filePath: mkv,
          replaceLanguagesIso3: [],
          tracks: [
            {
              sourcePath: join(libDir, 'Movie (2020).spa.srt'),
              languageIso3: 'spa',
              trackTitle: 'Español',
              isDefault: true,
              isForced: false,
              offsetMs: 1200,
              isSidecar: true,
              provenance: 'user',
              provider: 'user',
              syncScore: null,
              framerateRatio: null,
            },
          ],
        });
      });

      // This test exists because otherwise a replace request reaches the worker as append-only and
      // the old track survives beside the new one with no error anywhere.
      it('serves the stored replace languages, and [] for a row that has none', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({ replaceLanguages: ['spa', 'eng'] }),
        );
        expect((await service.details(5)).replaceLanguagesIso3).toEqual([
          'spa',
          'eng',
        ]);

        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({ replaceLanguages: null }),
        );
        expect((await service.details(5)).replaceLanguagesIso3).toEqual([]);
      });

      // Spec 103, REQ-11
      it('marks a staged track as not a sidecar and reads it from its staged path', async () => {
        const staged = join(baseDir, 'downloads', '.perceptor', '7', '1.srt');
        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({
            tracks: [
              {
                fileName: '1.srt',
                stagedPath: staged,
                languageIso3: 'spa',
                trackTitle: 'Español',
                isDefault: false,
                isForced: false,
                offsetMs: -2000,
              },
            ],
          }),
        );

        const details = await service.details(5);

        expect(details.tracks[0]).toMatchObject({
          sourcePath: staged,
          isSidecar: false,
          provenance: 'opensubtitles',
        });
      });

      // Spec 107, AC-18
      it('serves a stored provenance verbatim', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(
          row({
            tracks: [
              {
                fileName: '1.srt',
                stagedPath: '/x/1.srt',
                languageIso3: 'spa',
                trackTitle: 'Español',
                isDefault: false,
                isForced: false,
                offsetMs: 0,
                provenance: 'Film.es.srt',
              },
            ],
          }),
        );

        expect((await service.details(5)).tracks[0].provenance).toBe(
          'Film.es.srt',
        );
      });

      // This test exists because otherwise a track's provider and sync metrics never reach the worker,
      // and the PERCEPTOR tag group is written without them with no error anywhere (Spec 123, REQ-9 REQ-10).
      describe('track facts (Spec 123)', () => {
        const base = {
          languageIso3: 'spa',
          trackTitle: 'Español',
          isDefault: false,
          isForced: false,
          offsetMs: 0,
        };
        const facts = async (track: Record<string, unknown>) => {
          prisma.subtitleEmbed.findUnique.mockResolvedValue(
            row({ tracks: [{ ...base, ...track }] }),
          );
          const { provider, syncScore, framerateRatio } = (
            await service.details(5)
          ).tracks[0];
          return { provider, syncScore, framerateRatio };
        };

        it('serves the stored provider and sync metrics of a staged track verbatim', async () => {
          expect(
            await facts({
              fileName: '1.srt',
              stagedPath: '/x/1.srt',
              provenance: 'Film.es.srt',
              provider: 'subdivx',
              syncScore: 87.5,
              framerateRatio: 1.0004,
            }),
          ).toEqual({
            provider: 'subdivx',
            syncScore: 87.5,
            framerateRatio: 1.0004,
          });
        });

        it('serves a manually embedded sidecar as `user` with no sync metrics', async () => {
          expect(
            await facts({
              fileName: 'Movie (2020).spa.srt',
              provenance: 'user',
              provider: 'user',
              offsetMs: 1200,
            }),
          ).toEqual({
            provider: 'user',
            syncScore: null,
            framerateRatio: null,
          });
        });

        it('reads the sync metrics of an auto-offset sidecar from its measurement', async () => {
          expect(
            await facts({
              fileName: 'Movie (2020).spa.srt',
              provenance: 'user',
              provider: 'user',
              autoOffset: true,
              measurement: {
                offsetMs: -900,
                framerateRatio: 0.9996,
                reference: 'AUDIO',
                score: 42,
              },
            }),
          ).toEqual({
            provider: 'user',
            syncScore: 42,
            framerateRatio: 0.9996,
          });
        });

        it('falls back for a row written before the feature', async () => {
          expect(
            await facts({ fileName: '1.srt', stagedPath: '/x/1.srt' }),
          ).toEqual({
            provider: 'opensubtitles',
            syncScore: null,
            framerateRatio: null,
          });
          expect(await facts({ fileName: 'a.srt' })).toEqual({
            provider: 'user',
            syncScore: null,
            framerateRatio: null,
          });
        });
      });

      it('refuses an unknown id', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue(null);
        await expect(service.details(404)).rejects.toThrow('404');
      });
    });
  });

  // Spec 103, REQ-9 REQ-11 REQ-12: a staged path outside the downloads root
  // would make the worker read (and api later delete) an arbitrary file, and a
  // staged embed that skips the busy guard races a replacement for the same
  // library file; neither raises an error anywhere.
  describe('embedStaged (Spec 103)', () => {
    let staged: string;

    beforeAll(async () => {
      const dir = join(
        baseDir,
        'downloads',
        '.perceptor',
        'subtitle-search',
        '7',
      );
      await mkdir(dir, { recursive: true });
      staged = join(dir, '1.srt');
      await writeFile(staged, '1');
    });

    const track = (over: Record<string, unknown> = {}) => ({
      languageIso3: 'spa',
      stagedPath: staged,
      offsetMs: -2000,
      provenance: 'Film.2020.es.srt',
      ...over,
    });

    it('stores a staged track with its path, default off and forced off, and enqueues once', async () => {
      await service.embedStaged({ kind: 'movie', id: 1 }, [track()], mkv);

      const { data } = firstArg<{
        data: { filePath: string; tracks: unknown };
      }>(prisma.subtitleEmbed.create);
      expect(data.filePath).toBe(mkv);
      expect(data.tracks).toEqual([
        {
          fileName: '1.srt',
          stagedPath: staged,
          languageIso3: 'spa',
          trackTitle: 'Español',
          isDefault: false,
          isForced: false,
          offsetMs: -2000,
          provenance: 'Film.2020.es.srt',
          provider: 'opensubtitles',
          syncScore: null,
          framerateRatio: null,
        },
      ]);
      expect(queue.addEmbed).toHaveBeenCalledWith({ subtitleEmbedId: 5 });
      expect(prisma.movie.findFirst).toHaveBeenCalledWith(
        containing({ where: { id: 1 } }),
      );
    });

    // This test exists because otherwise a decided variant track is embedded under the plain base title with no error anywhere.
    it.each([
      ['es-419', 'Latino'],
      ['es-ES', 'Español (España)'],
      [null, 'Español'],
    ])(
      'titles a staged track with variantTag %s as %s',
      async (variantTag, title) => {
        await service.embedStaged(
          { kind: 'movie', id: 1 },
          [track({ variantTag })],
          mkv,
        );

        const { data } = firstArg<{
          data: { tracks: Array<{ trackTitle: string; languageIso3: string }> };
        }>(prisma.subtitleEmbed.create);
        expect(data.tracks[0]).toMatchObject({
          trackTitle: title,
          languageIso3: 'spa',
        });
      },
    );

    it('stores the replace languages on the row, and NULL when there are none', async () => {
      await service.embedStaged({ kind: 'movie', id: 1 }, [track()], mkv, [
        'spa',
      ]);
      expect(
        firstArg<{ data: { replaceLanguages: unknown } }>(
          prisma.subtitleEmbed.create,
        ).data.replaceLanguages,
      ).toEqual(['spa']);

      prisma.subtitleEmbed.create.mockClear();
      await service.embedStaged({ kind: 'movie', id: 1 }, [track()], mkv);
      expect(
        firstArg<{ data: { replaceLanguages: unknown } }>(
          prisma.subtitleEmbed.create,
        ).data.replaceLanguages,
      ).toBe(Prisma.DbNull);
    });

    it('embeds into the given path and never consults a media server', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        tmdbId: 603,
        filePath: null,
        mediaServerPresentAt: new Date(),
      });

      await service.embedStaged({ kind: 'movie', id: 1 }, [track()], mkv);

      expect(
        firstArg<{ data: { filePath: string } }>(prisma.subtitleEmbed.create)
          .data.filePath,
      ).toBe(mkv);
      expect(mediaServer.createClient).not.toHaveBeenCalled();
    });

    it('refuses a given path that is not a usable mkv', async () => {
      expect(
        await key(
          service.embedStaged(
            { kind: 'movie', id: 1 },
            [track()],
            join(libDir, 'Movie (2020).mp4'),
          ),
        ),
      ).toBe(ERROR_KEYS.SUBTITLE_EMBED_NOT_MKV);
      expect(queue.addEmbed).not.toHaveBeenCalled();
    });

    it('refuses a staged path outside the downloads root', async () => {
      const outside = join(libDir, 'Movie (2020).spa.srt');

      expect(
        await key(
          service.embedStaged(
            { kind: 'movie', id: 1 },
            [track({ stagedPath: outside })],
            mkv,
          ),
        ),
      ).toBe(ERROR_KEYS.SUBTITLE_EMBED_SUBTITLE_UNREADABLE);

      expect(prisma.subtitleEmbed.create).not.toHaveBeenCalled();
      expect(queue.addEmbed).not.toHaveBeenCalled();
    });

    it('is refused busy like an administrator embed when the title has work in flight', async () => {
      prisma.mediaSource.count.mockResolvedValue(1);

      expect(
        await key(
          service.embedStaged({ kind: 'movie', id: 1 }, [track()], mkv),
        ),
      ).toBe(ERROR_KEYS.SUBTITLE_EMBED_BUSY);

      expect(prisma.subtitleEmbed.create).not.toHaveBeenCalled();
      expect(queue.addEmbed).not.toHaveBeenCalled();
    });

    it('is refused busy while another embed of the title is running', async () => {
      prisma.subtitleEmbed.count.mockResolvedValue(1);

      expect(
        await key(
          service.embedStaged({ kind: 'movie', id: 1 }, [track()], mkv),
        ),
      ).toBe(ERROR_KEYS.SUBTITLE_EMBED_BUSY);
      expect(queue.addEmbed).not.toHaveBeenCalled();
    });

    describe('an upload (Spec 124, REQ-12 REQ-13)', () => {
      const upload = (over: Record<string, unknown> = {}) => ({
        languageIso3: 'spa',
        variantTag: 'es-419',
        offsetMs: 0,
        autoOffset: true,
        fileName: 'Green Book (2018).es-419.srt',
        isDefault: true,
        isForced: false,
        provenance: 'Green Book (2018).es-419.srt',
        provider: 'user',
        ...over,
      });

      // This test exists because otherwise a stage that runs before the row exists writes files under an id that a busy refusal never creates, and nothing ever removes them.
      it('runs stage after the row exists and before the enqueue, and stores its paths', async () => {
        const order: string[] = [];
        prisma.subtitleEmbed.create.mockImplementationOnce(
          ({ data }: { data: object }) => {
            order.push('create');
            return Promise.resolve({ id: 5, status: 'SYNCING', ...data });
          },
        );
        const stage = jest.fn().mockImplementation((id: number) => {
          order.push(`stage:${id}`);
          return Promise.resolve([staged]);
        });
        const enqueue = jest
          .spyOn(SubtitleEmbedSyncService.prototype, 'enqueue')
          .mockImplementation(() => {
            order.push('enqueue');
            return Promise.resolve();
          });

        await service.embedStaged(
          { kind: 'movie', id: 1 },
          [upload()],
          mkv,
          [],
          stage,
        );
        enqueue.mockRestore();

        expect(order).toEqual(['create', 'stage:5', 'enqueue']);
        expect(prisma.subtitleEmbed.update).toHaveBeenCalledWith({
          where: { id: 5 },
          data: {
            tracks: [
              containing({ stagedPath: staged, autoOffset: true, offsetMs: 0 }),
            ],
          },
        });
      });

      // This test exists because otherwise a staging failure leaves a SYNCING row that keeps the title busy forever, plus orphaned files, with no error anywhere.
      it('deletes the row and removes the staging directory when stage throws', async () => {
        const stage = jest.fn().mockRejectedValue(new Error('disk full'));

        await expect(
          service.embedStaged(
            { kind: 'movie', id: 1 },
            [upload()],
            mkv,
            [],
            stage,
          ),
        ).rejects.toThrow('disk full');

        expect(prisma.subtitleEmbed.delete).toHaveBeenCalledWith({
          where: { id: 5 },
        });
        expect(uploadStaging.removeEmbed).toHaveBeenCalledWith(5);
        expect(queue.addEmbed).not.toHaveBeenCalled();
        expect(syncQueue.addEmbedSync).not.toHaveBeenCalled();
      });

      it('refuses a path returned by stage outside the downloads root', async () => {
        const stage = jest
          .fn()
          .mockResolvedValue([join(libDir, 'Movie (2020).spa.srt')]);

        expect(
          await key(
            service.embedStaged(
              { kind: 'movie', id: 1 },
              [upload({ autoOffset: false })],
              mkv,
              [],
              stage,
            ),
          ),
        ).toBe(ERROR_KEYS.SUBTITLE_EMBED_SUBTITLE_UNREADABLE);
        expect(prisma.subtitleEmbed.delete).toHaveBeenCalled();
        expect(queue.addEmbed).not.toHaveBeenCalled();
      });

      // This test exists because otherwise an upload's default and forced choices are silently dropped to false, and its file name is replaced by the staged name.
      it('keeps the row fileName, the default and forced flags and skips the offset range check for an automatic track', async () => {
        await service.embedStaged(
          { kind: 'movie', id: 1 },
          [upload({ isForced: true, offsetMs: 9_999_999 })],
          mkv,
          [],
          () => Promise.resolve([staged]),
        );

        const { data } = firstArg<{
          data: { tracks: unknown; status: string };
        }>(prisma.subtitleEmbed.create);
        expect(data.status).toBe('SYNCING');
        expect(data.tracks).toEqual([
          containing({
            fileName: 'Green Book (2018).es-419.srt',
            trackTitle: 'Latino',
            isDefault: true,
            isForced: true,
            offsetMs: 0,
            autoOffset: true,
            provider: 'user',
          }),
        ]);
      });

      it('serves an upload track to the worker as a non-sidecar at its staged path', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue({
          id: 5,
          status: 'QUEUED',
          filePath: mkv,
          replaceLanguages: ['spa'],
          tracks: [
            {
              fileName: 'Green Book (2018).es-419.srt',
              stagedPath: staged,
              languageIso3: 'spa',
              trackTitle: 'Latino',
              isDefault: true,
              isForced: true,
              offsetMs: 1500,
              provenance: 'Green Book (2018).es-419.srt',
              provider: 'user',
            },
          ],
        });

        const details = await service.details(5);

        expect(details.replaceLanguagesIso3).toEqual(['spa']);
        expect(details.tracks[0]).toMatchObject({
          isSidecar: false,
          sourcePath: staged,
          trackTitle: 'Latino',
          isDefault: true,
          isForced: true,
          provenance: 'Green Book (2018).es-419.srt',
          provider: 'user',
        });
      });

      // This test exists because otherwise a finished or failed upload leaves its subtitle copies under the downloads root forever.
      it('removes the upload staging when the embed completes and when it fails', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue({
          id: 5,
          status: 'RUNNING',
          filePath: mkv,
          tracks: [],
        });
        await service.completed(5, null);
        expect(uploadStaging.removeEmbed).toHaveBeenCalledTimes(1);
        expect(uploadStaging.removeEmbed).toHaveBeenCalledWith(5);

        uploadStaging.removeEmbed.mockClear();
        await service.failed(5, ERROR_KEYS.SUBTITLE_EMBED_REMUX_FAILED);
        expect(uploadStaging.removeEmbed).toHaveBeenCalledWith(5);
      });

      // Spec 105, REQ-13 REQ-19
      it('emits each terminal write once, and a throwing listener changes nothing', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue({
          id: 5,
          status: 'RUNNING',
          filePath: mkv,
          tracks: [],
        });
        settled.on(() => Promise.reject(new Error('listener')));

        await expect(service.completed(5, null)).resolves.toBe(true);
        expect(settledIds).toEqual([5]);

        settledIds.length = 0;
        await expect(
          service.failed(5, ERROR_KEYS.SUBTITLE_EMBED_REMUX_FAILED),
        ).resolves.toBe(true);
        expect(settledIds).toEqual([5]);

        settledIds.length = 0;
        prisma.subtitleEmbed.updateMany.mockResolvedValue({ count: 0 });
        await service.completed(5, null);
        expect(settledIds).toEqual([]);
      });

      it('removes nothing when completed loses the claim', async () => {
        prisma.subtitleEmbed.findUnique.mockResolvedValue({
          id: 5,
          status: 'RUNNING',
          filePath: mkv,
          tracks: [],
        });
        prisma.subtitleEmbed.updateMany.mockResolvedValue({ count: 0 });

        await service.completed(5, null);

        expect(uploadStaging.removeEmbed).not.toHaveBeenCalled();
      });
    });
  });
});
