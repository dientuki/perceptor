import { hasPossession } from '@/pipeline-status/pipeline-status';
import { Injectable, Logger } from '@nestjs/common';
import { AutoAcquireQueueService } from '@/auto-acquire/auto-acquire-queue.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { PrismaService } from '@/prisma/prisma.service';
import { CreateMovieDto } from './dto/create-movie.dto';
import { UpdateMovieDto } from './dto/update-movie.dto';
import { RedisService } from '@/redis/redis.service';
import { MediaSearchResult, MovieDetail } from '@/clients/types';
import { MediaSearchResult as MediaSearchResultEntity } from '@/media/entities/media-search-result.entity';
import { TmdbClient, posterUrl } from '@/clients/tmdb/client';
import { TmdbMovie } from '@/clients/tmdb/types';
import { MEDIA_TYPE } from '@/types/media';
import {
  ContentKind as PrismaContentKind,
  GrainMode as PrismaGrainMode,
  Prisma,
} from '@prisma/client';
import { isReleaseWindowClosed } from './release-window';
import { classifyContentKind } from '@/media/content-kind';
import { QbittorrentClient, TorrentCategory } from '@/clients/torrent/client';
import { parseMagnet } from '@/clients/torrent/magnet';
import { sanitizeTag } from '@/clients/torrent/tags';
import { resolveInfoHash } from '@/clients/indexer/resolve-info-hash';
import { SourceKind } from '@prisma/client';
import { MediaTypeService } from '@/media/media-type.interface';
import { LibraryPossession } from '@/media/entities/library-possession.enum';
import {
  LIBRARY_ORDER,
  clampPage,
  clampPageSize,
  possessionWhere,
  totalPages,
} from '@/media/library-page';
import { MediaRef } from '@/media/entities/media-ref.entity';
import { MediaServerReconcileService } from '@/media-server/media-server-reconcile.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { DownloadsService } from '@/downloads/downloads.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { ImdbIdsService } from '@/imdb-ids/imdb-ids.service';
import { AttachSourceService } from '@/acquisition/attach-source.service';
import { AttachTarget } from '@/acquisition/attach-target';
import { CatalogSearchService } from '@/media/catalog-search.service';
import {
  CatalogDescriptor,
  RegisteredCatalogRow,
} from '@/media/catalog-descriptor';
import {
  RefreshCatalogOutcome,
  TitleRefresh,
} from '@/media/entities/title-refresh.entity';

const TMDB_CACHE_TTL_SECONDS = 60 * 60 * 24;

// TTL of the refresh claim key; the `finally` in refresh() deletes it on
// every exit path, this only bounds a process dying mid-refresh.
const REFRESH_CLAIM_TTL_SECONDS = 60 * 2;

// Spec 088, REQ-1 REQ-10
type MovieAttachTarget = {
  id: number;
  title: string;
  isShort: boolean;
  status: string;
  filePath: string | null;
  mediaServerPresentAt: Date | null;
};

// Spec 056, NFR-3
const SHORT_MAX_RUNTIME_MINUTES = 40;

// Spec 056, REQ-5
function isShortRuntime(runtime: number | null | undefined): boolean {
  return (
    typeof runtime === 'number' &&
    runtime > 0 &&
    runtime < SHORT_MAX_RUNTIME_MINUTES
  );
}

// Spec 057, REQ-2
const ANIMATION_GENRE_ID = 16;

@Injectable()
export class MoviesService implements MediaTypeService {
  private readonly logger = new Logger(MoviesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly tmdb: TmdbClient,
    private readonly qbittorrent: QbittorrentClient,
    private readonly mediaServerReconcile: MediaServerReconcileService,
    private readonly mediaCapabilities: MediaCapabilitiesService,
    private readonly downloadsService: DownloadsService,
    private readonly titleStatus: TitleStatusService,
    private readonly attachSource: AttachSourceService,
    private readonly catalogSearch: CatalogSearchService,
    private readonly imdbIds: ImdbIdsService,
    private readonly autoAcquireQueue: AutoAcquireQueueService,
  ) {}

  async create(createMovieDto: CreateMovieDto) {
    return this.prisma.movie.create({
      data: createMovieDto,
    });
  }

  // The library belongs to the user: only returns films this userId has
  // registered, filtered through the user_movies join. findOneFromDb() is
  // scoped the same way — movie(id) only resolves against the caller's own
  // library.
  async findAll(userId: string, isShort?: boolean) {
    const movies = await this.prisma.movie.findMany({
      where: {
        users: { some: { userId } },
        ...(isShort === undefined ? {} : { isShort }),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        mediaSources: true,
        processJobs: true,
      },
    });
    return movies.map((movie) => this.withDerivedStatus(movie));
  }

  // Spec 117, REQ-8 REQ-11
  async findPage(
    userId: string,
    isShort: boolean | undefined,
    possession: LibraryPossession,
    page: number,
    pageSize: number,
  ) {
    const where = {
      users: { some: { userId } },
      ...(isShort === undefined ? {} : { isShort }),
      ...possessionWhere(possession),
    };
    const size = clampPageSize(pageSize);
    const totalCount = await this.prisma.movie.count({ where });
    const pages = totalPages(totalCount, size);
    const current = clampPage(page, pages);
    const movies = await this.prisma.movie.findMany({
      where,
      orderBy: LIBRARY_ORDER,
      skip: (current - 1) * size,
      take: size,
    });
    return {
      items: movies.map((movie) => this.withDerivedStatus(movie)),
      totalCount,
      page: current,
      pageSize: size,
      totalPages: pages,
    };
  }

  async findReleasedBetween(userId: string, from: Date, toExclusive: Date) {
    const movies = await this.prisma.movie.findMany({
      where: {
        users: { some: { userId } },
        // Spec 093, REQ-6
        OR: [
          { releaseDate: { gte: from, lt: toExclusive } },
          { theatricalReleaseDate: { gte: from, lt: toExclusive } },
          { digitalReleaseDate: { gte: from, lt: toExclusive } },
          { physicalReleaseDate: { gte: from, lt: toExclusive } },
        ],
      },
      include: {
        mediaSources: true,
        processJobs: true,
      },
    });
    return movies.map((movie) => this.withDerivedStatus(movie));
  }

  // Same ownership clause as attachTorrentSource: returns the film only when
  // the caller is linked to it via user_movies. Returns null both when the
  // id does not exist and when it exists but belongs to someone else — the
  // two are deliberately indistinguishable from here on (see spec.md § Errors).
  async findOneFromDb(id: number, userId: string) {
    const movie = await this.prisma.movie.findFirst({
      where: { id, users: { some: { userId } } },
      include: {
        mediaSources: true,
        processJobs: true,
      },
    });
    return movie ? this.withDerivedStatus(movie) : null;
  }

  // Spec 089, REQ-6
  private withDerivedStatus<
    T extends { status: import('@prisma/client').MediaStatus },
  >(movie: T): Omit<T, 'status'> & { status: string } {
    return {
      ...movie,
      status: movie.status,
    };
  }

  async update(id: number, updateMovieDto: UpdateMovieDto) {
    const existing = await this.prisma.movie.findUnique({ where: { id } });
    if (!existing) throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id });

    return this.prisma.movie.update({
      where: { id },
      data: updateMovieDto,
    });
  }

  // Spec 005, REQ-3
  async register(tmdbId: number, userId: string): Promise<MediaRef> {
    const existing = await this.prisma.movie.findUnique({ where: { tmdbId } });
    if (existing) return this.joinRegisteredMovie(existing.id, tmdbId, userId);

    const cached = await this.getCachedMovie(tmdbId);
    // 057-content-kind-classification: the single shared top-up — one
    // `tmdb.details()` call, at most, feeds both derivations below, so a
    // cold registration never pays for two (plan.md § Risks).
    const { topped, imdbId, detailsRead } =
      await this.topUpCatalogFacts(cached);
    const isShort = await this.deriveIsShort(topped);
    const contentKind = await this.deriveContentKind(topped);

    let movie: { id: number };
    try {
      movie = await this.prisma.movie.create({
        data: {
          tmdbId: cached.id,
          title: cached.title,
          overview: cached.overview,
          posterUrl: cached.posterUrl ?? undefined,
          releaseDate:
            topped.earliestReleaseDate || cached.releaseDate
              ? new Date((topped.earliestReleaseDate || cached.releaseDate)!)
              : undefined,
          originalLanguage: cached.originalLanguage,
          // 075: typed days and TMDB status, only from what the top-up already
          // fetched; undefined leaves NULL for the sweep. Never catalogClosedAt.
          theatricalReleaseDate: topped.theatricalReleaseDate
            ? new Date(topped.theatricalReleaseDate)
            : undefined,
          digitalReleaseDate: topped.digitalReleaseDate
            ? new Date(topped.digitalReleaseDate)
            : undefined,
          physicalReleaseDate: topped.physicalReleaseDate
            ? new Date(topped.physicalReleaseDate)
            : undefined,
          tmdbStatus: topped.tmdbStatus || undefined,
          // Spec 121, REQ-11
          ...(detailsRead ? { imdbId, imdbIdCheckedAt: new Date() } : {}),
          isShort,
          contentKind,
        },
      });
    } catch (error) {
      // Spec 109, NFR-4
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      const raced = await this.prisma.movie.findUnique({ where: { tmdbId } });
      if (!raced) throw error;
      // Spec 121, REQ-11
      if (raced.imdbIdCheckedAt === null) this.resolveImdbIdDetached(raced.id);
      return this.joinRegisteredMovie(raced.id, tmdbId, userId);
    }

    // Spec 121, REQ-11
    if (!detailsRead) this.resolveImdbIdDetached(movie.id);

    return this.joinRegisteredMovie(movie.id, tmdbId, userId);
  }

  private resolveImdbIdDetached(movieId: number): void {
    this.imdbIds.resolve('movie', movieId).catch((err: unknown) => {
      console.error(`IMDb id lookup failed for movie ${movieId}:`, err);
    });
  }

  private async joinRegisteredMovie(
    movieId: number,
    tmdbId: number,
    userId: string,
  ): Promise<MediaRef> {
    // Spec 048, REQ-6
    await this.linkUserToMovie(userId, movieId);
    // Spec 034, NFR-3
    await this.mediaServerReconcile.reconcileMovie(movieId, tmdbId);
    return { id: movieId, type: MEDIA_TYPE.MOVIE };
  }

  // Spec 039, REQ-9
  async findAudioMandatoryFor(
    userId: string,
    movieId: number,
  ): Promise<boolean> {
    const row = await this.prisma.userMovie.findUnique({
      where: { userId_movieId: { userId, movieId } },
    });
    return row?.audioMandatory ?? false;
  }

  // Single-column update on a row addressed by its full primary key — the
  // caller (movies.resolver.ts) already ran findOneFromDb's ownership check,
  // so this row is guaranteed to exist and `update` (not `upsert`) is safe.
  async setAudioMandatoryFor(
    userId: string,
    movieId: number,
    mandatory: boolean,
  ): Promise<boolean> {
    await this.prisma.userMovie.update({
      where: { userId_movieId: { userId, movieId } },
      data: { audioMandatory: mandatory },
    });
    return mandatory;
  }

  // Spec 137, REQ-5
  async findAllowMissingOriginalAudioFor(
    userId: string,
    movieId: number,
  ): Promise<boolean> {
    const row = await this.prisma.userMovie.findUnique({
      where: { userId_movieId: { userId, movieId } },
    });
    return row?.allowMissingOriginalAudio ?? false;
  }

  // Spec 137, REQ-5
  async setAllowMissingOriginalAudioFor(
    userId: string,
    movieId: number,
    allow: boolean,
  ): Promise<boolean> {
    await this.prisma.userMovie.update({
      where: { userId_movieId: { userId, movieId } },
      data: { allowMissingOriginalAudio: allow },
    });
    return allow;
  }

  // Spec 109, REQ-15
  async findAutoAcquireFor(userId: string, movieId: number): Promise<boolean> {
    const row = await this.prisma.userMovie.findUnique({
      where: { userId_movieId: { userId, movieId } },
    });
    return row?.autoAcquire ?? false;
  }

  // Spec 109, REQ-15
  async setAutoAcquireFor(
    userId: string,
    movieId: number,
    autoAcquire: boolean,
  ): Promise<boolean> {
    const { count } = await this.prisma.userMovie.updateMany({
      where: { userId, movieId, autoAcquire: !autoAcquire },
      data: { autoAcquire },
    });

    // Spec 176, REQ-2 NFR-4
    if (count > 0) {
      void this.syncAutoSearch(movieId, autoAcquire).catch((err) => {
        this.logger.warn(
          `Could not update the pending search of movie ${movieId}: ${String(err)}`,
        );
      });
    }
    return autoAcquire;
  }

  // Spec 176, REQ-1 REQ-3
  private async syncAutoSearch(
    movieId: number,
    autoAcquire: boolean,
  ): Promise<void> {
    if (autoAcquire) {
      await this.autoAcquireQueue.schedule('movie', movieId);
      return;
    }

    const stillOn = await this.prisma.userMovie.count({
      where: { movieId, autoAcquire: true },
    });
    if (stillOn === 0) await this.autoAcquireQueue.cancel('movie', movieId);
  }

  // 067-title-removal: how many OTHER users hold this film. Advisory for the
  // confirmation dialog and the same count remove() branches on.
  async otherOwnersFor(userId: string, movieId: number): Promise<number> {
    return this.prisma.userMovie.count({
      where: { movieId, userId: { not: userId } },
    });
  }

  // Spec 067, NFR-2; Spec 067, NFR-5
  async remove(
    id: number,
    userId: string,
  ): Promise<{ deleted: boolean; remainingOwners: number }> {
    const movie = await this.findOneFromDb(id, userId);
    if (!movie) throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id });

    const others = await this.otherOwnersFor(userId, id);
    if (others > 0) {
      await this.prisma.userMovie.delete({
        where: { userId_movieId: { userId, movieId: id } },
      });
      return { deleted: false, remainingOwners: others };
    }

    await this.downloadsService.unwindSourcesForTitle({ movieId: id });
    await this.prisma.movie.delete({ where: { id } });
    return { deleted: true, remainingOwners: 0 };
  }

  // 069-title-refresh: re-reads the catalog facts from TMDB and re-checks the
  // media server for one owned film. Everything that can throw (ownership,
  // the claim) throws before any external call. A TMDB failure is reported as
  // catalog FAILED with the row untouched, never thrown. Only title, overview,
  // posterUrl, releaseDate and originalLanguage are written: isShort and
  // contentKind are user-correctable and never touched here.
  async refresh(id: number, userId: string): Promise<TitleRefresh> {
    const movie = await this.findOneFromDb(id, userId);
    if (!movie) throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id });

    const claimKey = `movie:refresh:${movie.tmdbId}`;
    const claimed = await this.redis.set(
      claimKey,
      '1',
      'EX',
      REFRESH_CLAIM_TTL_SECONDS,
      'NX',
    );
    if (claimed !== 'OK') {
      throw i18nError.conflict(ERROR_KEYS.MEDIA_REFRESH_IN_PROGRESS);
    }

    try {
      const catalog = await this.refreshCatalog(id, movie.tmdbId);
      const sync = await this.mediaServerReconcile.syncMovie(id, movie.tmdbId);
      return {
        catalog,
        mediaServer: sync.outcome,
        promoted: sync.promoted,
        demoted: sync.demoted,
      };
    } finally {
      await this.redis.del(claimKey);
    }
  }

  async refreshCatalog(
    id: number,
    tmdbId: number,
  ): Promise<RefreshCatalogOutcome> {
    try {
      const now = new Date();
      const detail = (await this.tmdb.details(
        MEDIA_TYPE.MOVIE,
        tmdbId,
      )) as MovieDetail;
      const windows = await this.tmdb.movieReleaseDates(tmdbId);
      const earliestReleaseDate = windows.earliest;
      const releaseDate = earliestReleaseDate || detail.releaseDate || null;

      const entry: MediaSearchResult = {
        id: detail.id,
        title: detail.title,
        releaseDate: detail.releaseDate || null,
        posterUrl: posterUrl(detail.posterPath),
        originalLanguage: detail.originalLanguage,
        overview: detail.overview,
        type: MEDIA_TYPE.MOVIE,
        runtime: detail.runtime ?? null,
        genreIds: detail.genreIds ?? [],
        earliestReleaseDate,
      };

      await this.prisma.movie.update({
        where: { id },
        data: {
          title: entry.title,
          overview: entry.overview,
          posterUrl: entry.posterUrl ?? undefined,
          releaseDate: releaseDate ? new Date(releaseDate) : undefined,
          originalLanguage: entry.originalLanguage,
          theatricalReleaseDate: windows.theatrical
            ? new Date(windows.theatrical)
            : undefined,
          digitalReleaseDate: windows.digital
            ? new Date(windows.digital)
            : undefined,
          physicalReleaseDate: windows.physical
            ? new Date(windows.physical)
            : undefined,
          tmdbStatus: detail.status || undefined,
          // Spec 121, REQ-11
          imdbId: detail.imdbId,
          imdbIdCheckedAt: now,
          catalogClosedAt: isReleaseWindowClosed({
            earliestReleaseDate: earliestReleaseDate || null,
            theatricalReleaseDate: windows.theatrical,
            digitalReleaseDate: windows.digital,
            physicalReleaseDate: windows.physical,
            status: detail.status || null,
            now,
          })
            ? now
            : null,
        },
      });
      void this.cacheMovies([entry]);
      return RefreshCatalogOutcome.DONE;
    } catch (err) {
      console.error(`Catalog refresh failed for movie ${id}:`, err);
      return RefreshCatalogOutcome.FAILED;
    }
  }

  // Spec 048, REQ-6; Spec 048, REQ-1
  async setShort(id: number, userId: string, isShort: boolean) {
    const movie = await this.findOneFromDb(id, userId);
    if (!movie) throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id });

    const updated = await this.prisma.movie.update({
      where: { id },
      data: { isShort },
      include: {
        mediaSources: true,
        processJobs: true,
      },
    });
    return this.withDerivedStatus(updated);
  }

  // Spec 057, REQ-8; Spec 057, REQ-1
  async setContentKind(
    id: number,
    userId: string,
    contentKind: PrismaContentKind,
  ) {
    const movie = await this.findOneFromDb(id, userId);
    if (!movie) throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id });

    const updated = await this.prisma.movie.update({
      where: { id },
      data: { contentKind },
      include: {
        mediaSources: true,
        processJobs: true,
      },
    });
    return this.withDerivedStatus(updated);
  }

  // Spec 092, REQ-3
  async setGrainMode(id: number, userId: string, grainMode: PrismaGrainMode) {
    const movie = await this.findOneFromDb(id, userId);
    if (!movie) throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id });

    const updated = await this.prisma.movie.update({
      where: { id },
      data: { grainMode },
      include: {
        mediaSources: true,
        processJobs: true,
      },
    });
    return this.withDerivedStatus(updated);
  }

  // Spec 177, REQ-11
  async setSkipEncode(id: number, userId: string, skipEncode: boolean) {
    const movie = await this.findOneFromDb(id, userId);
    if (!movie) throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id });

    const updated = await this.prisma.movie.update({
      where: { id },
      data: { skipEncode },
      include: {
        mediaSources: true,
        processJobs: true,
      },
    });
    return this.withDerivedStatus(updated);
  }

  // Spec 005, T004
  private async linkUserToMovie(
    userId: string,
    movieId: number,
  ): Promise<void> {
    await this.prisma.userMovie.upsert({
      where: { userId_movieId: { userId, movieId } },
      update: {},
      create: { userId, movieId },
    });
  }

  private async getCachedMovie(tmdbId: number): Promise<MediaSearchResult> {
    const raw = await this.redis.get(
      this.catalogSearch.cacheKey('movie', tmdbId),
    );
    if (raw) return JSON.parse(raw) as MediaSearchResult;

    const fetched = await this.fetchMovieFromTMDB(tmdbId);
    // Spec 056, REQ-6
    void this.cacheMovies([fetched]);
    return fetched;
  }

  // Spec 005, REQ-2
  private async fetchMovieFromTMDB(tmdbId: number): Promise<MediaSearchResult> {
    let detail: MovieDetail;
    try {
      detail = (await this.tmdb.details(
        MEDIA_TYPE.MOVIE,
        tmdbId,
      )) as MovieDetail;
    } catch {
      throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_IN_CATALOG);
    }

    return {
      id: detail.id,
      title: detail.title,
      releaseDate: detail.releaseDate || null,
      posterUrl: posterUrl(detail.posterPath),
      originalLanguage: detail.originalLanguage,
      overview: detail.overview,
      type: MEDIA_TYPE.MOVIE,
      runtime: detail.runtime ?? null,
    };
  }

  // Spec 057, NFR-2
  private async topUpCatalogFacts(cached: MediaSearchResult): Promise<{
    topped: MediaSearchResult;
    imdbId: string | null;
    detailsRead: boolean;
  }> {
    let imdbId: string | null = null;
    let detailsRead = false;
    const needsDetails =
      typeof cached.runtime !== 'number' || !Array.isArray(cached.genreIds);
    const needsRelease = cached.earliestReleaseDate === undefined;
    if (!needsDetails && !needsRelease)
      return { topped: cached, imdbId, detailsRead };

    let topped = cached;
    if (needsDetails) {
      try {
        const detail = (await this.tmdb.details(
          MEDIA_TYPE.MOVIE,
          cached.id,
        )) as MovieDetail;
        topped = {
          ...topped,
          runtime: detail.runtime ?? null,
          genreIds: detail.genreIds ?? [],
          tmdbStatus: detail.status || null,
        };
        imdbId = detail.imdbId ?? null;
        detailsRead = true;
      } catch {}
    }
    if (needsRelease) {
      try {
        const windows = await this.tmdb.movieReleaseDates(cached.id);
        topped = {
          ...topped,
          earliestReleaseDate: windows.earliest,
          theatricalReleaseDate: windows.theatrical,
          digitalReleaseDate: windows.digital,
          physicalReleaseDate: windows.physical,
        };
      } catch {}
    }
    if (topped !== cached) void this.cacheMovies([topped]);
    return { topped, imdbId, detailsRead };
  }

  // Spec 056, REQ-4 REQ-7 REQ-8
  private async deriveIsShort(topped: MediaSearchResult): Promise<boolean> {
    if (!(await this.mediaCapabilities.isShortsEnabled())) return false;
    return isShortRuntime(topped.runtime);
  }

  // Spec 057, REQ-2 REQ-3 REQ-4 REQ-5 NFR-2
  private async deriveContentKind(
    topped: MediaSearchResult,
  ): Promise<PrismaContentKind> {
    try {
      const isAnimated = (topped.genreIds ?? []).includes(ANIMATION_GENRE_ID);
      if (!isAnimated) {
        return classifyContentKind({
          genreIds: topped.genreIds,
          keywordIds: undefined,
        });
      }

      let keywordIds = topped.keywordIds;
      if (keywordIds === undefined) {
        try {
          keywordIds = await this.tmdb.keywords(MEDIA_TYPE.MOVIE, topped.id);
          void this.cacheMovies([{ ...topped, keywordIds }]);
        } catch {
          return 'CGI';
        }
      }

      return classifyContentKind({
        genreIds: topped.genreIds,
        keywordIds,
      });
    } catch {
      return 'LIVE_ACTION';
    }
  }

  // Spec 088, REQ-6
  private buildCatalogDescriptor(): CatalogDescriptor<TmdbMovie> {
    return {
      mediaType: MEDIA_TYPE.MOVIE,
      tmdbSearchPath: 'movie',

      toSearchResult: (item: TmdbMovie): MediaSearchResult => ({
        id: item.id,
        title: item.title,
        releaseDate: item.release_date || null,
        posterUrl: posterUrl(item.poster_path),
        originalLanguage: item.original_language,
        overview: item.overview,
        type: MEDIA_TYPE.MOVIE,
        genreIds: item.genre_ids,
      }),

      findRegistered: async (
        prisma,
        tmdbIds,
        userId,
      ): Promise<RegisteredCatalogRow[]> => {
        const movies = await prisma.movie.findMany({
          where: { tmdbId: { in: tmdbIds } },
          select: {
            id: true,
            tmdbId: true,
            isShort: true,
            users: { where: { userId }, select: { userId: true } },
          },
        });

        return movies.map((movie) => ({
          id: movie.id,
          tmdbId: movie.tmdbId,
          inLibrary: movie.users.length > 0,
          isShort: movie.isShort,
        }));
      },
    };
  }

  async search(
    query: string,
    userId: string,
  ): Promise<MediaSearchResultEntity[]> {
    return this.catalogSearch.search(
      this.buildCatalogDescriptor(),
      query,
      userId,
    );
  }

  async cacheAndEnrich(
    results: MediaSearchResult[],
    userId: string,
  ): Promise<MediaSearchResultEntity[]> {
    return this.catalogSearch.cacheAndEnrich(
      this.buildCatalogDescriptor(),
      results,
      userId,
    );
  }

  async addTorrentToMovie(
    movieId: number,
    input: {
      infoHash: string | null;
      urls: string[];
      releaseTitle: string | null;
      force: boolean;
    },
    userId: string,
  ) {
    // The indexer no longer guarantees an infoHash at search time
    // (037-indexer-result-loss) — resolve it here, once, for the one
    // release the user chose, before anything reaches AttachSourceService.
    const infoHash = input.infoHash ?? (await resolveInfoHash(input.urls));

    return this.attachTorrentSource(
      movieId,
      { kind: 'TORRENT_SEARCH', ...input, infoHash },
      userId,
    );
  }

  async addMagnetToMovie(
    movieId: number,
    input: { magnet: string; force: boolean },
    userId: string,
  ) {
    // Spec 018, T010
    const parsed = parseMagnet(input.magnet);

    return this.attachTorrentSource(
      movieId,
      {
        kind: 'TORRENT_FILE',
        infoHash: parsed.infoHash,
        urls: [input.magnet],
        releaseTitle: parsed.displayName,
        force: input.force,
      },
      userId,
    );
  }

  // Spec 088, REQ-1 REQ-10; Spec 087, REQ-2
  private buildAttachTarget(movieId: number): AttachTarget<MovieAttachTarget> {
    return {
      column: 'movieId',

      resolve: async (userId: string): Promise<MovieAttachTarget> => {
        const movie = await this.prisma.movie.findFirst({
          where: { id: movieId, users: { some: { userId } } },
        });
        if (!movie)
          throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id: movieId });
        return movie;
      },

      refuse: async (
        target: MovieAttachTarget,
        force: boolean,
      ): Promise<void> => {
        // Spec 089, REQ-16 AC-22
        if (
          (hasPossession(target) ||
            (await this.downloadsService.hasDeliveredSource({
              movieId: target.id,
            }))) &&
          !force
        ) {
          throw i18nError.conflict(ERROR_KEYS.MOVIE_ALREADY_COMPLETED);
        }
      },

      labels: (
        target: MovieAttachTarget,
      ): { tags: string[]; category: TorrentCategory } => ({
        tags: [sanitizeTag(target.title, target.id)],
        category: target.isShort ? 'short' : 'movie',
      }),
    };
  }

  // Spec 005, REQ-6; Spec 088, REQ-1
  private async attachTorrentSource(
    movieId: number,
    input: {
      kind: SourceKind;
      infoHash: string;
      urls: string[];
      releaseTitle: string | null;
      force: boolean;
    },
    userId: string,
  ) {
    const outcome = await this.attachSource.attach(
      this.buildAttachTarget(movieId),
      input,
      userId,
    );

    if (outcome === 'ATTACHED') {
      await this.titleStatus.recomputeMovie(movieId);
    }

    return this.prisma.movie.findUniqueOrThrow({ where: { id: movieId } });
  }

  private async cacheMovies(results: MediaSearchResult[]): Promise<void> {
    if (!results.length) return;

    try {
      const pipeline = this.redis.pipeline();

      for (const movie of results) {
        pipeline.set(
          this.catalogSearch.cacheKey('movie', movie.id),
          JSON.stringify(movie),
          'EX',
          TMDB_CACHE_TTL_SECONDS,
        );
      }

      const execResults = await pipeline.exec();

      const failed = (execResults ?? []).filter(([err]) => err);
      if (failed.length) {
        console.error(
          `Error caching ${failed.length} TMDB movie(s) in Redis:`,
          failed.map(([err]) => err?.message),
        );
      }
    } catch (err) {
      console.error('Error caching TMDB results in Redis:', err);
    }
  }
}
