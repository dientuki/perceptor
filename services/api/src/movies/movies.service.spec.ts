import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AutoAcquireQueueService } from '@/auto-acquire/auto-acquire-queue.service';
import { MoviesService } from './movies.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { ImdbIdsService } from '@/imdb-ids/imdb-ids.service';
import { TmdbClient, posterUrl } from '@/clients/tmdb/client';
import {
  QbittorrentClient,
  TorrentClientError,
} from '@/clients/torrent/client';
import { DownloadsService } from '@/downloads/downloads.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { ActiveEmbedGuard } from '@/subtitle-embed/active-embed.guard';
import { AttachSourceService } from '@/acquisition/attach-source.service';
import { CatalogSearchService } from '@/media/catalog-search.service';
import { MediaServerReconcileService } from '@/media-server/media-server-reconcile.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MEDIA_TYPE } from '@/types/media';
import { ERROR_KEYS } from '@/i18n/error-keys';

// A magnet with a valid infoHash, reused across the attachTorrentSource
// cases below — parseMagnet() is the real implementation, not mocked.
const MAGNET =
  'magnet:?xt=urn:btih:5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c&dn=Test';

// This suite exists because Spec 005's four riskiest paths all fail
// with a perfectly successful response and nothing to notice:
//
//  - a reordering that enriches search results with this caller's ownership
//    before writing them to Redis leaks one user's `inLibrary`/`movieId`
//    into a cache key shared by every user who searches the same film for
//    the next 24 hours — the return value of searchMovies() looks identical
//    either way, so only asserting on what is actually handed to the Redis
//    pipeline can catch it;
//  - a `movies` query that drops (or never had) its `user_movies` filter
//    returns every user's films instead of the caller's — Spec 005, REQ-4,
//    and the exact class of bug Article IX exists for;
//  - `addMovie` on a film someone else already registered either creates a
//    second `Movie` row (a second, redundant download of the same film) or
//    throws a raw Prisma P2002 the second time the same user clicks it;
//  - a broken TMDB-fallback mapping registers a film with the wrong poster
//    size or a relative path Next/`<img>` cannot render, with no exception
//    anywhere in the chain;
//  - `findOneFromDb` dropping (or never applying) its `user_movies` scope
//    would resolve a film for any authenticated caller, not just the one
//    linked to it — the query still succeeds, `movie(id)` still returns a
//    real record with a real poster, and the page renders correctly; the
//    only wrong thing is whose library it came from (008-movie-detail);
//  - `register`'s runtime-derived `isShort` (056-shorts-runtime-classification)
//    silently misclassifying a film costs nothing visible either: the film
//    registers fine either way, it just files under the wrong category
//    forever (048 guarantees nothing ever moves it back), or pays a TMDB
//    call it should never have made when shorts are disabled;
//  - attaching a torrent whose infoHash is already this film's own source
//    (060-duplicate-torrent-add) re-adds it through a different URL and
//    silently re-points downloadPath at an empty folder, resets a finished
//    torrent to QUEUED with no completion notice ever coming, or leaves a
//    stopped torrent stopped under a QUEUED row — every one a success
//    response with nothing in any log until the scan finds no video.
describe('MoviesService', () => {
  let service: MoviesService;
  let prisma: {
    movie: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      count: jest.Mock;
      delete: jest.Mock;
    };
    userMovie: {
      updateMany: jest.Mock;
      upsert: jest.Mock;
      count: jest.Mock;
      delete: jest.Mock;
    };
    musicTorrent: { findFirst: jest.Mock };
    mediaSource: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
  };
  let redis: {
    get: jest.Mock;
    pipeline: jest.Mock;
  };
  let tmdb: {
    search: jest.Mock;
    details: jest.Mock;
    keywords: jest.Mock;
  };
  let qbittorrent: {
    add: jest.Mock;
    info: jest.Mock;
    start: jest.Mock;
  };
  let downloads: {
    handleTorrentCompleted: jest.Mock;
    unwindSourcesForTitle: jest.Mock;
    hasDeliveredSource: jest.Mock;
    demoteDeliveredSources: jest.Mock;
  };
  let imdbIds: { resolve: jest.Mock; record: jest.Mock };
  let mediaServerReconcile: {
    reconcileMovie: jest.Mock;
  };
  let mediaCapabilities: {
    isShortsEnabled: jest.Mock;
  };
  let titleStatus: {
    recomputeMovie: jest.Mock;
  };

  let autoAcquireQueue: { schedule: jest.Mock; cancel: jest.Mock };

  beforeEach(async () => {
    autoAcquireQueue = {
      schedule: jest.fn().mockResolvedValue(undefined),
      cancel: jest.fn().mockResolvedValue(undefined),
    };
    prisma = {
      movie: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        delete: jest.fn(),
        count: jest.fn(),
      },
      userMovie: {
        updateMany: jest.fn(),
        upsert: jest.fn(),
        count: jest.fn(),
        delete: jest.fn(),
      },
      musicTorrent: { findFirst: jest.fn().mockResolvedValue(null) },
      mediaSource: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    redis = {
      get: jest.fn(),
      pipeline: jest.fn(),
    };
    tmdb = {
      search: jest.fn(),
      details: jest.fn(),
      keywords: jest.fn(),
    };
    qbittorrent = {
      add: jest.fn(),
      info: jest.fn(),
      start: jest.fn(),
    };
    downloads = {
      handleTorrentCompleted: jest.fn().mockResolvedValue('ok'),
      unwindSourcesForTitle: jest.fn().mockResolvedValue(undefined),
      hasDeliveredSource: jest.fn().mockResolvedValue(false),
      demoteDeliveredSources: jest.fn().mockResolvedValue(0),
    };
    imdbIds = {
      resolve: jest.fn().mockResolvedValue(null),
      record: jest.fn().mockResolvedValue(undefined),
    };
    mediaServerReconcile = {
      reconcileMovie: jest.fn().mockResolvedValue(undefined),
    };
    mediaCapabilities = {
      isShortsEnabled: jest.fn().mockResolvedValue(true),
    };
    titleStatus = {
      recomputeMovie: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MoviesService,
        { provide: AutoAcquireQueueService, useValue: autoAcquireQueue },
        { provide: PrismaService, useValue: prisma },
        { provide: RedisService, useValue: redis },
        { provide: TmdbClient, useValue: tmdb },
        { provide: ImdbIdsService, useValue: imdbIds },
        { provide: QbittorrentClient, useValue: qbittorrent },
        {
          provide: MediaServerReconcileService,
          useValue: mediaServerReconcile,
        },
        { provide: MediaCapabilitiesService, useValue: mediaCapabilities },
        { provide: DownloadsService, useValue: downloads },
        { provide: TitleStatusService, useValue: titleStatus },
        {
          // 088-acquisition-path-unification: the real AttachSourceService,
          // wired to this suite's own mocks, so these cases keep exercising
          // the actual attach body rather than a stub that could drift from
          // it.
          provide: AttachSourceService,
          useFactory: () =>
            new AttachSourceService(
              prisma as unknown as PrismaService,
              qbittorrent as unknown as QbittorrentClient,
              downloads as unknown as DownloadsService,
              {
                assertNoActiveEmbed: jest.fn().mockResolvedValue(undefined),
              } as unknown as ActiveEmbedGuard,
            ),
        },
        {
          // 088-acquisition-path-unification: the real CatalogSearchService,
          // wired to this suite's own prisma/redis/tmdb mocks, so the cache
          // ordering assertions below keep exercising the actual shared
          // implementation rather than a stub that could drift from it.
          provide: CatalogSearchService,
          useFactory: () =>
            new CatalogSearchService(
              prisma as unknown as PrismaService,
              redis as unknown as RedisService,
              tmdb as unknown as TmdbClient,
            ),
        },
      ],
    }).compile();

    service = module.get<MoviesService>(MoviesService);
  });

  describe('search', () => {
    it("hands Redis a catalog-only object, never this caller's ownership", async () => {
      tmdb.search.mockResolvedValue([
        {
          id: 42,
          title: 'Dune',
          release_date: '2021-10-21',
          poster_path: '/dune.jpg',
          original_language: 'en',
          overview: 'Sand.',
        },
      ]);
      // Someone else already registered this film too, so enrichWithOwnership
      // has real, non-default values to smuggle into the cache if the
      // ordering were ever broken.
      // isShort: true here too, so a leak into the cached shape would show
      // up as a non-default value rather than accidentally matching the
      // false default (048-shorts-category).
      prisma.movie.findMany.mockResolvedValue([
        { id: 7, tmdbId: 42, isShort: true, users: [{ userId: 'user-1' }] },
      ]);
      const pipelineSet = jest.fn().mockReturnThis();
      const pipelineExec = jest.fn().mockResolvedValue([[null, 'OK']]);
      redis.pipeline.mockReturnValue({ set: pipelineSet, exec: pipelineExec });

      const results = await service.search('dune', 'user-1');

      // Sanity check: the returned value is correctly enriched either way —
      // this is exactly why the assertion below has to look at the Redis
      // call, not at this.
      expect(results).toEqual([
        expect.objectContaining({
          id: 42,
          mediaId: 7,
          inLibrary: true,
          isShort: true,
        }),
      ]);

      expect(pipelineSet).toHaveBeenCalledTimes(1);
      const [cacheKey, cachedJson] = pipelineSet.mock.calls[0];
      expect(cacheKey).toBe('tmdb:movie:42');
      const cached = JSON.parse(cachedJson);
      expect(cached).not.toHaveProperty('movieId');
      expect(cached).not.toHaveProperty('inLibrary');
      expect(cached).not.toHaveProperty('isShort');
      expect(cached).toEqual({
        id: 42,
        title: 'Dune',
        releaseDate: '2021-10-21',
        posterUrl: posterUrl('/dune.jpg'),
        originalLanguage: 'en',
        overview: 'Sand.',
        type: MEDIA_TYPE.MOVIE,
      });
    });
  });

  describe('findReleasedBetween', () => {
    it('scopes to the caller and passes the date bounds to Prisma', async () => {
      prisma.movie.findMany.mockResolvedValue([
        {
          id: 1,
          title: 'Mine',
          status: 'MISSING',
          mediaSources: [],
          processJobs: [],
        },
      ]);
      const from = new Date('2026-09-01T00:00:00Z');
      const toExclusive = new Date('2026-10-01T00:00:00Z');

      const result = await service.findReleasedBetween(
        'user-1',
        from,
        toExclusive,
      );

      expect(prisma.movie.findMany).toHaveBeenCalledWith({
        where: {
          users: { some: { userId: 'user-1' } },
          OR: [
            { releaseDate: { gte: from, lt: toExclusive } },
            { theatricalReleaseDate: { gte: from, lt: toExclusive } },
            { digitalReleaseDate: { gte: from, lt: toExclusive } },
            { physicalReleaseDate: { gte: from, lt: toExclusive } },
          ],
        },
        include: { mediaSources: true, processJobs: true },
      });
      expect(result[0].status).toBe('MISSING');
    });
  });

  // Spec 117, REQ-8 REQ-11
  describe('findPage', () => {
    // Exists because dropping the ownership clause (or the stable id
    // tiebreak) still returns a well-formed page: other users' titles leak
    // or rows repeat across pages with no error anywhere. A mocked Prisma
    // answers whatever it is told, so only the call arguments can catch it.
    it('hands the ownership where, possession, order and clamped skip/take to Prisma', async () => {
      prisma.movie.count.mockResolvedValue(30);
      prisma.movie.findMany.mockResolvedValue([{ id: 1, status: 'MISSING' }]);

      const result = await service.findPage(
        'user-1',
        true,
        'ADDED' as never,
        2,
        12,
      );

      const where = {
        users: { some: { userId: 'user-1' } },
        isShort: true,
        status: { not: 'COMPLETED' },
      };
      expect(prisma.movie.count).toHaveBeenCalledWith({ where });
      expect(prisma.movie.findMany).toHaveBeenCalledWith({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 12,
        take: 12,
      });
      expect(result).toMatchObject({
        totalCount: 30,
        page: 2,
        pageSize: 12,
        totalPages: 3,
      });
    });

    it('clamps an unknown page size to 24 and page 999 to the last page', async () => {
      prisma.movie.count.mockResolvedValue(30);
      prisma.movie.findMany.mockResolvedValue([]);

      const result = await service.findPage(
        'user-1',
        undefined,
        'ALL' as never,
        999,
        7,
      );

      expect(prisma.movie.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 24, take: 24 }),
      );
      expect(result).toMatchObject({ page: 2, pageSize: 24, totalPages: 2 });
    });

    it('clamps page 0 to 1 and answers an empty library as one empty page', async () => {
      prisma.movie.count.mockResolvedValue(0);
      prisma.movie.findMany.mockResolvedValue([]);

      const result = await service.findPage(
        '',
        undefined,
        'ALL' as never,
        0,
        24,
      );

      expect(prisma.movie.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 24 }),
      );
      expect(result).toEqual({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 24,
        totalPages: 1,
      });
    });
  });

  describe('findAll', () => {
    it('scopes the query to the caller through the user_movies join', async () => {
      prisma.movie.findMany.mockResolvedValue([
        {
          id: 1,
          title: 'Mine',
          status: 'MISSING',
          mediaSources: [],
          processJobs: [],
        },
      ]);

      await service.findAll('user-1');

      // The failure mode here is a query that silently returns everyone's
      // films: asserting the where-clause is the only way a mocked Prisma
      // can catch it, since the mock returns whatever we told it to
      // regardless of what it was actually asked for.
      expect(prisma.movie.findMany).toHaveBeenCalledWith({
        where: { users: { some: { userId: 'user-1' } } },
        orderBy: { createdAt: 'desc' },
        include: { mediaSources: true, processJobs: true },
      });
    });

    // Spec 048, REQ-8 REQ-11
    it('adds isShort to the where clause only when the argument is given', async () => {
      prisma.movie.findMany.mockResolvedValue([]);

      await service.findAll('user-1', true);

      expect(prisma.movie.findMany).toHaveBeenCalledWith({
        where: { users: { some: { userId: 'user-1' } }, isShort: true },
        orderBy: { createdAt: 'desc' },
        include: { mediaSources: true, processJobs: true },
      });
    });

    it('filters for isShort: false as a real filter, not a falsy no-op', async () => {
      prisma.movie.findMany.mockResolvedValue([]);

      await service.findAll('user-1', false);

      expect(prisma.movie.findMany).toHaveBeenCalledWith({
        where: { users: { some: { userId: 'user-1' } }, isShort: false },
        orderBy: { createdAt: 'desc' },
        include: { mediaSources: true, processJobs: true },
      });
    });

    it('omits isShort from the where clause when the argument is undefined', async () => {
      prisma.movie.findMany.mockResolvedValue([]);

      await service.findAll('user-1', undefined);

      expect(prisma.movie.findMany).toHaveBeenCalledWith({
        where: { users: { some: { userId: 'user-1' } } },
        orderBy: { createdAt: 'desc' },
        include: { mediaSources: true, processJobs: true },
      });
    });
  });

  describe('findOneFromDb', () => {
    it('scopes the query to the caller through the user_movies join', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        id: 7,
        title: 'Mine',
        status: 'MISSING',
        mediaSources: [],
        processJobs: [],
      });

      await service.findOneFromDb(7, 'user-1');

      // The failure mode here is a query that resolves a film for any
      // authenticated caller, not just the one linked to it: asserting the
      // where-clause is the only way a mocked Prisma can catch it, since the
      // mock returns whatever we told it to regardless of what it was
      // actually asked for. A version that keeps `where: { id }` and moves
      // the join into `include` would pass a looser, `objectContaining`
      // assertion while being entirely unscoped — hence full equality.
      expect(prisma.movie.findFirst).toHaveBeenCalledTimes(1);
      const [args] = prisma.movie.findFirst.mock.calls[0];
      expect(args.where).toEqual({
        id: 7,
        users: { some: { userId: 'user-1' } },
      });
    });

    it('returns null for a film the caller is not linked to', async () => {
      prisma.movie.findFirst.mockResolvedValue(null);

      await expect(service.findOneFromDb(7, 'user-2')).resolves.toBeNull();
    });

    it('returns the same null for an id that does not exist', async () => {
      // Spec 008, REQ-3
      prisma.movie.findFirst.mockResolvedValue(null);

      await expect(
        service.findOneFromDb(999999999, 'user-1'),
      ).resolves.toBeNull();
    });
  });

  describe('setShort', () => {
    it('flips isShort on an owned film and returns it through withDerivedStatus', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        id: 7,
        title: 'Mine',
        status: 'MISSING',
        mediaSources: [],
        processJobs: [],
      });
      prisma.movie.update.mockResolvedValue({
        id: 7,
        title: 'Mine',
        status: 'MISSING',
        isShort: true,
        mediaSources: [],
        processJobs: [],
      });

      const result = await service.setShort(7, 'user-1', true);

      expect(prisma.movie.update).toHaveBeenCalledWith({
        where: { id: 7 },
        data: { isShort: true },
        include: { mediaSources: true, processJobs: true },
      });
      // The derived-status wrapper must run on the update's result, not just
      // findOneFromDb's read — otherwise the mutation's `status` field would
      // reflect the row's state before the flip rather than after it.
      expect(result.status).toBe('MISSING');
      expect((result as { isShort: boolean }).isShort).toBe(true);
    });

    it('refuses a film the caller does not own without writing anything', async () => {
      // findOneFromDb's ownership scope returns null both for a missing id
      // and for another user's film (already covered above) — setShort must
      // never reach `movie.update` in either case, or a caller who cannot
      // even read the row could still flip its flag.
      prisma.movie.findFirst.mockResolvedValue(null);

      await expect(service.setShort(7, 'user-2', true)).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MOVIE_NOT_FOUND } },
      });
      expect(prisma.movie.update).not.toHaveBeenCalled();
    });
  });

  // These tests exist because both removal branches "succeed": picking the
  // wrong one either deletes a title out from under another user who still
  // owns it, or leaves a title nobody owns (with live torrents) behind, and
  // neither raises an error anywhere.
  describe('remove', () => {
    const owned = { id: 7, mediaSources: [], processJobs: [] };

    it('drops only the caller row and never unwinds when another user still owns the film', async () => {
      prisma.movie.findFirst.mockResolvedValue(owned);
      prisma.userMovie.count.mockResolvedValue(2);

      const result = await service.remove(7, 'user-1');

      expect(prisma.userMovie.count).toHaveBeenCalledWith({
        where: { movieId: 7, userId: { not: 'user-1' } },
      });
      expect(prisma.userMovie.delete).toHaveBeenCalledWith({
        where: { userId_movieId: { userId: 'user-1', movieId: 7 } },
      });
      expect(downloads.unwindSourcesForTitle).not.toHaveBeenCalled();
      expect(prisma.movie.delete).not.toHaveBeenCalled();
      expect(result).toEqual({ deleted: false, remainingOwners: 2 });
    });

    it('unwinds every source and only then deletes the film when the caller is the last owner', async () => {
      prisma.movie.findFirst.mockResolvedValue(owned);
      prisma.userMovie.count.mockResolvedValue(0);

      const result = await service.remove(7, 'user-1');

      expect(downloads.unwindSourcesForTitle).toHaveBeenCalledWith({
        movieId: 7,
      });
      expect(
        downloads.unwindSourcesForTitle.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.movie.delete.mock.invocationCallOrder[0]);
      expect(prisma.movie.delete).toHaveBeenCalledWith({ where: { id: 7 } });
      expect(prisma.userMovie.delete).not.toHaveBeenCalled();
      expect(result).toEqual({ deleted: true, remainingOwners: 0 });
    });

    it('keeps the film when the torrent client rejects the unwind', async () => {
      prisma.movie.findFirst.mockResolvedValue(owned);
      prisma.userMovie.count.mockResolvedValue(0);
      downloads.unwindSourcesForTitle.mockRejectedValue(new Error('rejected'));

      await expect(service.remove(7, 'user-1')).rejects.toThrow('rejected');
      expect(prisma.movie.delete).not.toHaveBeenCalled();
    });

    it('refuses a film the caller does not own, or one already removed, identically and deletes nothing', async () => {
      prisma.movie.findFirst.mockResolvedValue(null);

      await expect(service.remove(7, 'user-2')).rejects.toMatchObject({
        response: {
          i18n: { key: ERROR_KEYS.MOVIE_NOT_FOUND, params: { id: 7 } },
        },
      });
      expect(prisma.userMovie.count).not.toHaveBeenCalled();
      expect(prisma.userMovie.delete).not.toHaveBeenCalled();
      expect(prisma.movie.delete).not.toHaveBeenCalled();
      expect(downloads.unwindSourcesForTitle).not.toHaveBeenCalled();
    });
  });

  describe('register', () => {
    it('links the caller to an already-registered film, creates no second row, and tolerates a repeat', async () => {
      const existing = { id: 5, tmdbId: 42, title: 'Dune' };
      prisma.movie.findUnique.mockResolvedValue(existing);
      prisma.userMovie.upsert.mockResolvedValue({
        userId: 'user-1',
        movieId: 5,
      });

      const first = await service.register(42, 'user-1');
      const second = await service.register(42, 'user-1');

      expect(first).toEqual({ id: 5, type: MEDIA_TYPE.MOVIE });
      expect(second).toEqual({ id: 5, type: MEDIA_TYPE.MOVIE });
      expect(prisma.movie.create).not.toHaveBeenCalled();
      expect(prisma.userMovie.upsert).toHaveBeenCalledTimes(2);
      expect(prisma.userMovie.upsert).toHaveBeenNthCalledWith(1, {
        where: { userId_movieId: { userId: 'user-1', movieId: 5 } },
        update: {},
        create: { userId: 'user-1', movieId: 5 },
      });
      expect(prisma.userMovie.upsert).toHaveBeenNthCalledWith(2, {
        where: { userId_movieId: { userId: 'user-1', movieId: 5 } },
        update: {},
        create: { userId: 'user-1', movieId: 5 },
      });
    });

    // Two registrations of one new film racing past the findUnique both reach
    // create(); the loser gets a raw P2002. Without recovery the list import
    // would fail that item (and a user's search-add would 500) although the
    // film exists, with the caller left unlinked and no error pointing at the
    // race.
    it('recovers from a P2002 on create by linking and reconciling the row the winner wrote', async () => {
      prisma.movie.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 5, tmdbId: 42, title: 'Dune' });
      redis.get.mockResolvedValue(
        JSON.stringify({
          id: 42,
          title: 'Dune',
          releaseDate: '2021-10-21',
          posterUrl: null,
          originalLanguage: 'en',
          overview: 'Sand.',
          type: MEDIA_TYPE.MOVIE,
          runtime: 155,
          genreIds: [35],
        }),
      );
      prisma.movie.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      prisma.userMovie.upsert.mockResolvedValue({
        userId: 'user-1',
        movieId: 5,
      });

      const result = await service.register(42, 'user-1');

      expect(result).toEqual({ id: 5, type: MEDIA_TYPE.MOVIE });
      expect(prisma.userMovie.upsert).toHaveBeenCalledWith({
        where: { userId_movieId: { userId: 'user-1', movieId: 5 } },
        update: {},
        create: { userId: 'user-1', movieId: 5 },
      });
      expect(mediaServerReconcile.reconcileMovie).toHaveBeenCalledWith(5, 42);
    });

    // Spec 056, REQ-7
    it('never reaches deriveIsShort for an already-registered film', async () => {
      const existing = { id: 5, tmdbId: 42, title: 'Dune' };
      prisma.movie.findUnique.mockResolvedValue(existing);
      prisma.userMovie.upsert.mockResolvedValue({
        userId: 'user-1',
        movieId: 5,
      });

      await service.register(42, 'user-1');

      expect(mediaCapabilities.isShortsEnabled).not.toHaveBeenCalled();
      expect(tmdb.details).not.toHaveBeenCalled();
      expect(prisma.movie.update).not.toHaveBeenCalled();
    });
  });

  // Spec 121, REQ-11 (c). The detached IMDb lookup is the only path that gives
  // a film registered from a fully warm search-cache entry an IMDb id; if it
  // fires when the top-up already read details it costs a second TMDB request
  // per registration, and if it throws into register() a registration fails
  // over a best-effort lookup. Neither produces an error anywhere visible.
  describe('register (IMDb id)', () => {
    function entry(extra: Record<string, unknown>): string {
      return JSON.stringify({
        id: 42,
        title: 'Dune',
        releaseDate: '2021-10-21',
        posterUrl: null,
        originalLanguage: 'en',
        overview: 'Sand.',
        type: MEDIA_TYPE.MOVIE,
        ...extra,
      });
    }

    beforeEach(() => {
      prisma.movie.findUnique.mockResolvedValue(null);
      prisma.movie.create.mockResolvedValue({
        id: 9,
        tmdbId: 42,
        title: 'Dune',
      });
      prisma.userMovie.upsert.mockResolvedValue({
        userId: 'user-1',
        movieId: 9,
      });
      redis.pipeline.mockReturnValue({
        set: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([[null, 'OK']]),
      });
    });

    it('starts the detached resolve when the top-up read no details', async () => {
      redis.get.mockResolvedValue(entry({ runtime: 155, genreIds: [35] }));

      await service.register(42, 'user-1');

      expect(tmdb.details).not.toHaveBeenCalled();
      expect(imdbIds.resolve).toHaveBeenCalledTimes(1);
      expect(imdbIds.resolve).toHaveBeenCalledWith('movie', 9);
      expect(
        prisma.movie.create.mock.calls[0][0].data.imdbIdCheckedAt,
      ).toBeUndefined();
    });

    it('carries the id into create and starts no resolve when the top-up read details', async () => {
      redis.get.mockResolvedValue(entry({}));
      tmdb.details.mockResolvedValue({
        id: 42,
        runtime: 155,
        genreIds: [35],
        status: 'Released',
        imdbId: 'tt1160419',
      });

      await service.register(42, 'user-1');

      const data = prisma.movie.create.mock.calls[0][0].data;
      expect(data.imdbId).toBe('tt1160419');
      expect(data.imdbIdCheckedAt).toBeInstanceOf(Date);
      expect(imdbIds.resolve).not.toHaveBeenCalled();
    });

    it('does not fail register() when the detached resolve rejects', async () => {
      redis.get.mockResolvedValue(entry({ runtime: 155, genreIds: [35] }));
      imdbIds.resolve.mockRejectedValue(new Error('boom'));
      const spy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      await expect(service.register(42, 'user-1')).resolves.toEqual({
        id: 9,
        type: MEDIA_TYPE.MOVIE,
      });
      spy.mockRestore();
    });
  });

  // 056-shorts-runtime-classification: the initial value for a newly
  // registered film's isShort, derived from the runtime TMDB reports. Each
  // case here is owed because the failure is otherwise invisible —
  // registration always succeeds; only the stored flag (and therefore which
  // folder the file ends up in, forever — 048 never moves it back) is wrong.
  describe('register (short classification)', () => {
    // genreIds defaults to a non-animated, already-known list: 057 added a
    // second catalog fact (`genreIds`) to the same top-up `isShort` shares,
    // so a case here that only cares about runtime must supply it too, or an
    // incidental top-up call (made for contentKind's sake) muddies what the
    // case is actually asserting. Pass `undefined` explicitly to simulate a
    // cache entry that is missing it (forcing the shared top-up).
    function warmCacheEntry(
      runtime?: number | null,
      genreIds: number[] | undefined = [35],
    ): void {
      const entry: Record<string, unknown> = {
        id: 42,
        title: 'Dune',
        releaseDate: '2021-10-21',
        posterUrl: null,
        originalLanguage: 'en',
        overview: 'Sand.',
        type: MEDIA_TYPE.MOVIE,
      };
      if (runtime !== undefined) entry.runtime = runtime;
      if (genreIds !== undefined) entry.genreIds = genreIds;
      redis.get.mockResolvedValue(JSON.stringify(entry));
    }

    beforeEach(() => {
      prisma.movie.findUnique.mockResolvedValue(null); // not registered yet
      prisma.movie.create.mockResolvedValue({
        id: 9,
        tmdbId: 42,
        title: 'Dune',
      });
      prisma.userMovie.upsert.mockResolvedValue({
        userId: 'user-1',
        movieId: 9,
      });
      const pipelineSet = jest.fn().mockReturnThis();
      const pipelineExec = jest.fn().mockResolvedValue([[null, 'OK']]);
      redis.pipeline.mockReturnValue({ set: pipelineSet, exec: pipelineExec });
    });

    it('registers a runtime strictly under 40 minutes as a short', async () => {
      warmCacheEntry(39);

      await service.register(42, 'user-1');

      expect(prisma.movie.create.mock.calls[0][0].data.isShort).toBe(true);
    });

    // The boundary itself: an off-by-one here files a feature film under
    // path_shorts forever, with nothing failing anywhere.
    it('registers a runtime of exactly 40 minutes as not a short', async () => {
      warmCacheEntry(40);

      await service.register(42, 'user-1');

      expect(prisma.movie.create.mock.calls[0][0].data.isShort).toBe(false);
    });

    it.each([
      ['a runtime of 0', 0],
      ['a null runtime', null],
      ['an absent runtime', undefined],
    ])('registers %s as not a short', async (_label, runtime) => {
      warmCacheEntry(runtime);

      await service.register(42, 'user-1');

      expect(prisma.movie.create.mock.calls[0][0].data.isShort).toBe(false);
    });

    // 057 unbundled the top-up from the shorts capability: it is now shared
    // with content-kind classification and fires whenever either catalog
    // fact is missing, regardless of whether shorts are enabled. A fully
    // warm entry (both facts already cached) is the only case that still
    // skips the call outright.
    it('registers as not a short and skips the TMDB call entirely when shorts are disabled and the cache is already warm', async () => {
      mediaCapabilities.isShortsEnabled.mockResolvedValue(false);
      warmCacheEntry(148, [35]);

      await service.register(42, 'user-1');

      expect(prisma.movie.create.mock.calls[0][0].data.isShort).toBe(false);
      expect(tmdb.details).not.toHaveBeenCalled();
    });

    it('tops up a warm cache entry with no runtime via exactly one tmdb.details call, and writes the result back', async () => {
      warmCacheEntry(undefined);
      tmdb.details.mockResolvedValue({
        type: MEDIA_TYPE.MOVIE,
        id: 42,
        runtime: 25,
      });
      const pipelineSet = jest.fn().mockReturnThis();
      const pipelineExec = jest.fn().mockResolvedValue([[null, 'OK']]);
      redis.pipeline.mockReturnValue({ set: pipelineSet, exec: pipelineExec });

      await service.register(42, 'user-1');

      expect(tmdb.details).toHaveBeenCalledTimes(1);
      expect(prisma.movie.create.mock.calls[0][0].data.isShort).toBe(true);
      expect(pipelineSet).toHaveBeenCalledTimes(1);
      const [, cachedJson] = pipelineSet.mock.calls[0];
      expect(JSON.parse(cachedJson)).toMatchObject({ id: 42, runtime: 25 });
    });

    it('never calls tmdb.details when the cached runtime is already a number', async () => {
      warmCacheEntry(148);

      await service.register(42, 'user-1');

      expect(tmdb.details).not.toHaveBeenCalled();
      expect(prisma.movie.create.mock.calls[0][0].data.isShort).toBe(false);
    });

    // Spec 057, NFR-2
    it('still registers the film as not a short, writing nothing to Redis, when the top-up rejects', async () => {
      warmCacheEntry(undefined);
      tmdb.details.mockRejectedValue(new Error('TMDB unreachable'));
      const pipelineSet = jest.fn().mockReturnThis();
      const pipelineExec = jest.fn().mockResolvedValue([[null, 'OK']]);
      redis.pipeline.mockReturnValue({ set: pipelineSet, exec: pipelineExec });

      await expect(service.register(42, 'user-1')).resolves.toEqual({
        id: 9,
        type: MEDIA_TYPE.MOVIE,
      });

      expect(prisma.movie.create.mock.calls[0][0].data.isShort).toBe(false);
      expect(pipelineSet).not.toHaveBeenCalled();
    });
  });

  // 057-content-kind-classification: three distinct silent failures — a
  // registration always succeeds either way, so nothing but the stored
  // `contentKind` (and, for (a), a doubled TMDB bill) shows the mistake.
  describe('register (content kind classification)', () => {
    function baseEntry(
      overrides: Record<string, unknown> = {},
    ): Record<string, unknown> {
      return {
        id: 42,
        title: 'Dune',
        releaseDate: '2021-10-21',
        posterUrl: null,
        originalLanguage: 'en',
        overview: 'Sand.',
        type: MEDIA_TYPE.MOVIE,
        runtime: 155, // present so isShort's own top-up never interferes here
        ...overrides,
      };
    }

    beforeEach(() => {
      prisma.movie.findUnique.mockResolvedValue(null); // not registered yet
      prisma.movie.create.mockResolvedValue({
        id: 9,
        tmdbId: 42,
        title: 'Dune',
      });
      prisma.userMovie.upsert.mockResolvedValue({
        userId: 'user-1',
        movieId: 9,
      });
      const pipelineSet = jest.fn().mockReturnThis();
      const pipelineExec = jest.fn().mockResolvedValue([[null, 'OK']]);
      redis.pipeline.mockReturnValue({ set: pipelineSet, exec: pipelineExec });
    });

    // (a) A cache entry missing both `runtime` and `genreIds` must cost
    // exactly one `tmdb.details` call: the same shared top-up serves
    // `isShort` and `contentKind`. A second, independent call is free of any
    // error and simply doubles TMDB cost per cold registration — the exact
    // regression plan.md's § Risks names first. `toHaveBeenCalledTimes(1)`
    // fails immediately if a second, separate top-up call is ever added.
    it('tops up a cache entry missing both runtime and genreIds via exactly one tmdb.details call', async () => {
      redis.get.mockResolvedValue(
        JSON.stringify(baseEntry({ runtime: undefined })),
      );
      tmdb.details.mockResolvedValue({
        type: MEDIA_TYPE.MOVIE,
        id: 42,
        runtime: 155,
        genreIds: [18],
      });

      await service.register(42, 'user-1');

      expect(tmdb.details).toHaveBeenCalledTimes(1);
      expect(prisma.movie.create.mock.calls[0][0].data.contentKind).toBe(
        'LIVE_ACTION',
      );
    });

    // Spec 057, NFR-2
    it('still registers the film, as LIVE_ACTION, when the genre top-up rejects', async () => {
      redis.get.mockResolvedValue(
        JSON.stringify(baseEntry({ runtime: undefined, genreIds: undefined })),
      );
      tmdb.details.mockRejectedValue(new Error('TMDB unreachable'));

      await expect(service.register(42, 'user-1')).resolves.toEqual({
        id: 9,
        type: MEDIA_TYPE.MOVIE,
      });
      expect(prisma.movie.create.mock.calls[0][0].data.contentKind).toBe(
        'LIVE_ACTION',
      );
    });

    // Spec 057, NFR-2 REQ-5
    it("still registers the film, as CGI, when an animated title's keywords call rejects", async () => {
      redis.get.mockResolvedValue(
        JSON.stringify(baseEntry({ genreIds: [16] })), // 16 = Animation
      );
      tmdb.keywords.mockRejectedValue(new Error('TMDB unreachable'));

      await expect(service.register(42, 'user-1')).resolves.toEqual({
        id: 9,
        type: MEDIA_TYPE.MOVIE,
      });
      expect(prisma.movie.create.mock.calls[0][0].data.contentKind).toBe('CGI');
      expect(tmdb.details).not.toHaveBeenCalled(); // genreIds was already warm
    });

    // (c) The derived `contentKind` must never enter the shared Redis entry
    // — that cache is read by every user and every installation, and the
    // flag is a per-title one. Provoke the write this feature actually adds
    // (the keywords top-up) and inspect exactly what reaches `pipeline.set`.
    it('never hands cacheMovies an object carrying contentKind', async () => {
      redis.get.mockResolvedValue(
        JSON.stringify(baseEntry({ genreIds: [16] })), // animated -> keywords fetched
      );
      tmdb.keywords.mockResolvedValue([210024]); // anime

      await service.register(42, 'user-1');

      const pipelineSet = redis.pipeline.mock.results[0].value.set as jest.Mock;
      expect(pipelineSet).toHaveBeenCalled();
      for (const [, cachedJson] of pipelineSet.mock.calls) {
        expect(JSON.parse(cachedJson)).not.toHaveProperty('contentKind');
      }
    });
  });

  describe('TMDB fallback (cold Redis cache)', () => {
    it('maps MovieDetail.posterPath to the same absolute posterUrl the search path uses', async () => {
      prisma.movie.findUnique.mockResolvedValue(null); // not registered yet
      redis.get.mockResolvedValue(null); // Spec 005, REQ-2
      // Spec 005, REQ-6
      const pipelineSet = jest.fn().mockReturnThis();
      const pipelineExec = jest.fn().mockResolvedValue([[null, 'OK']]);
      redis.pipeline.mockReturnValue({ set: pipelineSet, exec: pipelineExec });
      tmdb.details.mockResolvedValue({
        type: MEDIA_TYPE.MOVIE,
        id: 42,
        title: 'Dune',
        originalTitle: 'Dune',
        overview: 'Sand.',
        posterPath: '/dune.jpg',
        backdropPath: '/dune-backdrop.jpg',
        originalLanguage: 'en',
        voteAverage: 8.1,
        releaseDate: '2021-10-21',
        runtime: 155,
        status: 'Released',
      });
      prisma.movie.create.mockResolvedValue({
        id: 9,
        tmdbId: 42,
        title: 'Dune',
      });
      prisma.userMovie.upsert.mockResolvedValue({
        userId: 'user-1',
        movieId: 9,
      });

      await service.register(42, 'user-1');

      expect(prisma.movie.create).toHaveBeenCalledTimes(1);
      const createData = prisma.movie.create.mock.calls[0][0].data;
      // Same helper, same size the warm-cache path in searchMovies uses —
      // a divergence here yields a registered film with a broken or
      // mismatched poster and no exception anywhere.
      expect(createData.posterUrl).toBe(posterUrl('/dune.jpg'));
      expect(createData.posterUrl).toBe(
        'https://image.tmdb.org/t/p/w300/dune.jpg',
      );
    });
  });

  // This suite exists because two different bugs are both silent: a
  // `COMPLETED` film answering the wrong key would show the mild "a
  // download is already running" copy to someone about to destroy a
  // finished file with nothing failing anywhere (Spec 022, REQ-7 retired
  // that key, so today the only wrong answer left is raising no error at
  // all); and a merely-downloading film that still conflicts would silently
  // defeat Spec 022, REQ-6's "several active sources at once".
  describe('addMagnetToMovie (attachTorrentSource conflict key)', () => {
    function expectI18nKey(
      promise: Promise<unknown>,
      key: string,
    ): Promise<void> {
      return promise.then(
        () => {
          throw new Error('expected the call to reject');
        },
        (error) => {
          expect(error).toBeInstanceOf(HttpException);
          const response = (error as HttpException).getResponse() as {
            i18n?: { key: string };
          };
          expect(response.i18n?.key).toBe(key);
        },
      );
    }

    it('answers error.movie.already_completed for a COMPLETED film with no force', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        id: 7,
        mediaSources: [{ id: 99 }],
        status: 'COMPLETED',
        filePath: '/media/movies/transformers.mkv',
      });

      await expectI18nKey(
        service.addMagnetToMovie(7, { magnet: MAGNET, force: false }, 'user-1'),
        ERROR_KEYS.MOVIE_ALREADY_COMPLETED,
      );
    });

    // Spec 022, REQ-7
    it('no longer conflicts for a merely-busy film without force', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        id: 7,
        title: 'Transformers',
        mediaSources: [{ id: 99 }],
        status: 'DOWNLOADING',
      });
      prisma.mediaSource.findUnique.mockResolvedValue(null);
      qbittorrent.add.mockResolvedValue('/media/downloads/abc123');
      prisma.mediaSource.create.mockResolvedValue({ id: 100 });
      prisma.movie.update.mockResolvedValue({ id: 7, status: 'DOWNLOADING' });
      // 088-acquisition-path-unification: the service's own final read is
      // now always findUniqueOrThrow, not the update()'s own return value.
      prisma.movie.findUniqueOrThrow.mockResolvedValue({
        id: 7,
        status: 'DOWNLOADING',
      });

      await expect(
        service.addMagnetToMovie(7, { magnet: MAGNET, force: false }, 'user-1'),
      ).resolves.toEqual({ id: 7, status: 'DOWNLOADING' });

      expect(qbittorrent.add).toHaveBeenCalled();
      expect(prisma.mediaSource.create).toHaveBeenCalled();
    });
  });

  // Spec 088, REQ-2 REQ-3: before this feature MoviesService's collision
  // lookup never inspected `season` on the colliding MediaSource, so a
  // magnet already attached to a season pack passed every guard here,
  // failed the sameTarget check below, and reached the update that wrote
  // `movieId` onto a row whose `seasonId` was still set — a MediaSource
  // pointing at two targets at once. Every downstream consumer
  // (worker's source-ready.job.ts reads movieId, DownloadsService
  // .resolveRace picks the first non-null of the three, MediaSourcesService
  // .sourceScanned resolves one) silently mis-routes a file that landed
  // under the wrong target, and nothing in this path would have raised an
  // error — the mutation returned 200.
  describe('addMagnetToMovie (cross-target conflict scope, 088-acquisition-path-unification)', () => {
    it('refuses a magnet already attached to a season, naming the holder, and writes nothing', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        id: 7,
        mediaSources: [],
        status: 'MISSING',
      });
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 50,
        movie: null,
        episode: null,
        season: { seasonNumber: 2, show: { title: 'Reacher' } },
      });

      await expect(
        service.addMagnetToMovie(7, { magnet: MAGNET, force: false }, 'user-1'),
      ).rejects.toThrow(
        'That magnet is already attached to «Reacher Season 2»',
      );

      // The row the colliding source already belongs to (seasonId only)
      // must never gain a second target — asserted here as "no write
      // happened at all", since the only write path (update/create) is
      // reached strictly after this refusal in the method body.
      expect(prisma.mediaSource.update).not.toHaveBeenCalled();
      expect(prisma.mediaSource.create).not.toHaveBeenCalled();
      expect(qbittorrent.add).not.toHaveBeenCalled();
    });
  });

  // Spec 088, REQ-5: before this feature, reusing an ERROR MediaSource
  // through the main update-or-create branch (qBittorrent no longer holds
  // the hash, so the reactivation branch above falls through to a genuine
  // add()) cleared only `errorMessage`, leaving a stale `errorKey`/
  // `errorParams` on a row that had just moved to QUEUED. `web`'s downloads
  // list derives what it shows from those two fields, not `errorMessage`
  // alone, so a film that just restarted downloading kept rendering its
  // last failure underneath a QUEUED row, with nothing in any log to say
  // the two had gone out of sync.
  describe('addMagnetToMovie (error record fully cleared on reuse, 088-acquisition-path-unification)', () => {
    it('clears errorMessage, errorKey and errorParams together when re-adding an ERROR source qBittorrent no longer holds', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        id: 7,
        title: 'Transformers',
        status: 'DOWNLOADING',
        mediaSources: [],
      });
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 99,
        status: 'ERROR',
        movieId: 7,
        movie: { id: 7, title: 'Transformers' },
        episode: null,
        season: null,
        errorMessage: 'qBittorrent rechazó el torrent (500)',
        errorKey: 'error.download.torrent_client_rejected',
        errorParams: { code: 500 },
      });
      qbittorrent.info.mockResolvedValue([
        { hash: 'f'.repeat(40), state: 'READY' },
      ]);
      qbittorrent.add.mockResolvedValue('/media/downloads/transformers-v2');
      prisma.mediaSource.update.mockResolvedValue({ id: 99 });
      prisma.movie.update.mockResolvedValue({ id: 7, status: 'DOWNLOADING' });

      await service.addMagnetToMovie(
        7,
        { magnet: MAGNET, force: false },
        'user-1',
      );

      expect(prisma.mediaSource.update).toHaveBeenCalledTimes(1);
      const data = prisma.mediaSource.update.mock.calls[0][0].data;
      expect(data).toMatchObject({
        status: 'QUEUED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
      });
    });
  });

  describe('addMagnetToMovie (duplicate of the same film)', () => {
    const HASH = '5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c';
    const OTHER_URL_MAGNET = `${MAGNET}&tr=udp%3A%2F%2Fother.example%3A1337`;
    const film = (status: string) => ({
      id: 7,
      title: 'Transformers',
      status,
      mediaSources: [],
    });
    const own = (status: string) => ({
      id: 99,
      status,
      movieId: 7,
      movie: { id: 7, title: 'Transformers' },
      episode: null,
    });

    beforeEach(() => {
      prisma.movie.findUniqueOrThrow.mockResolvedValue({ id: 7 });
      prisma.movie.update.mockResolvedValue({ id: 7 });
    });

    function expectNoWrites() {
      expect(prisma.mediaSource.update).not.toHaveBeenCalled();
      expect(prisma.mediaSource.create).not.toHaveBeenCalled();
      expect(prisma.movie.update).not.toHaveBeenCalled();
    }

    it('is a no-op for an active own source even when the second URL differs', async () => {
      prisma.movie.findFirst.mockResolvedValue(film('DOWNLOADING'));
      prisma.mediaSource.findUnique.mockResolvedValue(own('DOWNLOADING'));

      await expect(
        service.addMagnetToMovie(
          7,
          { magnet: OTHER_URL_MAGNET, force: false },
          'user-1',
        ),
      ).resolves.toEqual({ id: 7 });

      expect(qbittorrent.add).not.toHaveBeenCalled();
      expect(qbittorrent.info).not.toHaveBeenCalled();
      expect(qbittorrent.start).not.toHaveBeenCalled();
      expectNoWrites();
    });

    it.each([true, false])(
      'stays a no-op for a COMPLETED film with force=%s',
      async (force) => {
        prisma.movie.findFirst.mockResolvedValue(film('COMPLETED'));
        prisma.mediaSource.findUnique.mockResolvedValue(own('SCANNED'));

        await expect(
          service.addMagnetToMovie(7, { magnet: MAGNET, force }, 'user-1'),
        ).resolves.toEqual({ id: 7 });

        expect(qbittorrent.add).not.toHaveBeenCalled();
        expect(qbittorrent.info).not.toHaveBeenCalled();
        expectNoWrites();
      },
    );

    it('starts a held, unfinished ERROR duplicate and keeps its path and url', async () => {
      prisma.movie.findFirst.mockResolvedValue(film('DOWNLOADING'));
      prisma.mediaSource.findUnique.mockResolvedValue(own('ERROR'));
      qbittorrent.info.mockResolvedValue([
        { hash: HASH.toUpperCase(), state: 'PAUSED' },
      ]);

      await service.addMagnetToMovie(
        7,
        { magnet: OTHER_URL_MAGNET, force: false },
        'user-1',
      );

      expect(qbittorrent.start).toHaveBeenCalledWith(HASH);
      expect(qbittorrent.add).not.toHaveBeenCalled();
      const data = prisma.mediaSource.update.mock.calls[0][0].data;
      expect(data).toEqual({
        status: 'QUEUED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        retiredAt: null,
      });
      expect(downloads.handleTorrentCompleted).not.toHaveBeenCalled();
    });

    it('runs the completion path after the row update for a held, finished ERROR duplicate', async () => {
      prisma.movie.findFirst.mockResolvedValue(film('DOWNLOADING'));
      prisma.mediaSource.findUnique.mockResolvedValue(own('ERROR'));
      qbittorrent.info.mockResolvedValue([{ hash: HASH, state: 'READY' }]);

      await service.addMagnetToMovie(
        7,
        { magnet: MAGNET, force: false },
        'user-1',
      );

      expect(qbittorrent.start).not.toHaveBeenCalled();
      expect(downloads.handleTorrentCompleted).toHaveBeenCalledWith(HASH);
      expect(
        prisma.mediaSource.update.mock.invocationCallOrder[0],
      ).toBeLessThan(
        downloads.handleTorrentCompleted.mock.invocationCallOrder[0],
      );
      expect(
        downloads.handleTorrentCompleted.mock.invocationCallOrder[0],
      ).toBeLessThan(
        prisma.movie.findUniqueOrThrow.mock.invocationCallOrder[0],
      );
    });

    it('performs a genuine add for an ERROR duplicate qBittorrent no longer holds', async () => {
      prisma.movie.findFirst.mockResolvedValue(film('DOWNLOADING'));
      prisma.mediaSource.findUnique.mockResolvedValue(own('ERROR'));
      qbittorrent.info.mockResolvedValue([
        { hash: 'f'.repeat(40), state: 'READY' },
      ]);
      qbittorrent.add.mockResolvedValue('/media/downloads/new');

      await service.addMagnetToMovie(
        7,
        { magnet: MAGNET, force: false },
        'user-1',
      );

      expect(qbittorrent.start).not.toHaveBeenCalled();
      expect(qbittorrent.add).toHaveBeenCalled();
      expect(prisma.mediaSource.update.mock.calls[0][0].data).toMatchObject({
        status: 'QUEUED',
        downloadPath: '/media/downloads/new',
      });
      expect(downloads.handleTorrentCompleted).not.toHaveBeenCalled();
    });

    it('propagates an unreachable client from an ERROR duplicate before any write', async () => {
      prisma.movie.findFirst.mockResolvedValue(film('DOWNLOADING'));
      prisma.mediaSource.findUnique.mockResolvedValue(own('ERROR'));
      const failure = new TorrentClientError('down', 503);
      qbittorrent.info.mockRejectedValue(failure);

      await expect(
        service.addMagnetToMovie(7, { magnet: MAGNET, force: false }, 'user-1'),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.TORRENT_CLIENT_REJECTED } },
      });

      expect(qbittorrent.add).not.toHaveBeenCalled();
      expectNoWrites();
    });
  });

  // Spec 087, REQ-2 REQ-3 REQ-9: before this feature a COMPLETED film never
  // demoted its delivered source on replacement (only the episode/season
  // twins did), so a replacement's torrent would complete and the arbiter
  // would declare the new source superseded — the film stalled in
  // DOWNLOADING forever with nothing failing anywhere. These cases assert
  // the demotion now happens, in the right order relative to qBittorrent's
  // add(), and that the confirmation guard also fires for a film whose
  // *source* is delivered even when the stored status itself is not
  // COMPLETED (069 can demote a title to MISSING while an old source
  // survives).
  describe('addMagnetToMovie (delivered source replacement, 087-force-replacement-arbitration)', () => {
    function expectI18nKey(
      promise: Promise<unknown>,
      key: string,
    ): Promise<void> {
      return promise.then(
        () => {
          throw new Error('expected the call to reject');
        },
        (error) => {
          expect(error).toBeInstanceOf(HttpException);
          const response = (error as HttpException).getResponse() as {
            i18n?: { key: string };
          };
          expect(response.i18n?.key).toBe(key);
        },
      );
    }

    const COMPLETED_FILM = {
      id: 7,
      title: 'Transformers',
      status: 'COMPLETED',
      filePath: '/media/movies/transformers.mkv',
      isShort: false,
      mediaSources: [{ id: 99 }],
    };

    it('demotes the delivered source and leaves Movie.filePath untouched when force:true', async () => {
      prisma.movie.findFirst.mockResolvedValue(COMPLETED_FILM);
      prisma.mediaSource.findUnique.mockResolvedValue(null);
      qbittorrent.add.mockResolvedValue('/media/downloads/new');
      prisma.mediaSource.create.mockResolvedValue({ id: 101 });
      prisma.movie.update.mockResolvedValue({
        id: 7,
        status: 'DOWNLOADING',
        filePath: COMPLETED_FILM.filePath,
      });
      // 088-acquisition-path-unification: the service's own final read is
      // now always findUniqueOrThrow, not the update()'s own return value.
      prisma.movie.findUniqueOrThrow.mockResolvedValue({
        id: 7,
        status: 'DOWNLOADING',
        filePath: COMPLETED_FILM.filePath,
      });

      const result = await service.addMagnetToMovie(
        7,
        { magnet: MAGNET, force: true },
        'user-1',
      );

      expect(downloads.demoteDeliveredSources).toHaveBeenCalledWith(
        { movieId: 7 },
        expect.any(String),
      );
      expect(qbittorrent.add.mock.invocationCallOrder[0]).toBeLessThan(
        downloads.demoteDeliveredSources.mock.invocationCallOrder[0],
      );
      expect(
        downloads.demoteDeliveredSources.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.mediaSource.create.mock.invocationCallOrder[0]);
      expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(7);
      expect((result as { filePath: string }).filePath).toBe(
        COMPLETED_FILM.filePath,
      );
    });

    it('throws MOVIE_ALREADY_COMPLETED without force', async () => {
      prisma.movie.findFirst.mockResolvedValue(COMPLETED_FILM);
      prisma.mediaSource.findUnique.mockResolvedValue(null);

      await expectI18nKey(
        service.addMagnetToMovie(7, { magnet: MAGNET, force: false }, 'user-1'),
        ERROR_KEYS.MOVIE_ALREADY_COMPLETED,
      );

      expect(qbittorrent.add).not.toHaveBeenCalled();
      expect(downloads.demoteDeliveredSources).not.toHaveBeenCalled();
    });

    it('throws MOVIE_ALREADY_COMPLETED for a MISSING film whose delivered source survived (REQ-2)', async () => {
      prisma.movie.findFirst.mockResolvedValue({
        ...COMPLETED_FILM,
        status: 'MISSING',
        filePath: null,
      });
      prisma.mediaSource.findUnique.mockResolvedValue(null);
      downloads.hasDeliveredSource.mockResolvedValue(true);

      await expectI18nKey(
        service.addMagnetToMovie(7, { magnet: MAGNET, force: false }, 'user-1'),
        ERROR_KEYS.MOVIE_ALREADY_COMPLETED,
      );

      expect(downloads.hasDeliveredSource).toHaveBeenCalledWith({ movieId: 7 });
      expect(qbittorrent.add).not.toHaveBeenCalled();
    });

    // Spec 089, REQ-16 AC-22
    it.each([
      [
        'filePath',
        {
          filePath: '/media/movies/transformers.mkv',
          mediaServerPresentAt: null,
        },
      ],
      [
        'mediaServerPresentAt',
        { filePath: null, mediaServerPresentAt: new Date() },
      ],
    ])(
      'refuses a possessed film reading ENCODING without force (%s)',
      async (_label, possession) => {
        prisma.movie.findFirst.mockResolvedValue({
          ...COMPLETED_FILM,
          ...possession,
          status: 'ENCODING',
        });
        prisma.mediaSource.findUnique.mockResolvedValue(null);
        downloads.hasDeliveredSource.mockResolvedValue(false);

        await expectI18nKey(
          service.addMagnetToMovie(
            7,
            { magnet: MAGNET, force: false },
            'user-1',
          ),
          ERROR_KEYS.MOVIE_ALREADY_COMPLETED,
        );

        expect(qbittorrent.add).not.toHaveBeenCalled();
      },
    );

    it('leaves the delivered source untouched when qBittorrent rejects the add (AC-9)', async () => {
      prisma.movie.findFirst.mockResolvedValue(COMPLETED_FILM);
      prisma.mediaSource.findUnique.mockResolvedValue(null);
      const failure = new TorrentClientError('down', 503);
      qbittorrent.add.mockRejectedValue(failure);

      await expect(
        service.addMagnetToMovie(7, { magnet: MAGNET, force: true }, 'user-1'),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.TORRENT_CLIENT_REJECTED } },
      });

      expect(downloads.demoteDeliveredSources).not.toHaveBeenCalled();
      expect(prisma.mediaSource.create).not.toHaveBeenCalled();
      expect(prisma.mediaSource.update).not.toHaveBeenCalled();
    });
  });

  // 075-movie-refresh-sweep: these cases exist because two regressions here
  // are silent. A registration that gained a TMDB request would multiply the
  // shared key's budget across every add with no error anywhere; and a
  // refreshCatalog that evaluates the closure outside its try (or writes
  // catalogClosedAt on failure) would close or reopen films on a TMDB outage,
  // so the sweep either stops refreshing them forever or never stops.
  describe('release windows (075-movie-refresh-sweep)', () => {
    const windows = {
      earliest: '2021-09-03',
      theatrical: '2021-09-03',
      digital: '2021-11-16',
      physical: null,
    };

    function detail(status: string | null) {
      return {
        id: 42,
        title: 'Dune',
        releaseDate: '2021-10-21',
        posterPath: null,
        originalLanguage: 'en',
        overview: 'Sand.',
        runtime: 155,
        genreIds: [35],
        status,
      };
    }

    beforeEach(() => {
      (tmdb as Record<string, jest.Mock>).movieReleaseDates = jest.fn();
      prisma.movie.findUnique.mockResolvedValue(null);
      prisma.movie.create.mockResolvedValue({
        id: 9,
        tmdbId: 42,
        title: 'Dune',
      });
      prisma.userMovie.upsert.mockResolvedValue({
        userId: 'user-1',
        movieId: 9,
      });
      prisma.movie.update.mockResolvedValue({});
      const pipelineSet = jest.fn().mockReturnThis();
      const pipelineExec = jest.fn().mockResolvedValue([[null, 'OK']]);
      redis.pipeline.mockReturnValue({ set: pipelineSet, exec: pipelineExec });
    });

    const releaseDates = () =>
      (tmdb as Record<string, jest.Mock>).movieReleaseDates;

    it('makes no TMDB request for a warm-cache registration', async () => {
      redis.get.mockResolvedValue(
        JSON.stringify({
          id: 42,
          title: 'Dune',
          releaseDate: '2021-10-21',
          posterUrl: null,
          originalLanguage: 'en',
          overview: 'Sand.',
          type: MEDIA_TYPE.MOVIE,
          runtime: 155,
          genreIds: [35],
          earliestReleaseDate: '2021-09-03',
        }),
      );

      await service.register(42, 'user-1');

      expect(tmdb.details).not.toHaveBeenCalled();
      expect(releaseDates()).not.toHaveBeenCalled();
      expect(
        prisma.movie.create.mock.calls[0][0].data.catalogClosedAt,
      ).toBeUndefined();
    });

    it('fetches release dates exactly once on a cold cache and writes the typed dates and status', async () => {
      redis.get.mockResolvedValue(
        JSON.stringify({
          id: 42,
          title: 'Dune',
          releaseDate: '2021-10-21',
          posterUrl: null,
          originalLanguage: 'en',
          overview: 'Sand.',
          type: MEDIA_TYPE.MOVIE,
        }),
      );
      tmdb.details.mockResolvedValue(detail('Released'));
      releaseDates().mockResolvedValue(windows);

      await service.register(42, 'user-1');

      expect(releaseDates()).toHaveBeenCalledTimes(1);
      expect(tmdb.details).toHaveBeenCalledTimes(1);
      const data = prisma.movie.create.mock.calls[0][0].data;
      expect(data.theatricalReleaseDate).toEqual(new Date('2021-09-03'));
      expect(data.digitalReleaseDate).toEqual(new Date('2021-11-16'));
      expect(data.physicalReleaseDate).toBeUndefined();
      expect(data.tmdbStatus).toBe('Released');
      expect(data.catalogClosedAt).toBeUndefined();
    });

    describe('refreshCatalog', () => {
      it.each([
        [
          'details rejects',
          () => tmdb.details.mockRejectedValue(new Error('down')),
        ],
        [
          'movieReleaseDates rejects',
          () => {
            tmdb.details.mockResolvedValue(detail('Released'));
            releaseDates().mockRejectedValue(new Error('down'));
          },
        ],
      ])('returns FAILED and never writes when %s', async (_label, arrange) => {
        arrange();

        const outcome = await service.refreshCatalog(9, 42);

        expect(outcome).toBe('FAILED');
        expect(prisma.movie.update).not.toHaveBeenCalled();
      });

      it('writes a closure timestamp when every date is over a year old', async () => {
        tmdb.details.mockResolvedValue(detail('Released'));
        releaseDates().mockResolvedValue({
          earliest: '2001-01-01',
          theatrical: '2001-01-01',
          digital: null,
          physical: null,
        });

        await service.refreshCatalog(9, 42);

        const data = prisma.movie.update.mock.calls[0][0].data;
        expect(data.catalogClosedAt).toBeInstanceOf(Date);
      });

      it('writes null when a date is still in the future', async () => {
        const future = new Date(Date.now() + 30 * 86400000)
          .toISOString()
          .slice(0, 10);
        tmdb.details.mockResolvedValue(detail('Post Production'));
        releaseDates().mockResolvedValue({
          earliest: '2001-01-01',
          theatrical: '2001-01-01',
          digital: future,
          physical: null,
        });

        await service.refreshCatalog(9, 42);

        const data = prisma.movie.update.mock.calls[0][0].data;
        expect(data.catalogClosedAt).toBeNull();
        expect(data.digitalReleaseDate).toEqual(new Date(future));
        expect(data.tmdbStatus).toBe('Post Production');
      });
    });
  });

  // Spec 176, REQ-1 REQ-2 REQ-3 NFR-4
  describe('setAutoAcquireFor', () => {
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    beforeEach(() => {
      prisma.userMovie.updateMany.mockResolvedValue({ count: 1 });
      prisma.userMovie.count.mockResolvedValue(0);
    });

    it('schedules a search when the switch goes from off to on', async () => {
      await service.setAutoAcquireFor('u1', 36, true);
      await settle();

      expect(prisma.userMovie.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', movieId: 36, autoAcquire: false },
        data: { autoAcquire: true },
      });
      expect(autoAcquireQueue.schedule).toHaveBeenCalledWith('movie', 36);
    });

    it('does nothing when the switch already had that value', async () => {
      prisma.userMovie.updateMany.mockResolvedValue({ count: 0 });

      await service.setAutoAcquireFor('u1', 36, true);
      await service.setAutoAcquireFor('u1', 36, false);
      await settle();

      expect(autoAcquireQueue.schedule).not.toHaveBeenCalled();
      expect(autoAcquireQueue.cancel).not.toHaveBeenCalled();
    });

    it('cancels when no other owner has it on', async () => {
      await service.setAutoAcquireFor('u1', 36, false);
      await settle();

      expect(prisma.userMovie.count).toHaveBeenCalledWith({
        where: { movieId: 36, autoAcquire: true },
      });
      expect(autoAcquireQueue.cancel).toHaveBeenCalledWith('movie', 36);
    });

    it('keeps the search when another owner still has it on', async () => {
      prisma.userMovie.count.mockResolvedValue(1);

      await service.setAutoAcquireFor('u1', 36, false);
      await settle();

      expect(autoAcquireQueue.cancel).not.toHaveBeenCalled();
    });

    it('returns the saved value when the queue never settles', async () => {
      autoAcquireQueue.schedule.mockReturnValue(new Promise(() => undefined));

      await expect(service.setAutoAcquireFor('u1', 36, true)).resolves.toBe(
        true,
      );
    });

    it('returns the saved value and logs when the queue rejects', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      autoAcquireQueue.schedule.mockRejectedValue(new Error('redis down'));

      await expect(service.setAutoAcquireFor('u1', 36, true)).resolves.toBe(
        true,
      );
      await settle();

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('redis down'));
      warn.mockRestore();
    });
  });
});
