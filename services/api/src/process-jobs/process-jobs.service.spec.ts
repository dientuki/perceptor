import { SubtitleTranslationDriver } from '@/subtitle-translation/subtitle-translation.driver';
import { Test, TestingModule } from '@nestjs/testing';
import { ProcessJobsService } from './process-jobs.service';
import { PrismaService } from '@/prisma/prisma.service';
import { QbittorrentClient } from '@/clients/torrent/client';
import { SettingsService } from '@/settings/settings.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaServerService } from '@/media-server/media-server.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { EncodeQueueService } from '@/queue/encode-queue.service';
import { LibraryTagsService } from '@/library-tags/library-tags.service';
import { MusicConversionService } from '@/music-acquisition/music-conversion.service';
import { MusicTorrentService } from '@/music-acquisition/music-torrent.service';
import { MusicFilingService } from '@/music-acquisition/music-filing.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { MusicCleanService } from '@/music-clean/music-clean.service';
import { MusicCoverCheckService } from '@/music-acquisition/music-cover-check.service';
import { MusicAlbumGainService } from '@/music-acquisition/music-album-gain.service';
import { MusicDeviceRebuildService } from '@/music-devices/music-device-rebuild.service';
import { LibraryProbeQueueService } from '@/queue/library-probe-queue.service';
import { SubtitleProbeQueueService } from '@/queue/subtitle-probe-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { SubtitleSearchRequestService } from '@/subtitle-search/subtitle-search-request.service';
import { DownloadsService } from '@/downloads/downloads.service';
import { LanguagesService } from '@/languages/languages.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { ContentKind } from '@/media/entities/content-kind.enum';

// This suite exists because getEncodeJobDetails's Spec 011, REQ-3 merge is the only
// place that decides which audio/subtitle languages an encode is allowed to
// keep. A wrong `where` clause here — scoping to the wrong id, reading the
// wrong join, or selecting `iso2` where `iso3` belongs — drops a language a
// user asked for. The encode still completes, ffprobe still reports valid
// output, and nothing anywhere logs an error: the user only finds out while
// watching a file that is missing a track (Article IX, Spec 011, REQ-3 NFR-4).
describe('ProcessJobsService', () => {
  let service: ProcessJobsService;
  let prisma: {
    processJob: {
      findUnique: jest.Mock;
      update: jest.Mock;
      findMany: jest.Mock;
      updateMany: jest.Mock;
    };
    language: { findUnique: jest.Mock; findMany: jest.Mock };
    userMovie: { findMany: jest.Mock };
    userShow: { findMany: jest.Mock };
    movie: { update: jest.Mock };
    episode: { update: jest.Mock };
    mediaSource: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      delete: jest.Mock;
    };
    subtitleEmbed: { updateMany: jest.Mock };
    subtitleSearchAttempt: { updateMany: jest.Mock };
    subtitleSearch: { updateMany: jest.Mock; findMany: jest.Mock };
  };
  let settings: { getMap: jest.Mock };
  let mediaRoots: { resolveFromRoot: jest.Mock };
  let mediaServer: {
    notifyCreated: jest.Mock;
    resolveLibraryLayout: jest.Mock;
  };
  let torrentClient: { remove: jest.Mock };
  let mediaCapabilities: { isShortsEnabled: jest.Mock };
  let encodeQueue: { addEncode: jest.Mock; removeEncode: jest.Mock };
  let titleStatus: { recomputeMovie: jest.Mock; recomputeEpisode: jest.Mock };
  let downloads: { unwindLosingSiblings: jest.Mock };
  let subtitleSearchRequest: { requestFor: jest.Mock };
  let libraryProbeQueue: { request: jest.Mock };
  let libraryTags: { requeueAfterWorkerBoot: jest.Mock };
  let probeQueue: { addProbe: jest.Mock; removeProbe: jest.Mock };
  let languagesService: { regionalVariantIso3s: jest.Mock };
  let subtitleTranslations: { reconcileOrphans: jest.Mock };
  let musicCoverCheck: { reconcileOrphans: jest.Mock };

  beforeEach(async () => {
    prisma = {
      processJob: {
        findUnique: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      language: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      userMovie: { findMany: jest.fn() },
      userShow: { findMany: jest.fn() },
      movie: { update: jest.fn() },
      episode: { update: jest.fn() },
      mediaSource: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        delete: jest.fn(),
      },
      subtitleEmbed: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      subtitleSearchAttempt: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subtitleSearch: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    settings = {
      getMap: jest
        .fn()
        .mockResolvedValue({ path_movies: 'Movies', path_shows: 'Shows' }),
    };
    mediaRoots = {
      resolveFromRoot: jest.fn().mockResolvedValue('/library/Movies'),
    };
    mediaServer = {
      notifyCreated: jest.fn().mockResolvedValue(undefined),
      resolveLibraryLayout: jest.fn((map: Record<string, string>) =>
        MediaServerService.prototype.resolveLibraryLayout.call(null, map),
      ),
    };
    torrentClient = { remove: jest.fn().mockResolvedValue(undefined) };
    mediaCapabilities = { isShortsEnabled: jest.fn().mockResolvedValue(false) };
    encodeQueue = {
      addEncode: jest.fn().mockResolvedValue(undefined),
      removeEncode: jest.fn().mockResolvedValue(undefined),
    };
    titleStatus = {
      recomputeMovie: jest.fn().mockResolvedValue(undefined),
      recomputeEpisode: jest.fn().mockResolvedValue(undefined),
    };
    downloads = {
      unwindLosingSiblings: jest.fn().mockResolvedValue(undefined),
    };
    subtitleSearchRequest = {
      requestFor: jest.fn().mockResolvedValue(undefined),
    };
    libraryProbeQueue = { request: jest.fn().mockResolvedValue(undefined) };
    libraryTags = {
      requeueAfterWorkerBoot: jest.fn().mockResolvedValue(undefined),
    };
    probeQueue = {
      addProbe: jest.fn().mockResolvedValue(undefined),
      removeProbe: jest.fn().mockResolvedValue(undefined),
    };

    musicCoverCheck = { reconcileOrphans: jest.fn().mockResolvedValue(0) };
    subtitleTranslations = {
      reconcileOrphans: jest.fn().mockResolvedValue(undefined),
    };
    languagesService = {
      regionalVariantIso3s: jest.fn().mockResolvedValue(new Set(['spa'])),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProcessJobsService,
        { provide: LanguagesService, useValue: languagesService },
        { provide: SubtitleTranslationDriver, useValue: subtitleTranslations },
        { provide: PrismaService, useValue: prisma },
        { provide: QbittorrentClient, useValue: torrentClient },
        { provide: SettingsService, useValue: settings },
        { provide: MediaRootsService, useValue: mediaRoots },
        { provide: MediaServerService, useValue: mediaServer },
        { provide: MediaCapabilitiesService, useValue: mediaCapabilities },
        { provide: EncodeQueueService, useValue: encodeQueue },
        { provide: TitleStatusService, useValue: titleStatus },
        { provide: DownloadsService, useValue: downloads },
        {
          provide: SubtitleSearchRequestService,
          useValue: subtitleSearchRequest,
        },
        { provide: SubtitleProbeQueueService, useValue: probeQueue },
        { provide: LibraryProbeQueueService, useValue: libraryProbeQueue },
        { provide: LibraryTagsService, useValue: libraryTags },
        {
          provide: MusicConversionService,
          useValue: { reconcileOrphans: jest.fn().mockResolvedValue(0) },
        },
        {
          provide: MusicTorrentService,
          useValue: { reconcileOrphans: jest.fn().mockResolvedValue(0) },
        },
        {
          provide: MusicFilingService,
          useValue: { reconcileOrphans: jest.fn().mockResolvedValue(0) },
        },
        {
          provide: MusicCleanService,
          useValue: { reconcileOrphans: jest.fn().mockResolvedValue(0) },
        },
        { provide: MusicCoverCheckService, useValue: musicCoverCheck },
        {
          provide: MusicDeviceRebuildService,
          useValue: { reconcileOrphans: jest.fn().mockResolvedValue(0) },
        },
        {
          provide: MusicAlbumGainService,
          useValue: { reconcileOrphans: jest.fn().mockResolvedValue(0) },
        },
        {
          provide: MusicRetagService,
          useValue: { reconcileOrphans: jest.fn().mockResolvedValue(0) },
        },
      ],
    }).compile();

    service = module.get<ProcessJobsService>(ProcessJobsService);
  });

  // A language row as `resolveOriginalLanguage()`/`language.findUnique`
  // returns it — keyed by `tag` (030-language-regional-variants), `tag`
  // defaults to `iso2` for the ordinary case where a language has no
  // regional variant.
  const languageRow = (iso2: string, iso3: string, tag: string = iso2) => ({
    tag,
    iso2,
    iso3,
  });

  const movieProcessJob = (
    overrides: Partial<Record<string, unknown>> = {},
  ) => ({
    id: 1,
    status: 'QUEUED',
    sourceFile: {
      filePath: '/downloads/movie.mkv',
      mediaSource: {
        id: 10,
        kind: 'TORRENT_SEARCH',
        infoHash: 'abc',
        downloadPath: null,
      },
    },
    movie: {
      id: 42,
      tmdbId: 999,
      title: 'A Japanese Film',
      releaseDate: new Date('2020-01-01'),
      originalLanguage: 'ja',
      contentKind: ContentKind.LIVE_ACTION,
      isShort: false,
    },
    episode: null,
    ...overrides,
  });

  const episodeProcessJob = (
    overrides: Partial<Record<string, unknown>> = {},
  ) => ({
    id: 2,
    status: 'QUEUED',
    sourceFile: {
      filePath: '/downloads/episode.mkv',
      mediaSource: {
        id: 11,
        kind: 'TORRENT_SEARCH',
        infoHash: 'def',
        downloadPath: null,
      },
    },
    movie: null,
    episode: {
      episodeNumber: 3,
      title: 'The One With The Bug',
      season: {
        seasonNumber: 1,
        show: {
          id: 77,
          tmdbId: 888,
          title: 'A Japanese Show',
          releaseDate: new Date('2019-01-01'),
          originalLanguage: 'ja',
          contentKind: ContentKind.LIVE_ACTION,
        },
      },
    },
    ...overrides,
  });

  // Owner row shape returned by both userMovie.findMany and userShow.findMany
  // with the `select` used in the service — per-title (languages) preference
  // plus, since 042-encode-global-language-preferences, the owning user's
  // global preference nested under `user.languages` (the relation Prisma
  // exposes on `User` — see prisma/schema.prisma; NOT to be confused with
  // this same select's outer `languages`, the per-title UserMovie/UserShowLanguage
  // rows). Since 030-language-regional-variants the select also carries
  // `tag`, defaulting to `iso3` for the ordinary case where a preference has
  // no regional variant (tag === iso2 !== iso3, but the tests that only care
  // about iso3 pass an iso3-shaped tag on purpose — the tag vocabulary is
  // exercised explicitly where it matters). Since 039-per-title-language-split
  // the select also carries `kind`, defaulting to `'AUDIO'` so every
  // pre-existing case (all written before the split) keeps exercising the
  // audio pair without change. The global-list parameters default to empty,
  // so every call site written before 042 keeps working unchanged.
  const owner = (
    titleIso3s: string[],
    tags: string[] = titleIso3s,
    kind: 'AUDIO' | 'SUBTITLE' = 'AUDIO',
    globalIso3s: string[] = [],
    globalTags: string[] = globalIso3s,
    globalKind: 'AUDIO' | 'SUBTITLE' = 'AUDIO',
  ) => ({
    languages: titleIso3s.map((iso3, i) => ({
      kind,
      language: { iso3, tag: tags[i] },
    })),
    user: {
      audioVariantDetection: false,
      languages: globalIso3s.map((iso3, i) => ({
        kind: globalKind,
        language: { iso3, tag: globalTags[i] },
      })),
    },
  });

  // This block exists because getEncodeJobDetails's downloadsRoot is the only
  // input the worker's cleanup containment check (Spec 012, REQ-12) has to
  // decide whether a path is safe to delete. Resolving the narrower
  // `path_downloads` setting instead of the downloads root itself would make
  // every uploaded file — staged under `<root>/imports/<uploadId>`, outside
  // `path_downloads` — fail that check, so cleanup would silently skip it
  // forever, with no error anywhere and the disk filling up (Spec 012,
  // REQ-10 REQ-12, and the bug this feature exists to fix).
  describe('getEncodeJobDetails — downloadsRoot', () => {
    it('resolves the downloads root itself, not the path_downloads setting', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);

      await service.getEncodeJobDetails(1);

      expect(mediaRoots.resolveFromRoot).toHaveBeenCalledWith('downloads', '.');
    });

    it('carries the resolved downloads root on a MOVIE payload', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      mediaRoots.resolveFromRoot.mockImplementation((rootId: string) =>
        Promise.resolve(
          rootId === 'downloads' ? '/downloads' : '/library/Movies',
        ),
      );

      const details = await service.getEncodeJobDetails(1);

      expect(details.downloadsRoot).toBe('/downloads');
    });

    it('carries the resolved downloads root on an EPISODE payload', async () => {
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userShow.findMany.mockResolvedValue([]);
      mediaRoots.resolveFromRoot.mockImplementation((rootId: string) =>
        Promise.resolve(
          rootId === 'downloads' ? '/downloads' : '/library/Shows',
        ),
      );

      const details = await service.getEncodeJobDetails(2);

      expect(details.downloadsRoot).toBe('/downloads');
    });
  });

  // Spec 032, REQ-7: reading a missing/unexpected `compression_enabled` row
  // as "off" produces no error anywhere — every job still completes, every
  // file still lands in the right place, and an entire library is quietly
  // left un-transcoded, discovered only by disk usage months later.
  describe('getEncodeJobDetails — REQ-7 compressionEnabled', () => {
    it('resolves to true when the compression_enabled row is missing', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.compressionEnabled).toBe(true);
    });

    it('resolves to true for the exact string "true"', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        compression_enabled: 'true',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.compressionEnabled).toBe(true);
    });

    it('resolves to false only for the exact string "false"', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        compression_enabled: 'false',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.compressionEnabled).toBe(false);
    });

    it('resolves to true for a junk value that somehow reached the row', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        compression_enabled: 'maybe',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.compressionEnabled).toBe(true);
    });

    it('is present on the EPISODE branch too', async () => {
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userShow.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        compression_enabled: 'false',
      });

      const details = await service.getEncodeJobDetails(2);

      expect(details.compressionEnabled).toBe(false);
    });
  });

  // This block exists because otherwise a title marked to be left as it is
  // gets transcoded anyway, irreversibly and with no error anywhere: the job
  // completes and the download it came from is removed (Spec 177, REQ-13).
  describe('getEncodeJobDetails — skipEncode', () => {
    const combinations = [
      ['true', false, true],
      ['true', true, false],
      ['false', false, false],
      ['false', true, false],
    ] as const;

    beforeEach(() => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      prisma.userShow.findMany.mockResolvedValue([]);
    });

    it.each(combinations)(
      'film: setting %s with skipEncode %s gives %s',
      async (setting, skipEncode, expected) => {
        prisma.processJob.findUnique.mockResolvedValue(
          movieProcessJob({
            movie: { ...movieProcessJob().movie, skipEncode },
          }),
        );
        settings.getMap.mockResolvedValue({
          path_movies: 'Movies',
          compression_enabled: setting,
        });

        const details = await service.getEncodeJobDetails(1);

        expect(details.compressionEnabled).toBe(expected);
      },
    );

    it.each(combinations)(
      'episode: setting %s with its series skipEncode %s gives %s',
      async (setting, skipEncode, expected) => {
        const job = episodeProcessJob();
        prisma.processJob.findUnique.mockResolvedValue(
          episodeProcessJob({
            episode: {
              ...job.episode,
              season: {
                ...job.episode.season,
                show: { ...job.episode.season.show, skipEncode },
              },
            },
          }),
        );
        settings.getMap.mockResolvedValue({
          path_shows: 'Shows',
          compression_enabled: setting,
        });

        const details = await service.getEncodeJobDetails(2);

        expect(details.compressionEnabled).toBe(expected);
      },
    );
  });

  // Spec 058, REQ-2 REQ-4: the worker never sees the raw
  // `compression_resolution` row — it sees whatever this method resolves.
  // A fallback that leaks an unrecognised or missing value through as-is
  // produces no error anywhere: the encode still completes, just at the
  // wrong (or an undefined) target size, discovered only by someone
  // eyeballing the output file's resolution later.
  describe('getEncodeJobDetails — compressionResolution', () => {
    it.each(['4k', '1080p', '720p', '480p', '360p'])(
      'passes the stored value %s through verbatim',
      async (resolution) => {
        prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
        prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
        prisma.userMovie.findMany.mockResolvedValue([]);
        settings.getMap.mockResolvedValue({
          path_movies: 'Movies',
          path_shows: 'Shows',
          compression_resolution: resolution,
        });

        const details = await service.getEncodeJobDetails(1);

        expect(details.compressionResolution).toBe(resolution);
      },
    );

    it('resolves to 1080p when the compression_resolution row is missing', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.compressionResolution).toBe('1080p');
    });

    it('resolves to 1080p for an unrecognised value', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        compression_resolution: 'garbage',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.compressionResolution).toBe('1080p');
    });

    it('resolves to 1080p when the stored value has the wrong case', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        compression_resolution: '4K',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.compressionResolution).toBe('1080p');
    });

    it('is present on the EPISODE branch too', async () => {
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userShow.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        compression_resolution: '720p',
      });

      const details = await service.getEncodeJobDetails(2);

      expect(details.compressionResolution).toBe('720p');
    });
  });

  // Spec 092, REQ-6 REQ-5: a wrong read here silently produces a grain-free
  // (or grain-on) encode with no error anywhere. The episode case is the one
  // that matters most — reading a non-existent per-episode value instead of
  // the series' own would fall back to a default silently (api/plan.md's
  // risk table).
  describe('getEncodeJobDetails — grainMode', () => {
    it("carries the film's own resolved value", async () => {
      prisma.processJob.findUnique.mockResolvedValue(
        movieProcessJob({
          movie: { ...movieProcessJob().movie, grainMode: 'ON' },
        }),
      );
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        grain_auto_enabled: 'false',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.grainMode).toBe('ON');
    });

    it("carries the series' resolved value on the episode arm, never a per-episode one", async () => {
      const episode = episodeProcessJob();
      prisma.processJob.findUnique.mockResolvedValue({
        ...episode,
        episode: {
          ...episode.episode,
          season: {
            ...episode.episode.season,
            show: { ...episode.episode.season.show, grainMode: 'ON' },
          },
        },
      });
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userShow.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        grain_auto_enabled: 'false',
      });

      const details = await service.getEncodeJobDetails(2);

      expect(details.grainMode).toBe('ON');
    });

    it('resolves INHERIT to AUTO only when grain_auto_enabled reads true', async () => {
      prisma.processJob.findUnique.mockResolvedValue(
        movieProcessJob({
          movie: { ...movieProcessJob().movie, grainMode: 'INHERIT' },
        }),
      );
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        grain_auto_enabled: 'true',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.grainMode).toBe('AUTO');
    });

    it('resolves INHERIT to OFF when grain_auto_enabled is absent', async () => {
      prisma.processJob.findUnique.mockResolvedValue(
        movieProcessJob({
          movie: { ...movieProcessJob().movie, grainMode: 'INHERIT' },
        }),
      );
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(details.grainMode).toBe('OFF');
    });
  });

  // Spec 098, REQ-2: a wrong read here silently trims every encode, or none,
  // with no error anywhere. Only the exact string 'true' enables it, and the
  // episode arm must read the same installation value as the film arm.
  describe('getEncodeJobDetails — dubTrimEnabled', () => {
    const read = async (
      map: Record<string, string>,
      kind: 'movie' | 'episode',
    ) => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      prisma.userShow.findMany.mockResolvedValue([]);
      prisma.processJob.findUnique.mockResolvedValue(
        kind === 'movie' ? movieProcessJob() : episodeProcessJob(),
      );
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        ...map,
      });
      return service.getEncodeJobDetails(kind === 'movie' ? 1 : 2);
    };

    it.each([
      ['true', true],
      ['false', false],
      ['TRUE', false],
      ['1', false],
    ])('reads %j as %s', async (value, expected) => {
      expect(
        (await read({ dub_trim_enabled: value }, 'movie')).dubTrimEnabled,
      ).toBe(expected);
    });

    it('is false when the row is absent', async () => {
      expect((await read({}, 'movie')).dubTrimEnabled).toBe(false);
    });

    it('reads the same value on the episode arm', async () => {
      expect(
        (await read({ dub_trim_enabled: 'true' }, 'episode')).dubTrimEnabled,
      ).toBe(true);
      expect((await read({}, 'episode')).dubTrimEnabled).toBe(false);
    });
  });

  // Spec 110, REQ-4: the effective opt-in gates a ten-minute transcription
  // per encode. A wrong `true` burns that time on every encode for a user who
  // cannot benefit; a wrong `false` leaves the feature dead. Neither throws.
  // The kind matters: a SUBTITLE `es-419` must not qualify, since detection
  // only ever decides audio tracks.
  describe('getEncodeJobDetails — audioVariantDetection', () => {
    const optedIn = (o: ReturnType<typeof owner>, on = true) => ({
      ...o,
      user: { ...o.user, audioVariantDetection: on },
    });

    const read = async (
      owners: unknown[],
      kind: 'movie' | 'episode' = 'movie',
    ) => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue(owners);
      prisma.userShow.findMany.mockResolvedValue(owners);
      prisma.processJob.findUnique.mockResolvedValue(
        kind === 'movie' ? movieProcessJob() : episodeProcessJob(),
      );
      return (await service.getEncodeJobDetails(kind === 'movie' ? 1 : 2))
        .audioVariantDetection;
    };

    it('is true for an opted-in owner with a global es-419 audio preference', async () => {
      expect(
        await read([optedIn(owner([], [], 'AUDIO', ['spa'], ['es-419']))]),
      ).toBe(true);
    });

    it('is false for an opted-in owner whose audio languages have no variants', async () => {
      expect(
        await read([optedIn(owner([], [], 'AUDIO', ['eng'], ['en']))]),
      ).toBe(false);
    });

    it('is false for an owner who has not opted in, even with es-419', async () => {
      expect(
        await read([
          optedIn(owner([], [], 'AUDIO', ['spa'], ['es-419']), false),
        ]),
      ).toBe(false);
    });

    it('is true when a second owner opted in with es', async () => {
      const first = optedIn(owner([], [], 'AUDIO', ['eng'], ['en']));
      const second = optedIn(owner([], [], 'AUDIO', ['spa'], ['es']));
      expect(await read([first, second])).toBe(true);
    });

    it('does not let one owner opt in and another supply the language', async () => {
      const optIn = optedIn(owner([], [], 'AUDIO', ['eng'], ['en']));
      const language = optedIn(
        owner([], [], 'AUDIO', ['spa'], ['es-ES']),
        false,
      );
      expect(await read([optIn, language])).toBe(false);
    });

    it('counts a per-title AUDIO es-ES preference', async () => {
      expect(await read([optedIn(owner(['spa'], ['es-ES'], 'AUDIO'))])).toBe(
        true,
      );
    });

    it('does not count a SUBTITLE es-419 preference, per-title or global', async () => {
      expect(
        await read([optedIn(owner(['spa'], ['es-419'], 'SUBTITLE'))]),
      ).toBe(false);
      expect(
        await read([
          optedIn(owner([], [], 'AUDIO', ['spa'], ['es-419'], 'SUBTITLE')),
        ]),
      ).toBe(false);
    });

    it('is false for a title with no owners', async () => {
      expect(await read([])).toBe(false);
    });

    it('reads the same on the episode arm', async () => {
      expect(
        await read(
          [optedIn(owner([], [], 'AUDIO', ['spa'], ['es-419']))],
          'episode',
        ),
      ).toBe(true);
      expect(await read([], 'episode')).toBe(false);
    });
  });

  // Spec 118, REQ-3: the subtitle opt-in gates a worker-side text read per
  // encode. It must follow the SUBTITLE rows only, so an audio-only owner
  // never turns it on and a subtitle-only owner never turns the audio flag on.
  describe('getEncodeJobDetails — subtitleVariantDetection', () => {
    const optedIn = (o: ReturnType<typeof owner>, on = true) => ({
      ...o,
      user: { ...o.user, audioVariantDetection: on },
    });

    const read = async (
      owners: unknown[],
      kind: 'movie' | 'episode' = 'movie',
    ) => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue(owners);
      prisma.userShow.findMany.mockResolvedValue(owners);
      prisma.processJob.findUnique.mockResolvedValue(
        kind === 'movie' ? movieProcessJob() : episodeProcessJob(),
      );
      return service.getEncodeJobDetails(kind === 'movie' ? 1 : 2);
    };

    it('is true and leaves audio false for an opted-in subtitle-only owner', async () => {
      const details = await read([
        optedIn(owner([], [], 'AUDIO', ['spa'], ['es-419'], 'SUBTITLE')),
      ]);
      expect(details.subtitleVariantDetection).toBe(true);
      expect(details.audioVariantDetection).toBe(false);
    });

    it('is false and leaves audio true for an opted-in audio-only owner', async () => {
      const details = await read([optedIn(owner(['spa'], ['es-ES'], 'AUDIO'))]);
      expect(details.subtitleVariantDetection).toBe(false);
      expect(details.audioVariantDetection).toBe(true);
    });

    it('is false for an owner who has not opted in', async () => {
      expect(
        (await read([optedIn(owner(['spa'], ['es-419'], 'SUBTITLE'), false)]))
          .subtitleVariantDetection,
      ).toBe(false);
    });

    it('is false for a subtitle language without variants', async () => {
      expect(
        (await read([optedIn(owner(['eng'], ['en'], 'SUBTITLE'))]))
          .subtitleVariantDetection,
      ).toBe(false);
    });

    it('is false for a title with no owners and reads the same on the episode arm', async () => {
      expect((await read([])).subtitleVariantDetection).toBe(false);
      const on = await read(
        [optedIn(owner(['spa'], ['es'], 'SUBTITLE'))],
        'episode',
      );
      expect(on.subtitleVariantDetection).toBe(true);
    });
  });

  // Spec 137, REQ-6: the effective switch decides whether an encode with no
  // original-language audio fails or proceeds. A wrong `false` (AND instead of
  // OR, or the column missing from the `select`) makes one owner's switch do
  // nothing and the encode fails with the same no_original_audio as before; a
  // wrong `true` lets a dub-only release through for owners who never agreed.
  // Neither throws. The fake findMany honours the `select`, so a column
  // dropped from it reads absent here exactly as it would from Prisma.
  describe('getEncodeJobDetails — allowMissingOriginalAudio', () => {
    const withSwitch = (on: boolean) => ({
      ...owner(['spa'], ['es-419']),
      allowMissingOriginalAudio: on,
    });

    const honourSelect =
      (owners: Array<Record<string, unknown>>) =>
      async ({ select }: { select: Record<string, unknown> }) =>
        owners.map((row) =>
          Object.fromEntries(
            Object.entries(row).filter(([key]) => key in select),
          ),
        );

    const read = async (
      owners: Array<Record<string, unknown>>,
      kind: 'movie' | 'episode' = 'movie',
    ) => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockImplementation(honourSelect(owners));
      prisma.userShow.findMany.mockImplementation(honourSelect(owners));
      prisma.processJob.findUnique.mockResolvedValue(
        kind === 'movie' ? movieProcessJob() : episodeProcessJob(),
      );
      return (await service.getEncodeJobDetails(kind === 'movie' ? 1 : 2))
        .allowMissingOriginalAudio;
    };

    it('is true when one owner of two has it on', async () => {
      expect(await read([withSwitch(false), withSwitch(true)])).toBe(true);
      expect(prisma.userMovie.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { movieId: 42 } }),
      );
    });

    it('is false when no owner has it on', async () => {
      expect(await read([withSwitch(false), withSwitch(false)])).toBe(false);
    });

    it("reads an episode's series owners", async () => {
      expect(await read([withSwitch(false), withSwitch(true)], 'episode')).toBe(
        true,
      );
      expect(prisma.userShow.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { showId: 77 } }),
      );
      expect(prisma.userMovie.findMany).not.toHaveBeenCalled();
    });
  });

  // Spec 099, REQ-2: a wrong read here silently trims every encode's stream
  // tail, or none, with no error anywhere. Only the exact string 'true'
  // enables it, it is independent of dub_trim_enabled, and the episode arm
  // must read the same installation value as the film arm.
  describe('getEncodeJobDetails — streamEndTrimEnabled', () => {
    const read = async (
      map: Record<string, string>,
      kind: 'movie' | 'episode',
    ) => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      prisma.userShow.findMany.mockResolvedValue([]);
      prisma.processJob.findUnique.mockResolvedValue(
        kind === 'movie' ? movieProcessJob() : episodeProcessJob(),
      );
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        ...map,
      });
      return service.getEncodeJobDetails(kind === 'movie' ? 1 : 2);
    };

    it.each([
      ['true', true],
      ['false', false],
      ['TRUE', false],
      ['1', false],
    ])('reads %j as %s', async (value, expected) => {
      expect(
        (await read({ stream_end_trim_enabled: value }, 'movie'))
          .streamEndTrimEnabled,
      ).toBe(expected);
    });

    it('is false when the row is absent', async () => {
      expect((await read({}, 'movie')).streamEndTrimEnabled).toBe(false);
    });

    it('reads the same value on the episode arm', async () => {
      expect(
        (await read({ stream_end_trim_enabled: 'true' }, 'episode'))
          .streamEndTrimEnabled,
      ).toBe(true);
      expect((await read({}, 'episode')).streamEndTrimEnabled).toBe(false);
    });

    it('leaves each switch independent of the other', async () => {
      const streamOnly = await read(
        { stream_end_trim_enabled: 'true' },
        'movie',
      );
      expect(streamOnly.streamEndTrimEnabled).toBe(true);
      expect(streamOnly.dubTrimEnabled).toBe(false);
      const dubOnly = await read({ dub_trim_enabled: 'true' }, 'movie');
      expect(dubOnly.dubTrimEnabled).toBe(true);
      expect(dubOnly.streamEndTrimEnabled).toBe(false);
    });
  });

  // Spec 070, REQ-7: the effective format list lives in
  // `base`, so a refactor that moved it into one branch would leave the other
  // job type with an undefined field and every such encode would silently
  // keep or drop the wrong subtitles.
  describe('getEncodeJobDetails — allowedSubtitleFormats', () => {
    it('is present on the movie and episode branches', async () => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      prisma.userShow.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
      });

      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      const movie = await service.getEncodeJobDetails(1);

      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      const episode = await service.getEncodeJobDetails(1);

      expect(movie.allowedSubtitleFormats).toEqual([
        'srt',
        'ass',
        'webvtt',
        'mov_text',
      ]);
      expect(episode.allowedSubtitleFormats).toEqual([
        'srt',
        'ass',
        'webvtt',
        'mov_text',
      ]);
    });
  });

  // Spec 072, REQ-15: the layout rides `base`, so a refactor
  // that moved it into one branch would leave the other job type without it
  // and every such encode would be filed under the wrong naming scheme with
  // no error anywhere.
  describe('getEncodeJobDetails — libraryLayout', () => {
    const arrange = (extra: Record<string, string>) => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      prisma.userShow.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        ...extra,
      });
    };

    it('is plex on both branches when plex is configured', async () => {
      arrange({ media_server_client: 'plex' });
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      const movie = await service.getEncodeJobDetails(1);
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      const episode = await service.getEncodeJobDetails(2);

      expect(movie.libraryLayout).toBe('plex');
      expect(episode.libraryLayout).toBe('plex');
    });

    it('is jellyfin on both branches when jellyfin is configured', async () => {
      arrange({ media_server_client: 'jellyfin' });
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      const movie = await service.getEncodeJobDetails(1);
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      const episode = await service.getEncodeJobDetails(2);

      expect(movie.libraryLayout).toBe('jellyfin');
      expect(episode.libraryLayout).toBe('jellyfin');
    });

    it('is jellyfin when no media server is configured', async () => {
      arrange({ media_server_client: 'none' });
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      const movie = await service.getEncodeJobDetails(1);
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      const episode = await service.getEncodeJobDetails(2);

      expect(movie.libraryLayout).toBe('jellyfin');
      expect(episode.libraryLayout).toBe('jellyfin');
    });
  });

  // Spec 048, REQ-12 REQ-13: a film flagged `isShort` must land
  // under `path_shorts` instead of `path_movies`, but only while the shorts
  // category is *effectively* enabled — a wrong branch here transcodes
  // successfully (no ffmpeg error, no status change) and just files the
  // output somewhere the user never looks, forever, with nothing anywhere
  // logging the mistake.
  describe('getEncodeJobDetails — REQ-12 shorts outputRoot', () => {
    it('resolves outputRoot from path_movies when the film is not flagged short, shorts enabled', async () => {
      mediaCapabilities.isShortsEnabled.mockResolvedValue(true);
      prisma.processJob.findUnique.mockResolvedValue(
        movieProcessJob({
          movie: {
            id: 42,
            tmdbId: 999,
            title: 'A Japanese Film',
            releaseDate: new Date('2020-01-01'),
            originalLanguage: 'ja',
            contentKind: ContentKind.LIVE_ACTION,
            isShort: false,
          },
        }),
      );
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        path_shorts: 'Shorts',
      });

      await service.getEncodeJobDetails(1);

      expect(mediaRoots.resolveFromRoot).toHaveBeenCalledWith(
        'library',
        'Movies',
      );
    });

    it('resolves outputRoot from path_movies when the film is flagged short but shorts are disabled', async () => {
      mediaCapabilities.isShortsEnabled.mockResolvedValue(false);
      prisma.processJob.findUnique.mockResolvedValue(
        movieProcessJob({
          movie: {
            id: 42,
            tmdbId: 999,
            title: 'A Japanese Film',
            releaseDate: new Date('2020-01-01'),
            originalLanguage: 'ja',
            contentKind: ContentKind.LIVE_ACTION,
            isShort: true,
          },
        }),
      );
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        path_shorts: 'Shorts',
      });

      await service.getEncodeJobDetails(1);

      expect(mediaRoots.resolveFromRoot).toHaveBeenCalledWith(
        'library',
        'Movies',
      );
    });

    it('resolves outputRoot from path_movies when the film is not flagged short and shorts are disabled', async () => {
      mediaCapabilities.isShortsEnabled.mockResolvedValue(false);
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        path_shorts: 'Shorts',
      });

      await service.getEncodeJobDetails(1);

      expect(mediaRoots.resolveFromRoot).toHaveBeenCalledWith(
        'library',
        'Movies',
      );
    });

    it('resolves outputRoot from path_shorts only when the film is flagged short AND shorts are effectively enabled', async () => {
      mediaCapabilities.isShortsEnabled.mockResolvedValue(true);
      prisma.processJob.findUnique.mockResolvedValue(
        movieProcessJob({
          movie: {
            id: 42,
            tmdbId: 999,
            title: 'A Japanese Film',
            releaseDate: new Date('2020-01-01'),
            originalLanguage: 'ja',
            contentKind: ContentKind.LIVE_ACTION,
            isShort: true,
          },
        }),
      );
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        path_shorts: 'Shorts',
      });

      const details = await service.getEncodeJobDetails(1);

      expect(mediaRoots.resolveFromRoot).toHaveBeenCalledWith(
        'library',
        'Shorts',
      );
      expect(details.outputRoot).toBe('/library/Movies'); // stubbed mediaRoots.resolveFromRoot return value
    });

    it('raises error.setting.missing for a flagged, effectively-enabled short when path_shorts is absent', async () => {
      mediaCapabilities.isShortsEnabled.mockResolvedValue(true);
      prisma.processJob.findUnique.mockResolvedValue(
        movieProcessJob({
          movie: {
            id: 42,
            tmdbId: 999,
            title: 'A Japanese Film',
            releaseDate: new Date('2020-01-01'),
            originalLanguage: 'ja',
            contentKind: ContentKind.LIVE_ACTION,
            isShort: true,
          },
        }),
      );
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
      });

      await expect(service.getEncodeJobDetails(1)).rejects.toMatchObject({
        status: 404,
        response: {
          i18n: {
            key: ERROR_KEYS.SETTING_MISSING,
            params: { key: 'path_shorts' },
          },
        },
      });
    });
  });

  // Spec 094, REQ-12: the worker skips its grain probe for a short, and the
  // only thing it can read is this flag. If it were combined with
  // `shorts_enabled` (as outputRoot does), disabling the category would make a
  // real short get probed and given grain settings with no error anywhere; if
  // an episode ever reported true, its grain would be skipped just as silently.
  describe('getEncodeJobDetails — isShort', () => {
    const shortFilm = () =>
      movieProcessJob({
        movie: { ...movieProcessJob().movie, isShort: true },
      });

    beforeEach(() => {
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);
      prisma.userShow.findMany.mockResolvedValue([]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        path_shorts: 'Shorts',
      });
    });

    it('is true for a short film while shorts are enabled', async () => {
      mediaCapabilities.isShortsEnabled.mockResolvedValue(true);
      prisma.processJob.findUnique.mockResolvedValue(shortFilm());

      const details = await service.getEncodeJobDetails(1);

      expect(details.isShort).toBe(true);
    });

    it('is still true for a short film while shorts are disabled (raw column, not the outputRoot expression)', async () => {
      mediaCapabilities.isShortsEnabled.mockResolvedValue(false);
      prisma.processJob.findUnique.mockResolvedValue(shortFilm());

      const details = await service.getEncodeJobDetails(1);

      expect(details.isShort).toBe(true);
    });

    it('is false for an episode job', async () => {
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());

      const details = await service.getEncodeJobDetails(1);

      expect(details.isShort).toBe(false);
    });
  });

  describe('getEncodeJobDetails — REQ-3/REQ-8 language merge', () => {
    it('unions the original language, the installation default and one per-title extra', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      // resolveOriginalLanguage (original language) and
      // resolveDefaultLanguages (default_languages) both call language table
      // methods, so both must be stubbed distinctly.
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.language.findMany.mockResolvedValue([
        { tag: 'es', iso2: 'es', iso3: 'spa' },
      ]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        default_languages: 'es',
      });
      prisma.userMovie.findMany.mockResolvedValue([owner(['eng'])]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguagesIso3.sort()).toEqual(
        ['eng', 'jpn', 'spa'].sort(),
      );
    });

    it('always includes the original language even with zero preferences and no default set', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([owner([])]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguagesIso3).toEqual(['jpn']);
    });

    it('returns iso3 codes, not iso2 — fails if the join selects the wrong field', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([owner(['spa'])]);

      const details = await service.getEncodeJobDetails(1);

      // Asserting the real ISO-639-2 code ('spa'), not the ISO-639-1 one
      // ('es') that would leak through if the select were switched to
      // `language.iso2` — that mistake would still produce a two-element
      // array and pass a looser assertion, so the exact string matters.
      expect(details.allowedAudioLanguagesIso3).toContain('spa');
      expect(details.allowedAudioLanguagesIso3).not.toContain('es');
    });

    it("resolves an episode's owners through season.show, not through the episode", async () => {
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userShow.findMany.mockResolvedValue([owner(['eng'])]);

      const details = await service.getEncodeJobDetails(2);

      expect(prisma.userShow.findMany).toHaveBeenCalledTimes(1);
      const [args] = prisma.userShow.findMany.mock.calls[0];
      // The failure this guards against: scoping the owner lookup to the
      // episode (which has no owners of its own) instead of to
      // episode.season.showId would silently return an empty owner set for
      // every episode, even when the show has real language preferences.
      expect(args.where).toEqual({ showId: 77 });
      expect(details.allowedAudioLanguagesIso3.sort()).toEqual(
        ['eng', 'jpn'].sort(),
      );
    });

    it('returns exactly one element — the original — for a title with no owners', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguagesIso3).toEqual(['jpn']);
    });

    // Spec 029, AC-8 T011
    it('unions default_languages with a per-title preference, original first, no duplicates', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.language.findMany.mockResolvedValue([
        { tag: 'es', iso2: 'es', iso3: 'spa' },
      ]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        default_languages: 'es',
      });
      prisma.userMovie.findMany.mockResolvedValue([owner(['fra'])]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguagesIso3[0]).toBe('jpn');
      expect(details.allowedAudioLanguagesIso3.sort()).toEqual(
        ['fra', 'jpn', 'spa'].sort(),
      );
      expect(new Set(details.allowedAudioLanguagesIso3).size).toBe(
        details.allowedAudioLanguagesIso3.length,
      );
    });

    // Spec 030, AC-10 T008
    it("resolves a Spanish film's original language to the base `es` row, never a variant", async () => {
      prisma.processJob.findUnique.mockResolvedValue(
        movieProcessJob({
          movie: { ...movieProcessJob().movie, originalLanguage: 'es' },
        }),
      );
      // Only the base row answers a lookup keyed by tag 'es'; a variant row
      // has its own distinct tag ('es-419'/'es-ES') and would never be
      // returned by this query in the first place — which is the point.
      prisma.language.findUnique.mockResolvedValue(
        languageRow('es', 'spa', 'es'),
      );
      prisma.userMovie.findMany.mockResolvedValue([]);

      const details = await service.getEncodeJobDetails(1);

      expect(prisma.language.findUnique).toHaveBeenCalledWith({
        where: { tag: 'es' },
      });
      expect(details.originalLanguageIso3).toBe('spa');
      expect(details.allowedAudioLanguagesIso3).toEqual(['spa']);
      expect(details.allowedAudioLanguageTags).toEqual(['es']);
    });
  });

  // Spec 039, REQ-5: the two silent failures the plan
  // names for this merge — a kind-blind filter that starves the subtitle
  // pair of the original language/default (Spec 039, AC-8), and an owner
  // preference that leaks into the pair it does not belong to (Spec 039,
  // AC-9). Neither produces an error anywhere: the encode still completes,
  // just with the wrong tracks kept or dropped.
  describe('getEncodeJobDetails — REQ-5 audio/subtitle split', () => {
    // Spec 039, AC-8
    it('AC-8: with no per-title preference, both pairs are identical to each other and to the single-list case', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.language.findMany.mockResolvedValue([
        { tag: 'es', iso2: 'es', iso3: 'spa' },
      ]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        default_languages: 'es',
      });
      prisma.userMovie.findMany.mockResolvedValue([]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguagesIso3.sort()).toEqual(
        ['jpn', 'spa'].sort(),
      );
      expect(details.allowedSubtitleLanguagesIso3.sort()).toEqual(
        details.allowedAudioLanguagesIso3.sort(),
      );
      expect(details.allowedSubtitleLanguageTags.sort()).toEqual(
        details.allowedAudioLanguageTags.sort(),
      );
    });

    // Spec 039, AC-9
    it('AC-9: an audio-only per-title preference reaches only the audio pair, not the subtitle one', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([
        owner(['fre'], ['fr'], 'AUDIO'),
      ]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguagesIso3).toContain('fre');
      expect(details.allowedSubtitleLanguagesIso3).not.toContain('fre');
    });

    // The mirror case: a subtitle-only preference must not leak into audio.
    it('a subtitle-only per-title preference reaches only the subtitle pair, not the audio one', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([
        owner(['fre'], ['fr'], 'SUBTITLE'),
      ]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedSubtitleLanguagesIso3).toContain('fre');
      expect(details.allowedAudioLanguagesIso3).not.toContain('fre');
    });
  });

  // Spec 030, T009: `allowedAudioLanguageTags` and
  // `allowedAudioLanguagesIso3` are produced from the SAME merge walk
  // (`collectAllowedLanguages`), not two separate ones. A drift between them
  // — e.g. a tag added to one Set but not the other, or `resolveDefaultLanguages`
  // left querying by `iso2` instead of `tag` — ships an `allowedAudioLanguageTags`
  // that silently disagrees with `allowedAudioLanguagesIso3`, or an empty one, with
  // no error anywhere: the worker doesn't read the field yet (Spec 030, NFR-4), so
  // nothing fails until the follow-up spec ships and its rules see a stale or
  // empty tag list.
  describe('getEncodeJobDetails — allowedAudioLanguageTags (030-language-regional-variants)', () => {
    it('AC-9: carries a chosen variant tag, and collapses both Spanish variants to `spa` exactly once', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([
        owner(['spa', 'spa'], ['es-419', 'es-ES']),
      ]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguageTags).toContain('es-419');
      expect(details.allowedAudioLanguageTags).toContain('es-ES');
      expect(
        details.allowedAudioLanguagesIso3.filter((code) => code === 'spa'),
      ).toHaveLength(1);
    });

    it('resolves the installation default by `tag`, not `iso2` — a stale `iso2` lookup would silently drop it', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.language.findMany.mockResolvedValue([
        { tag: 'es-419', iso2: 'es', iso3: 'spa' },
      ]);
      settings.getMap.mockResolvedValue({
        path_movies: 'Movies',
        path_shows: 'Shows',
        default_languages: 'es-419',
      });
      prisma.userMovie.findMany.mockResolvedValue([]);

      const details = await service.getEncodeJobDetails(1);

      expect(prisma.language.findMany).toHaveBeenCalledWith({
        where: { tag: { in: ['es-419'] } },
      });
      expect(details.allowedAudioLanguageTags).toContain('es-419');
      expect(details.allowedAudioLanguagesIso3).toContain('spa');
    });

    it("is original-tag-first and deduplicated, mirroring allowedAudioLanguagesIso3's ordering exactly", async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([
        owner(['eng', 'eng'], ['en', 'en']),
      ]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguageTags[0]).toBe('ja');
      expect(details.allowedAudioLanguageTags).toEqual(['ja', 'en']);
    });

    it('is emitted on the EPISODE branch too', async () => {
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userShow.findMany.mockResolvedValue([owner(['spa'], ['es-ES'])]);

      const details = await service.getEncodeJobDetails(2);

      expect(details.allowedAudioLanguageTags).toEqual(['ja', 'es-ES']);
    });
  });

  // Spec 042, REQ-1 REQ-2 REQ-3 REQ-5: every
  // owner's global `UserLanguagePreference` (not just their per-title one)
  // must reach the merge, additively, scoped to owners only, matched by
  // `kind`, and on both the movie and episode branch. Each case here is
  // verified to fail when the fold in `collectAllowedLanguages` is removed
  // (Article IX) — done by hand for this diff and restored before reporting.
  describe('getEncodeJobDetails — 042 global language preference merge', () => {
    // Spec 042, AC-1
    it('AC-1: a global-only audio preference reaches both the iso3 and the tag list', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([
        owner([], [], 'AUDIO', ['kor'], ['ko'], 'AUDIO'),
      ]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguagesIso3).toContain('kor');
      expect(details.allowedAudioLanguageTags).toContain('ko');
    });

    // Spec 042, AC-2; Spec 039, REQ-5
    it('AC-2: a global AUDIO-only preference does not leak into either subtitle list', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([
        owner([], [], 'AUDIO', ['spa'], ['es-419'], 'AUDIO'),
      ]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedSubtitleLanguagesIso3).not.toContain('spa');
      expect(details.allowedSubtitleLanguageTags).not.toContain('es-419');
    });

    // Spec 042, AC-3
    it('AC-3: a non-owner never contributes, because they never appear in the scoped owners row', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      // Only the film's real owner is returned. A user who owns nothing but
      // has `fr` in both their global lists is never part of this array —
      // the `where: { movieId }` clause asserted below is what keeps them
      // out in the real query.
      prisma.userMovie.findMany.mockResolvedValue([owner(['eng'])]);

      const details = await service.getEncodeJobDetails(1);

      expect(prisma.userMovie.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { movieId: 42 } }),
      );
      expect(details.allowedAudioLanguagesIso3).not.toContain('fra');
      expect(details.allowedAudioLanguageTags).not.toContain('fr');
      expect(details.allowedSubtitleLanguagesIso3).not.toContain('fra');
      expect(details.allowedSubtitleLanguageTags).not.toContain('fr');
    });

    // Spec 042, AC-4
    it('AC-4: two owners plus a per-title override duplicating a global entry — each language exactly once', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      const ownerA = owner([], [], 'AUDIO', ['spa'], ['es-419'], 'AUDIO');
      const ownerB = owner(
        ['spa'],
        ['es-419'],
        'AUDIO',
        ['por'],
        ['pt'],
        'AUDIO',
      );
      prisma.userMovie.findMany.mockResolvedValue([ownerA, ownerB]);

      const details = await service.getEncodeJobDetails(1);

      expect(details.allowedAudioLanguagesIso3.sort()).toEqual(
        ['jpn', 'por', 'spa'].sort(),
      );
      expect(
        details.allowedAudioLanguagesIso3.filter((code) => code === 'spa'),
      ).toHaveLength(1);
      expect(details.allowedAudioLanguageTags.sort()).toEqual(
        ['es-419', 'ja', 'pt'].sort(),
      );
      expect(
        details.allowedAudioLanguageTags.filter((tag) => tag === 'es-419'),
      ).toHaveLength(1);
    });

    // Spec 042, REQ-5
    it('REQ-5: a global preference reaches the episode branch too', async () => {
      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userShow.findMany.mockResolvedValue([
        owner([], [], 'AUDIO', ['kor'], ['ko'], 'AUDIO'),
      ]);

      const details = await service.getEncodeJobDetails(2);

      expect(details.allowedAudioLanguagesIso3).toContain('kor');
      expect(details.allowedAudioLanguageTags).toContain('ko');
    });

    // Spec 042, NFR-2
    it('NFR-2: userMovie.findMany / userShow.findMany stay at exactly one call each with the global fold in place', async () => {
      prisma.processJob.findUnique.mockResolvedValue(movieProcessJob());
      prisma.language.findUnique.mockResolvedValue(languageRow('ja', 'jpn'));
      prisma.userMovie.findMany.mockResolvedValue([
        owner([], [], 'AUDIO', ['kor'], ['ko'], 'AUDIO'),
      ]);

      await service.getEncodeJobDetails(1);

      expect(prisma.userMovie.findMany).toHaveBeenCalledTimes(1);

      prisma.processJob.findUnique.mockResolvedValue(episodeProcessJob());
      prisma.userShow.findMany.mockResolvedValue([
        owner([], [], 'AUDIO', ['kor'], ['ko'], 'AUDIO'),
      ]);

      await service.getEncodeJobDetails(2);

      expect(prisma.userShow.findMany).toHaveBeenCalledTimes(1);
    });
  });

  // encodeStarted used to write ProcessJob.status to ENCODING with no
  // recompute call, unlike encodeCompleted/encodeFailed — the title column
  // stayed on whatever it read before the job started (e.g. DOWNLOADED)
  // for the entire encode, with no error anywhere to catch it.
  describe('encodeStarted', () => {
    it('recomputes the movie once the job is marked ENCODING', async () => {
      prisma.processJob.updateMany.mockResolvedValue({ count: 1 });
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'ENCODING',
        movieId: 9,
        episodeId: null,
      });

      await service.encodeStarted(1);

      expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(9);
      expect(titleStatus.recomputeEpisode).not.toHaveBeenCalled();
    });

    it('recomputes the episode, not the movie, for an episode job', async () => {
      prisma.processJob.updateMany.mockResolvedValue({ count: 1 });
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'ENCODING',
        movieId: null,
        episodeId: 21,
      });

      await service.encodeStarted(2);

      expect(titleStatus.recomputeEpisode).toHaveBeenCalledWith(21);
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });
  });

  // This block exists because encodeCompleted's three cleanup instructions
  // (Spec 013, REQ-8 REQ-9 REQ-10 REQ-11) are the only
  // signal the worker gets for when it is safe to delete a file. A wrong
  // verdict here either deletes the input of a sibling episode that hasn't
  // encoded yet — with every job still reporting COMPLETED — or never
  // deletes the download path at all, filling the disk. Neither failure
  // logs anything; the only proof is watching what a retry needs disappear
  // or a folder never go away.
  describe('encodeCompleted — cleanup verdict', () => {
    // The completed job's own update() result, shaped like a single-job
    // (film/episode) source unless overridden.
    const completedJob = (
      overrides: Partial<Record<string, unknown>> = {},
    ) => ({
      id: 1,
      movieId: 42,
      episodeId: null,
      sourceFile: { mediaSourceId: 10 },
      ...overrides,
    });

    // Spec 038, REQ-5; Spec 038, REQ-8
    const freshExisting = {
      status: 'ENCODING',
      outputFilePath: null,
      sourceFile: { mediaSourceId: 10, mediaSource: { status: 'READY' } },
    };

    beforeEach(() => {
      prisma.movie.update.mockResolvedValue({});
      prisma.episode.update.mockResolvedValue({});
      prisma.processJob.findUnique.mockResolvedValue(freshExisting);
    });

    it('single-job source: (removeTorrent: true, deleteInputFile: false, deleteDownloadPath: true)', async () => {
      prisma.processJob.update.mockResolvedValue(completedJob());
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });

      const result = await service.encodeCompleted(
        1,
        '/library/movie.mkv',
        'ffmpeg …',
      );

      expect(result.removeTorrent).toBe(true);
      expect(result.deleteInputFile).toBe(false);
      expect(result.deleteDownloadPath).toBe(true);
    });

    it('a middle job of a three-episode pack: (false, true, false)', async () => {
      prisma.processJob.update.mockResolvedValue(
        completedJob({ movieId: null, episodeId: 2 }),
      );
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
        { id: 2, status: 'COMPLETED' },
        { id: 3, status: 'ENCODING' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });

      const result = await service.encodeCompleted(
        2,
        '/library/ep2.mkv',
        'ffmpeg …',
      );

      expect(result.removeTorrent).toBe(false);
      expect(result.deleteInputFile).toBe(true);
      expect(result.deleteDownloadPath).toBe(false);
    });

    it('last job of a pack with every sibling COMPLETED: (true, true, true)', async () => {
      prisma.processJob.update.mockResolvedValue(
        completedJob({ movieId: null, episodeId: 3 }),
      );
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
        { id: 2, status: 'COMPLETED' },
        { id: 3, status: 'COMPLETED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });

      const result = await service.encodeCompleted(
        3,
        '/library/ep3.mkv',
        'ffmpeg …',
      );

      expect(result.removeTorrent).toBe(true);
      expect(result.deleteInputFile).toBe(true);
      expect(result.deleteDownloadPath).toBe(true);
    });

    it('last job to finish, but a sibling ended in ERROR: (true, true, false)', async () => {
      prisma.processJob.update.mockResolvedValue(
        completedJob({ movieId: null, episodeId: 3 }),
      );
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
        { id: 2, status: 'ERROR' },
        { id: 3, status: 'COMPLETED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });

      const result = await service.encodeCompleted(
        3,
        '/library/ep3.mkv',
        'ffmpeg …',
      );

      expect(result.removeTorrent).toBe(true);
      expect(result.deleteInputFile).toBe(true);
      expect(result.deleteDownloadPath).toBe(false);
    });

    it('last job to finish, every sibling COMPLETED, but hasUnmatchedFiles: (true, true, false)', async () => {
      prisma.processJob.update.mockResolvedValue(
        completedJob({ movieId: null, episodeId: 3 }),
      );
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
        { id: 2, status: 'COMPLETED' },
        { id: 3, status: 'COMPLETED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: true,
      });

      const result = await service.encodeCompleted(
        3,
        '/library/ep3.mkv',
        'ffmpeg …',
      );

      expect(result.removeTorrent).toBe(true);
      expect(result.deleteInputFile).toBe(true);
      expect(result.deleteDownloadPath).toBe(false);
    });
  });

  // Spec 038, REQ-5 REQ-8 T006: the worker retries a
  // report it could not deliver, so both mutations must tolerate a second
  // delivery for the same job, and a demoted source's report must not move
  // the title a newer upload has already taken over. Neither failure throws
  // — a second delivery would just notify the media server twice, and a
  // demoted source's report would silently drag the winner's title back to
  // ENCODING/COMPLETED/ERROR with no error anywhere.
  describe('encodeCompleted / encodeFailed — repeat delivery and demoted-source guard (REQ-5/REQ-8)', () => {
    beforeEach(() => {
      prisma.movie.update.mockResolvedValue({});
      prisma.episode.update.mockResolvedValue({});
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });
    });

    // Spec 038, AC-8
    it('a second encodeCompleted for the same job does not notify the media server again and leaves the row unchanged', async () => {
      const existing = {
        status: 'COMPLETED',
        outputFilePath: '/library/movie.mkv',
        sourceFile: { mediaSourceId: 10, mediaSource: { status: 'READY' } },
      };
      prisma.processJob.findUnique.mockResolvedValue(existing);
      prisma.processJob.update.mockResolvedValue({
        id: 1,
        movieId: 42,
        episodeId: null,
        sourceFile: { mediaSourceId: 10 },
      });

      const result = await service.encodeCompleted(
        1,
        '/library/movie.mkv',
        'ffmpeg …',
      );

      expect(mediaServer.notifyCreated).not.toHaveBeenCalled();
      expect(prisma.movie.update).not.toHaveBeenCalled();
      expect(prisma.episode.update).not.toHaveBeenCalled();
      // The cleanup verdict is still recomputed and returned on the retry —
      // the first verdict may never have reached the worker.
      expect(result.removeTorrent).toBe(true);
    });

    // Spec 038, AC-7
    it('encodeCompleted for a job whose MediaSource is ERROR leaves episode.status and filePath untouched', async () => {
      const existing = {
        status: 'ENCODING',
        outputFilePath: null,
        sourceFile: { mediaSourceId: 10, mediaSource: { status: 'ERROR' } },
      };
      prisma.processJob.findUnique.mockResolvedValue(existing);
      prisma.processJob.update.mockResolvedValue({
        id: 1,
        movieId: null,
        episodeId: 5,
        sourceFile: { mediaSourceId: 10 },
      });

      const result = await service.encodeCompleted(
        1,
        '/library/episode.mkv',
        'ffmpeg …',
      );

      expect(prisma.episode.update).not.toHaveBeenCalled();
      expect(prisma.movie.update).not.toHaveBeenCalled();
      // The job row itself still reports COMPLETED — only the title is left
      // alone. The worker must not be able to tell a demoted source's report
      // apart from an ordinary one by this return shape.
      expect(prisma.processJob.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'COMPLETED' }),
        }),
      );
      expect(result.message).toContain('completado');
    });

    // Same guard, the failure path: a demoted source's genuinely failed
    // encode must not fail the title the winner is still encoding.
    it('encodeFailed for a job whose MediaSource is ERROR leaves episode.status untouched', async () => {
      const existing = {
        sourceFile: { mediaSource: { status: 'ERROR' } },
      };
      prisma.processJob.findUnique.mockResolvedValue(existing);
      prisma.processJob.update.mockResolvedValue({
        id: 1,
        movieId: null,
        episodeId: 5,
      });

      await service.encodeFailed(
        1,
        'error.encode.corrupt_input',
        undefined,
        'ffmpeg exited 1',
      );

      expect(prisma.episode.update).not.toHaveBeenCalled();
      expect(prisma.movie.update).not.toHaveBeenCalled();
      expect(prisma.processJob.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'ERROR' }),
        }),
      );
    });
  });

  // A delivered file that never asks for its subtitle search leaves an opted-in title with no
  // subtitles and no error anywhere; one that asks twice (a repeat report) or for a demoted source
  // starts a search against a file the title no longer holds (Article IX, Spec 103, REQ-4).
  describe('encodeCompleted — subtitle search request (Spec 103, REQ-4)', () => {
    beforeEach(() => {
      prisma.movie.update.mockResolvedValue({});
      prisma.episode.update.mockResolvedValue({});
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });
    });

    const deliver = async (
      existing: {
        status: string;
        outputFilePath: string | null;
        sourceStatus: string;
      },
      updated: { movieId: number | null; episodeId: number | null },
    ) => {
      prisma.processJob.findUnique.mockResolvedValue({
        status: existing.status,
        outputFilePath: existing.outputFilePath,
        sourceFile: {
          mediaSourceId: 10,
          mediaSource: { status: existing.sourceStatus },
        },
      });
      prisma.processJob.update.mockResolvedValue({
        id: 1,
        ...updated,
        sourceFile: { mediaSourceId: 10 },
      });
      return service.encodeCompleted(1, '/library/out.mkv', 'ffmpeg');
    };

    it('requests a search once for a real film delivery, after the media server was notified', async () => {
      await deliver(
        { status: 'ENCODING', outputFilePath: null, sourceStatus: 'READY' },
        { movieId: 42, episodeId: null },
      );

      expect(subtitleSearchRequest.requestFor).toHaveBeenCalledTimes(1);
      expect(subtitleSearchRequest.requestFor).toHaveBeenCalledWith({
        kind: 'movie',
        id: 42,
      });
      expect(
        mediaServer.notifyCreated.mock.invocationCallOrder[0],
      ).toBeLessThan(
        subtitleSearchRequest.requestFor.mock.invocationCallOrder[0],
      );
    });

    it('requests an episode search for an episode delivery', async () => {
      await deliver(
        { status: 'ENCODING', outputFilePath: null, sourceStatus: 'READY' },
        { movieId: null, episodeId: 7 },
      );

      expect(subtitleSearchRequest.requestFor).toHaveBeenCalledWith({
        kind: 'episode',
        id: 7,
      });
    });

    it('does not request a search on a repeated report of the same delivery', async () => {
      await deliver(
        {
          status: 'COMPLETED',
          outputFilePath: '/library/out.mkv',
          sourceStatus: 'READY',
        },
        { movieId: 42, episodeId: null },
      );

      expect(subtitleSearchRequest.requestFor).not.toHaveBeenCalled();
    });

    // Spec 108, REQ-3
    it('requests a library track read for a real delivery, and not for a repeat or a demoted source', async () => {
      await deliver(
        { status: 'ENCODING', outputFilePath: null, sourceStatus: 'READY' },
        { movieId: 42, episodeId: null },
      );
      expect(libraryProbeQueue.request).toHaveBeenCalledWith({ movieId: 42 });

      libraryProbeQueue.request.mockClear();
      await deliver(
        { status: 'ENCODING', outputFilePath: null, sourceStatus: 'READY' },
        { movieId: null, episodeId: 7 },
      );
      expect(libraryProbeQueue.request).toHaveBeenCalledWith({ episodeId: 7 });

      libraryProbeQueue.request.mockClear();
      await deliver(
        {
          status: 'COMPLETED',
          outputFilePath: '/library/out.mkv',
          sourceStatus: 'READY',
        },
        { movieId: 42, episodeId: null },
      );
      await deliver(
        { status: 'ENCODING', outputFilePath: null, sourceStatus: 'ERROR' },
        { movieId: 42, episodeId: null },
      );
      expect(libraryProbeQueue.request).not.toHaveBeenCalled();
    });

    it('does not request a search for a demoted source', async () => {
      await deliver(
        { status: 'ENCODING', outputFilePath: null, sourceStatus: 'ERROR' },
        { movieId: 42, episodeId: null },
      );

      expect(subtitleSearchRequest.requestFor).not.toHaveBeenCalled();
    });
  });

  // Spec 095, REQ-13 REQ-14 REQ-15. The silent failures: a discarded file being encoded anyway
  // because the worker dequeued it before the cancel landed, a stale progress or failure report
  // resurrecting a discarded row, and a late completion being thrown away (the output exists on
  // disk, so the row must say COMPLETED). None of these throws without the guards.
  describe('reports for a DISCARDED job (095)', () => {
    it('encodeStarted refuses a DISCARDED job with error.encode.discarded and leaves the row', async () => {
      prisma.processJob.updateMany.mockResolvedValue({ count: 0 });
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'DISCARDED',
        movieId: null,
        episodeId: 5,
      });

      await expect(service.encodeStarted(1)).rejects.toMatchObject({
        response: { i18n: { key: 'error.encode.discarded' } },
      });

      expect(prisma.processJob.updateMany).toHaveBeenCalledWith({
        where: {
          id: 1,
          status: { notIn: ['DISCARDED', 'STOPPED', 'COMPLETED'] },
        },
        data: { status: 'ENCODING' },
      });
      expect(prisma.processJob.update).not.toHaveBeenCalled();
      expect(titleStatus.recomputeEpisode).not.toHaveBeenCalled();
    });

    it('encodeProgress writes only where the job is ENCODING', async () => {
      await service.encodeProgress(1, 50, 1.5);

      expect(prisma.processJob.updateMany).toHaveBeenCalledWith({
        where: { id: 1, status: 'ENCODING' },
        data: { progress: 50, encodeSpeed: 1.5 },
      });
      expect(prisma.processJob.update).not.toHaveBeenCalled();
    });

    it('encodeFailed on a DISCARDED job writes nothing and recomputes nothing', async () => {
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'DISCARDED',
        sourceFile: { mediaSource: { status: 'SCANNED' } },
      });

      await service.encodeFailed(
        1,
        'error.encode.corrupt_input',
        undefined,
        'ffmpeg exited 1',
      );

      expect(prisma.processJob.update).not.toHaveBeenCalled();
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
      expect(titleStatus.recomputeEpisode).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });

    it('encodeCompleted on a DISCARDED job lands COMPLETED', async () => {
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'DISCARDED',
        outputFilePath: null,
        sourceFile: { mediaSourceId: 10, mediaSource: { status: 'SCANNED' } },
      });
      prisma.processJob.update.mockResolvedValue({
        id: 1,
        movieId: null,
        episodeId: 5,
        sourceFile: { mediaSourceId: 10 },
      });
      prisma.episode.update.mockResolvedValue({});
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });

      await service.encodeCompleted(1, '/library/ep.mkv', 'ffmpeg …');

      expect(prisma.processJob.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'COMPLETED' }),
        }),
      );
    });

    it('encodeCompleted tells the worker to delete the folder when siblings are COMPLETED and DISCARDED', async () => {
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'ENCODING',
        outputFilePath: null,
        sourceFile: { mediaSourceId: 10, mediaSource: { status: 'SCANNED' } },
      });
      prisma.processJob.update.mockResolvedValue({
        id: 1,
        movieId: null,
        episodeId: 5,
        sourceFile: { mediaSourceId: 10 },
      });
      prisma.episode.update.mockResolvedValue({});
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
        { id: 2, status: 'DISCARDED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });

      const result = await service.encodeCompleted(
        1,
        '/library/ep.mkv',
        'ffmpeg …',
      );

      expect(result.removeTorrent).toBe(true);
      expect(result.deleteDownloadPath).toBe(true);
    });
  });

  // A BullMQ job whose lock expired (host stall) is redelivered after its encode already
  // delivered: the rerun finds its input deleted and its failure turned the COMPLETED row into
  // ERROR, leaving a delivered title with a failed download whose Play re-downloads it.
  describe('reports for a COMPLETED job redelivered by the queue', () => {
    it('encodeStarted refuses a COMPLETED job with error.encode.already_completed and leaves the row', async () => {
      prisma.processJob.updateMany.mockResolvedValue({ count: 0 });
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'COMPLETED',
        movieId: 9,
        episodeId: null,
      });

      await expect(service.encodeStarted(1)).rejects.toMatchObject({
        response: { i18n: { key: 'error.encode.already_completed' } },
      });

      expect(prisma.processJob.update).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });

    it('encodeFailed on a COMPLETED job writes nothing and recomputes nothing', async () => {
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'COMPLETED',
        sourceFile: { mediaSource: { status: 'SCANNED' } },
      });

      await service.encodeFailed(
        1,
        'error.encode.probe_failed',
        undefined,
        'No such file or directory',
      );

      expect(prisma.processJob.update).not.toHaveBeenCalled();
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });
  });

  // Spec 097, REQ-7 REQ-8. The silent failures: a stopped job being encoded anyway because the worker
  // dequeued it before the cancel landed, a late failure report turning it into ERROR, and a late
  // completion being thrown away although the file is already in the library. None of these throws.
  describe('reports for a STOPPED job (097)', () => {
    it('encodeStarted refuses a STOPPED job with error.encode.stopped and leaves the row', async () => {
      prisma.processJob.updateMany.mockResolvedValue({ count: 0 });
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'STOPPED',
        movieId: 9,
        episodeId: null,
      });

      await expect(service.encodeStarted(1)).rejects.toMatchObject({
        response: { i18n: { key: 'error.encode.stopped' } },
      });

      expect(prisma.processJob.update).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });

    it('encodeFailed on a STOPPED job writes nothing and recomputes nothing', async () => {
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'STOPPED',
        sourceFile: { mediaSource: { status: 'SCANNED' } },
      });

      await service.encodeFailed(
        1,
        'error.encode.corrupt_input',
        undefined,
        'ffmpeg exited 1',
      );

      expect(prisma.processJob.update).not.toHaveBeenCalled();
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });

    it('encodeCompleted on a STOPPED job lands COMPLETED', async () => {
      prisma.processJob.findUnique.mockResolvedValue({
        status: 'STOPPED',
        outputFilePath: null,
        sourceFile: { mediaSourceId: 10, mediaSource: { status: 'SCANNED' } },
      });
      prisma.processJob.update.mockResolvedValue({
        id: 1,
        movieId: null,
        episodeId: 5,
        sourceFile: { mediaSourceId: 10 },
      });
      prisma.episode.update.mockResolvedValue({});
      prisma.processJob.findMany.mockResolvedValue([
        { id: 1, status: 'COMPLETED' },
      ]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        hasUnmatchedFiles: false,
      });

      await service.encodeCompleted(1, '/library/ep.mkv', 'ffmpeg …');

      expect(prisma.processJob.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'COMPLETED' }),
        }),
      );
    });
  });

  // downloadRemove is the only path that reaches the torrent client's own
  // delete-files option. This exists because a silently-flipped default
  // here would delete files through a path with no isInsideRoot guard in
  // front of it — see spec.md's "downloadRemove(deleteFiles: false) looks
  // like a regression" note in plan.md.
  describe('downloadRemove — deleteFiles forwarding', () => {
    it('forwards deleteFiles: false to torrentClient.remove unchanged', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 10,
        infoHash: 'abc123',
      });

      await service.downloadRemove(10, false);

      expect(torrentClient.remove).toHaveBeenCalledWith('abc123', false);
    });

    it('defaults deleteFiles to true when the caller omits it', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 10,
        infoHash: 'abc123',
      });

      await service.downloadRemove(10);

      expect(torrentClient.remove).toHaveBeenCalledWith('abc123', true);
    });
  });

  // The loser sweep itself moved to DownloadsService.unwindLosingSiblings
  // (Spec 091, REQ-1 REQ-2 REQ-3; see downloads.service.spec.ts for its own
  // suite). What is owed here is that downloadRemove still delegates to it
  // — including for a winner with no infoHash, which is the exact hole
  // Spec 091 closes: an upload winner used to never reach the sweep at all.
  describe('downloadRemove — delegates the loser sweep to DownloadsService', () => {
    it('calls unwindLosingSiblings and still answers the not-a-torrent string for a LOCAL_FILE winner', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 20,
        infoHash: null,
        movieId: 8,
      });

      const result = await service.downloadRemove(20, false);

      expect(result).toBe('omitido: mediaSource 20 no es un torrent');
      expect(torrentClient.remove).not.toHaveBeenCalled();
      expect(downloads.unwindLosingSiblings).toHaveBeenCalledWith({
        id: 20,
        infoHash: null,
        movieId: 8,
      });
    });

    it('calls unwindLosingSiblings for a torrent winner too, after its own remove', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 10,
        infoHash: 'winner-hash',
        movieId: 7,
      });

      const result = await service.downloadRemove(10, false);

      expect(result).toBe('removido: mediaSource 10');
      expect(torrentClient.remove).toHaveBeenCalledWith('winner-hash', false);
      expect(downloads.unwindLosingSiblings).toHaveBeenCalledWith({
        id: 10,
        infoHash: 'winner-hash',
        movieId: 7,
      });
    });
  });

  // Spec 054: reconcileOrphanedEncodes is the boot
  // reconciliation for a ProcessJob a dead worker left in ENCODING. Every
  // case below defends against a failure that leaves the row looking healthy
  // (QUEUED, or just ENCODING) while nothing ever runs it again, since
  // Spec 054, NFR-6 REQ-2 mean this method is the only place that ever touches these
  // rows and there is no watchdog behind it.
  describe('reconcileOrphanedEncodes', () => {
    const orphan = (overrides: Partial<Record<string, unknown>> = {}) => ({
      id: 1,
      movieId: 1,
      episodeId: null,
      recoveryCount: 0,
      movie: { filePath: null, mediaServerPresentAt: null },
      episode: null,
      sourceFile: { mediaSource: { status: 'DOWNLOADING' } },
      ...overrides,
    });

    // Spec 105, NFR-2
    it('fails the translations the worker was extracting, even with no orphaned encode', async () => {
      prisma.processJob.findMany.mockResolvedValue([]);

      await service.reconcileOrphanedEncodes();

      expect(subtitleTranslations.reconcileOrphans).toHaveBeenCalledTimes(1);
    });

    // Spec 182, NFR-5
    it('reconciles the library cover check on worker boot', async () => {
      prisma.processJob.findMany.mockResolvedValue([]);

      await service.reconcileOrphanedEncodes();

      expect(musicCoverCheck.reconcileOrphans).toHaveBeenCalledTimes(1);
    });

    // Spec 123, NFR-4
    it('re-enqueues library tag items on worker boot even with no orphaned encode', async () => {
      prisma.processJob.findMany.mockResolvedValue([]);

      await service.reconcileOrphanedEncodes();

      expect(libraryTags.requeueAfterWorkerBoot).toHaveBeenCalledTimes(1);
    });

    // Spec 107, NFR-2: BullMQ ignores an add whose jobId still exists, so a probe
    // re-queued with add before remove is silently dropped and the search sits
    // WAITING forever with no error anywhere.
    describe('interrupted subtitle probes', () => {
      beforeEach(() => {
        prisma.processJob.findMany.mockResolvedValue([]);
      });

      it('removes the stale probe before adding it again for a search with probeCount 1', async () => {
        prisma.subtitleSearch.findMany.mockResolvedValue([{ id: 7 }]);
        const order: string[] = [];
        probeQueue.removeProbe.mockImplementation(async () => {
          order.push('remove');
        });
        probeQueue.addProbe.mockImplementation(async () => {
          order.push('add');
        });

        await service.reconcileOrphanedEncodes();

        expect(prisma.subtitleSearch.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { status: 'WAITING', probeCount: 1 },
          }),
        );
        expect(probeQueue.removeProbe).toHaveBeenCalledWith(7);
        expect(probeQueue.addProbe).toHaveBeenCalledWith({
          subtitleSearchId: 7,
        });
        expect(order).toEqual(['remove', 'add']);
      });

      it('fails a WAITING search with probeCount >= 2 as interrupted', async () => {
        await service.reconcileOrphanedEncodes();

        expect(prisma.subtitleSearch.updateMany).toHaveBeenCalledWith({
          where: { status: 'WAITING', probeCount: { gte: 2 } },
          data: {
            status: 'FAILED',
            errorKey: ERROR_KEYS.SUBTITLE_SEARCH_INTERRUPTED,
            finishedAt: expect.any(Date),
          },
        });
      });

      it('leaves a search with probeCount 0 alone', async () => {
        await service.reconcileOrphanedEncodes();

        expect(probeQueue.removeProbe).not.toHaveBeenCalled();
        expect(probeQueue.addProbe).not.toHaveBeenCalled();
      });
    });

    it('writes nothing and returns 0 when there is no orphaned job (NFR-6)', async () => {
      prisma.processJob.findMany.mockResolvedValue([]);

      const result = await service.reconcileOrphanedEncodes();

      expect(result).toBe(0);
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
      expect(encodeQueue.removeEncode).not.toHaveBeenCalled();
      expect(encodeQueue.addEncode).not.toHaveBeenCalled();
    });

    // The single most likely bug in the feature (../plan.md § Risks):
    // addEncode without a preceding removeEncode is a silent no-op against
    // BullMQ's existing `job-<id>` entry, so a job flipped to QUEUED
    // afterwards never actually runs again — nothing anywhere errors.
    it('withdraws the old queue entry before re-adding it, for a requeued job', async () => {
      prisma.processJob.findMany.mockResolvedValue([orphan({ id: 42 })]);

      await service.reconcileOrphanedEncodes();

      expect(encodeQueue.removeEncode).toHaveBeenCalledWith(42);
      expect(encodeQueue.addEncode).toHaveBeenCalledWith({ processJobId: 42 });
      const removeOrder = encodeQueue.removeEncode.mock.invocationCallOrder[0];
      const addOrder = encodeQueue.addEncode.mock.invocationCallOrder[0];
      expect(removeOrder).toBeLessThan(addOrder);
    });

    // Reproduces sourceScanned's ordering: QUEUED must only be reached after
    // a confirmed enqueue. Flipping the row first would claim the job is
    // queued against a queue that never received it.
    it('leaves a job WAITING, never QUEUED, when addEncode throws', async () => {
      prisma.processJob.findMany.mockResolvedValue([orphan({ id: 7 })]);
      encodeQueue.addEncode.mockRejectedValueOnce(
        new Error('redis unreachable'),
      );

      await service.reconcileOrphanedEncodes();

      const waitingCall = prisma.processJob.updateMany.mock.calls.find(
        (call) => call[0].data.status === 'WAITING',
      );
      expect(waitingCall).toBeDefined();
      expect(waitingCall![0].where.id.in).toContain(7);

      const queuedCall = prisma.processJob.updateMany.mock.calls.find(
        (call) => call[0].data.status === 'QUEUED',
      );
      expect(queuedCall).toBeUndefined();
    });

    it('resets progress/encodeSpeed and increments recoveryCount for a requeued job (REQ-3)', async () => {
      prisma.processJob.findMany.mockResolvedValue([
        orphan({ id: 5, recoveryCount: 0 }),
      ]);

      await service.reconcileOrphanedEncodes();

      const waitingCall = prisma.processJob.updateMany.mock.calls.find(
        (call) => call[0].data.status === 'WAITING',
      );
      expect(waitingCall![0].data).toMatchObject({
        status: 'WAITING',
        progress: 0,
        encodeSpeed: null,
        recoveryCount: { increment: 1 },
      });
    });

    // Spec 054, REQ-4
    it('fails a job at the allowance with the exhaustion key instead of requeuing it, and does not grow its counter', async () => {
      prisma.processJob.findMany.mockResolvedValue([
        orphan({
          id: 9,
          recoveryCount: 1,
          movieId: 3,
          movie: { status: 'ENCODING' },
        }),
      ]);

      const result = await service.reconcileOrphanedEncodes();

      expect(result).toBe(1);
      expect(encodeQueue.removeEncode).not.toHaveBeenCalled();
      expect(encodeQueue.addEncode).not.toHaveBeenCalled();
      expect(prisma.processJob.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [9] } },
        data: {
          status: 'ERROR',
          errorKey: ERROR_KEYS.PROCESS_JOB_RECOVERY_EXHAUSTED,
          errorMessage: expect.any(String),
          encodeSpeed: null,
        },
      });
      // Same propagation encodeFailed performs — the title must not sit at
      // "encoding" once its ProcessJob is a permanent ERROR.
      expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(3);
      // No call anywhere touches recoveryCount for this job.
      for (const call of prisma.processJob.updateMany.mock.calls) {
        if (call[0].where.id.in.includes(9)) {
          expect(call[0].data.recoveryCount).toBeUndefined();
        }
      }
    });

    // Spec 054, REQ-5
    it('skips a job whose source row is missing, without consuming the allowance', async () => {
      prisma.processJob.findMany.mockResolvedValue([
        orphan({ id: 1, sourceFile: { mediaSource: null } }),
      ]);

      const result = await service.reconcileOrphanedEncodes();

      expect(result).toBe(1);
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
      expect(encodeQueue.addEncode).not.toHaveBeenCalled();
    });

    // Spec 054, REQ-5
    it('skips a job whose source has been demoted to ERROR, without consuming the allowance', async () => {
      prisma.processJob.findMany.mockResolvedValue([
        orphan({ id: 2, sourceFile: { mediaSource: { status: 'ERROR' } } }),
      ]);

      const result = await service.reconcileOrphanedEncodes();

      expect(result).toBe(1);
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
      expect(encodeQueue.addEncode).not.toHaveBeenCalled();
    });

    // Spec 054, REQ-5
    it('skips a job whose target is already possessed, without consuming the allowance', async () => {
      prisma.processJob.findMany.mockResolvedValue([
        orphan({
          id: 3,
          movie: {
            filePath: '/media/movies/x.mkv',
            mediaServerPresentAt: null,
          },
        }),
      ]);

      const result = await service.reconcileOrphanedEncodes();

      expect(result).toBe(1);
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
      expect(encodeQueue.addEncode).not.toHaveBeenCalled();
    });

    it('skips an episode-owned job whose target is already possessed', async () => {
      prisma.processJob.findMany.mockResolvedValue([
        orphan({
          id: 4,
          movieId: null,
          movie: null,
          episodeId: 8,
          episode: { filePath: null, mediaServerPresentAt: new Date() },
        }),
      ]);

      const result = await service.reconcileOrphanedEncodes();

      expect(result).toBe(1);
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
    });

    // Spec 101, NFR-3: a worker that died mid-remux leaves its embed RUNNING and
    // nothing else ever looks at it, so the row reads "embedding…" forever with
    // no error anywhere. Only RUNNING may be failed: a QUEUED embed is still in
    // Redis and a COMPLETED one is history.
    describe('subtitle embeds (Spec 101, NFR-3)', () => {
      it('fails only SYNCING and RUNNING embeds, with the interrupted key and a finishedAt', async () => {
        prisma.processJob.findMany.mockResolvedValue([]);

        await service.reconcileOrphanedEncodes();

        expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledTimes(1);
        expect(prisma.subtitleEmbed.updateMany).toHaveBeenCalledWith({
          where: { status: { in: ['SYNCING', 'RUNNING'] } },
          data: {
            status: 'FAILED',
            errorKey: ERROR_KEYS.SUBTITLE_EMBED_INTERRUPTED,
            finishedAt: expect.any(Date) as Date,
          },
        });
      });

      it('still returns the encode count, not the embed count', async () => {
        prisma.subtitleEmbed.updateMany.mockResolvedValue({ count: 5 });
        prisma.processJob.findMany.mockResolvedValue([
          orphan({ id: 2, sourceFile: { mediaSource: { status: 'ERROR' } } }),
        ]);

        await expect(service.reconcileOrphanedEncodes()).resolves.toBe(1);
      });
    });

    // A subtitle-sync attempt left RUNNING by a worker that died is never reported on again: the
    // search would wait six hours for a backstop on every crash (Article IX, Spec 103, NFR-4).
    describe('subtitle sync attempts (Spec 103, NFR-4)', () => {
      it('fails only RUNNING attempts, with the interrupted key and a finishedAt', async () => {
        prisma.processJob.findMany.mockResolvedValue([]);

        await service.reconcileOrphanedEncodes();

        expect(prisma.subtitleSearchAttempt.updateMany).toHaveBeenCalledWith({
          where: { status: 'RUNNING' },
          data: {
            status: 'FAILED',
            reasonKey: ERROR_KEYS.SUBTITLE_SEARCH_INTERRUPTED,
            finishedAt: expect.any(Date) as Date,
          },
        });
      });
    });
  });
});
