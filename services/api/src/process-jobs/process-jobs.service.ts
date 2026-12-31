import {
  cleanupDecision,
  hasPossession,
} from '@/pipeline-status/pipeline-status';
import { Injectable } from '@nestjs/common';
import { LanguageTrackKind } from '@prisma/client';
import { SubtitleTranslationDriver } from '@/subtitle-translation/subtitle-translation.driver';
import { PrismaService } from '@/prisma/prisma.service';
import { QbittorrentClient } from '@/clients/torrent/client';
import { SettingsService } from '@/settings/settings.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaServerService } from '@/media-server/media-server.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { EncodeQueueService } from '@/queue/encode-queue.service';
import { LibraryProbeQueueService } from '@/queue/library-probe-queue.service';
import { SubtitleProbeQueueService } from '@/queue/subtitle-probe-queue.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { MESSAGES_EN } from '@/i18n/messages.en';
import { EncodeJobDetails } from './entities/encode-job-details.entity';
import { ContentKind } from '@/media/entities/content-kind.enum';
import { resolveAllowedSubtitleFormats } from '@/settings/subtitle-formats';
import { resolveEffectiveGrainMode } from '@/settings/grain-mode';
import {
  COMPRESSION_RESOLUTIONS,
  DEFAULT_COMPRESSION_RESOLUTION,
} from '@/settings/settings.catalog';
import { TitleStatusService } from '@/title-status/title-status.service';
import { DownloadsService } from '@/downloads/downloads.service';
import { wantsVariantDetection } from '@/languages/variant-opt-in';
import { LanguagesService } from '@/languages/languages.service';
import { LibraryTagsService } from '@/library-tags/library-tags.service';
import { MusicConversionService } from '@/music-acquisition/music-conversion.service';
import { MusicFilingService } from '@/music-acquisition/music-filing.service';
import { MusicTorrentService } from '@/music-acquisition/music-torrent.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { MusicCleanService } from '@/music-clean/music-clean.service';
import { MusicCoverCheckService } from '@/music-acquisition/music-cover-check.service';
import { MusicAlbumGainService } from '@/music-acquisition/music-album-gain.service';
import { MusicDeviceRebuildService } from '@/music-devices/music-device-rebuild.service';
import { SubtitleSearchRequestService } from '@/subtitle-search/subtitle-search-request.service';

// Spec 054, REQ-4
const RECOVERY_ALLOWANCE = 1;

type AllowedLanguages = {
  audioIso3Codes: string[];
  audioTags: string[];
  subtitleIso3Codes: string[];
  subtitleTags: string[];
  audioVariantDetection: boolean;
  subtitleVariantDetection: boolean;
  allowMissingOriginalAudio: boolean;
};

type OwnerLanguageRows = Array<{
  kind: LanguageTrackKind;
  language: { tag: string; iso3: string };
}>;

@Injectable()
export class ProcessJobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly torrentClient: QbittorrentClient,
    private readonly settings: SettingsService,
    private readonly mediaRoots: MediaRootsService,
    private readonly mediaServer: MediaServerService,
    private readonly mediaCapabilities: MediaCapabilitiesService,
    // Spec 054, T005
    private readonly encodeQueue: EncodeQueueService,
    // Spec 089, REQ-1 REQ-2 REQ-3 REQ-4
    private readonly titleStatus: TitleStatusService,
    // Spec 091, REQ-3 NFR-4
    private readonly downloads: DownloadsService,
    // Spec 103, REQ-4
    private readonly subtitleSearchRequest: SubtitleSearchRequestService,
    // Spec 107, T009
    private readonly subtitleProbeQueue: SubtitleProbeQueueService,
    // Spec 108, T005
    private readonly libraryProbeQueue: LibraryProbeQueueService,
    // Spec 110, REQ-3 REQ-4
    private readonly languages: LanguagesService,
    // Spec 123, NFR-4
    private readonly libraryTags: LibraryTagsService,
    // Spec 127, NFR-2
    private readonly musicConversion: MusicConversionService,
    // Spec 128, NFR-4
    private readonly musicFiling: MusicFilingService,
    // Spec 131, NFR-3
    private readonly musicTorrents: MusicTorrentService,
    // Spec 144, NFR-4
    private readonly musicRetag: MusicRetagService,
    private readonly musicAlbumGain: MusicAlbumGainService,
    // Spec 146, NFR-2
    private readonly musicClean: MusicCleanService,
    // Spec 156, NFR-8
    private readonly musicDeviceRebuild: MusicDeviceRebuildService,
    // Spec 105, NFR-2
    private readonly subtitleTranslations: SubtitleTranslationDriver,
    // Spec 182, NFR-5
    private readonly musicCoverCheck: MusicCoverCheckService,
  ) {}

  async getEncodeJobDetails(id: number): Promise<EncodeJobDetails> {
    const processJob = await this.prisma.processJob.findUnique({
      where: { id },
      include: {
        sourceFile: { include: { mediaSource: true } },
        movie: true,
        episode: { include: { season: { include: { show: true } } } },
      },
    });

    if (!processJob) {
      throw i18nError.notFound(ERROR_KEYS.PROCESS_JOB_NOT_FOUND, { id });
    }

    const mediaSource = processJob.sourceFile.mediaSource;
    const settingsMap = await this.settings.getMap();
    // Spec 032, REQ-7
    const compressionEnabled = settingsMap['compression_enabled'] !== 'false';
    // Spec 058, REQ-4
    const storedResolution = settingsMap['compression_resolution'];
    const compressionResolution = (
      COMPRESSION_RESOLUTIONS as readonly string[]
    ).includes(storedResolution)
      ? storedResolution
      : DEFAULT_COMPRESSION_RESOLUTION;
    const base = {
      id: processJob.id,
      status: processJob.status,
      inputFilePath: processJob.sourceFile.filePath,
      mediaSourceId: mediaSource.id,
      sourceKind: mediaSource.kind,
      infoHash: mediaSource.infoHash,
      downloadPath: mediaSource.downloadPath,
      downloadsRoot: await this.mediaRoots.resolveFromRoot('downloads', '.'),
      compressionEnabled,
      compressionResolution,
      // Spec 098, REQ-2
      dubTrimEnabled: settingsMap['dub_trim_enabled'] === 'true',
      // Spec 099, REQ-2
      streamEndTrimEnabled: settingsMap['stream_end_trim_enabled'] === 'true',
      allowedSubtitleFormats: resolveAllowedSubtitleFormats(settingsMap),
      libraryLayout: this.mediaServer.resolveLibraryLayout(settingsMap),
    };

    if (processJob.movie) {
      const { movie } = processJob;
      const original = await this.resolveOriginalLanguage(
        movie.originalLanguage,
      );
      const {
        audioIso3Codes: allowedAudioLanguagesIso3,
        audioTags: allowedAudioLanguageTags,
        subtitleIso3Codes: allowedSubtitleLanguagesIso3,
        subtitleTags: allowedSubtitleLanguageTags,
        audioVariantDetection,
        subtitleVariantDetection,
        allowMissingOriginalAudio,
      } = await this.mergeMovieAllowedLanguages(movie.id, original);
      // Spec 048, REQ-12; Spec 048, REQ-13
      const outputSettingKey =
        movie.isShort && (await this.mediaCapabilities.isShortsEnabled())
          ? 'path_shorts'
          : 'path_movies';
      return {
        ...base,
        kind: 'MOVIE',
        // Spec 177, REQ-13 REQ-14
        compressionEnabled: compressionEnabled && !movie.skipEncode,
        tmdbId: movie.tmdbId,
        title: movie.title,
        year: movie.releaseDate?.getFullYear() ?? null,
        originalLanguage: movie.originalLanguage,
        originalLanguageIso3: original.iso3,
        // Prisma's generated `$Enums.ContentKind` is a string-literal union,
        // not the nominal TS enum `registerEnumType` needs for the GraphQL
        // field — same cross-boundary cast `preferences.resolver.ts` uses for
        // `LanguageTrackKind`, just in the opposite (read) direction.
        contentKind: movie.contentKind as unknown as ContentKind,
        // 092-film-grain-optimization: the film's own override over the
        // installation switch, off the same settingsMap read above.
        grainMode: resolveEffectiveGrainMode(movie.grainMode, settingsMap),
        // Spec 094, REQ-12
        isShort: movie.isShort,
        seasonNumber: null,
        episodeNumber: null,
        episodeTitle: null,
        outputRoot: await this.resolveOutputRoot(outputSettingKey),
        allowedAudioLanguagesIso3,
        allowedAudioLanguageTags,
        allowedSubtitleLanguagesIso3,
        allowedSubtitleLanguageTags,
        audioVariantDetection,
        subtitleVariantDetection,
        // Spec 137, REQ-6
        allowMissingOriginalAudio,
      };
    }

    if (processJob.episode) {
      const { episode } = processJob;
      const { show } = episode.season;
      const original = await this.resolveOriginalLanguage(
        show.originalLanguage,
      );
      const {
        audioIso3Codes: allowedAudioLanguagesIso3,
        audioTags: allowedAudioLanguageTags,
        subtitleIso3Codes: allowedSubtitleLanguagesIso3,
        subtitleTags: allowedSubtitleLanguageTags,
        audioVariantDetection,
        subtitleVariantDetection,
        allowMissingOriginalAudio,
      } = await this.mergeShowAllowedLanguages(show.id, original);
      return {
        ...base,
        kind: 'EPISODE',
        // Spec 177, REQ-11 REQ-13 REQ-14
        compressionEnabled: compressionEnabled && !show.skipEncode,
        tmdbId: show.tmdbId,
        title: show.title,
        year: show.releaseDate?.getFullYear() ?? null,
        originalLanguage: show.originalLanguage,
        originalLanguageIso3: original.iso3,
        contentKind: show.contentKind as unknown as ContentKind,
        // 092-film-grain-optimization: an episode is never classified on
        // its own — it reads its series' grainMode, exactly as contentKind
        // does above.
        grainMode: resolveEffectiveGrainMode(show.grainMode, settingsMap),
        // Spec 094, REQ-12
        isShort: false,
        seasonNumber: episode.season.seasonNumber,
        episodeNumber: episode.episodeNumber,
        episodeTitle: episode.title,
        outputRoot: await this.resolveOutputRoot('path_shows'),
        allowedAudioLanguagesIso3,
        allowedAudioLanguageTags,
        allowedSubtitleLanguagesIso3,
        allowedSubtitleLanguageTags,
        audioVariantDetection,
        subtitleVariantDetection,
        // Spec 137, REQ-6
        allowMissingOriginalAudio,
      };
    }

    throw new Error(`El processJob ${id} no tiene movie ni episode asociado`);
  }

  private async resolveOutputRoot(
    settingKey: 'path_movies' | 'path_shows' | 'path_shorts',
  ): Promise<string> {
    const config = await this.settings.getMap();
    const relPath = config[settingKey];
    if (relPath === undefined) {
      throw i18nError.notFound(ERROR_KEYS.SETTING_MISSING, { key: settingKey });
    }
    return this.mediaRoots.resolveFromRoot('library', relPath);
  }

  private async resolveOriginalLanguage(
    originalLanguageIso2: string,
  ): Promise<{ tag: string; iso3: string }> {
    const language = await this.prisma.language.findUnique({
      where: { tag: originalLanguageIso2 },
    });
    if (!language) {
      return { tag: 'en', iso3: 'eng' };
    }
    return { tag: language.tag, iso3: language.iso3 };
  }

  // Spec 029, REQ-3 REQ-8; Spec 030, REQ-8; Spec 030, AC-9; Spec 039, REQ-5; Spec 042, REQ-1 REQ-2
  private async mergeMovieAllowedLanguages(
    movieId: number,
    original: { tag: string; iso3: string },
  ): Promise<AllowedLanguages> {
    const owners = await this.prisma.userMovie.findMany({
      where: { movieId },
      select: {
        // Spec 137, REQ-6
        allowMissingOriginalAudio: true,
        languages: {
          select: {
            kind: true,
            language: { select: { tag: true, iso3: true } },
          },
        },
        user: {
          select: {
            audioVariantDetection: true,
            languages: {
              select: {
                kind: true,
                language: { select: { tag: true, iso3: true } },
              },
            },
          },
        },
      },
    });

    return this.collectAllowedLanguages(original, owners);
  }

  private async mergeShowAllowedLanguages(
    showId: number,
    original: { tag: string; iso3: string },
  ): Promise<AllowedLanguages> {
    const owners = await this.prisma.userShow.findMany({
      where: { showId },
      select: {
        // Spec 137, REQ-6
        allowMissingOriginalAudio: true,
        languages: {
          select: {
            kind: true,
            language: { select: { tag: true, iso3: true } },
          },
        },
        user: {
          select: {
            audioVariantDetection: true,
            languages: {
              select: {
                kind: true,
                language: { select: { tag: true, iso3: true } },
              },
            },
          },
        },
      },
    });

    return this.collectAllowedLanguages(original, owners);
  }

  // Spec 030, REQ-2
  private async resolveDefaultLanguages(): Promise<
    Array<{ tag: string; iso3: string }>
  > {
    const config = await this.settings.getMap();
    const rawValue = config['default_languages'];
    if (!rawValue) return [];

    const tags = rawValue
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);
    if (tags.length === 0) return [];

    const rows = await this.prisma.language.findMany({
      where: { tag: { in: tags } },
    });
    const byTag = new Map(rows.map((row) => [row.tag, row.iso3]));

    return tags
      .map((tag) => {
        const iso3 = byTag.get(tag);
        return iso3 === undefined ? null : { tag, iso3 };
      })
      .filter(
        (entry): entry is { tag: string; iso3: string } => entry !== null,
      );
  }

  // Spec 039, REQ-5; Spec 042, REQ-1 REQ-2
  private async collectAllowedLanguages(
    original: { tag: string; iso3: string },
    owners: Array<{
      allowMissingOriginalAudio: boolean;
      languages: OwnerLanguageRows;
      user: { audioVariantDetection: boolean; languages: OwnerLanguageRows };
    }>,
  ): Promise<AllowedLanguages> {
    const audioIso3Codes = new Set<string>([original.iso3]);
    const audioTags = new Set<string>([original.tag]);
    const subtitleIso3Codes = new Set<string>([original.iso3]);
    const subtitleTags = new Set<string>([original.tag]);

    for (const defaultLanguage of await this.resolveDefaultLanguages()) {
      audioIso3Codes.add(defaultLanguage.iso3);
      audioTags.add(defaultLanguage.tag);
      subtitleIso3Codes.add(defaultLanguage.iso3);
      subtitleTags.add(defaultLanguage.tag);
    }
    for (const owner of owners) {
      for (const pref of [...owner.languages, ...owner.user.languages]) {
        if (pref.kind === LanguageTrackKind.AUDIO) {
          audioIso3Codes.add(pref.language.iso3);
          audioTags.add(pref.language.tag);
        } else {
          subtitleIso3Codes.add(pref.language.iso3);
          subtitleTags.add(pref.language.tag);
        }
      }
    }
    // Spec 110, REQ-4; Spec 118, REQ-3
    const variantIso3s = await this.languages.regionalVariantIso3s();
    const audioVariantDetection = owners.some((owner) =>
      wantsVariantDetection(owner, LanguageTrackKind.AUDIO, variantIso3s),
    );
    const subtitleVariantDetection = owners.some((owner) =>
      wantsVariantDetection(owner, LanguageTrackKind.SUBTITLE, variantIso3s),
    );
    return {
      audioVariantDetection,
      subtitleVariantDetection,
      // Spec 137, REQ-6
      allowMissingOriginalAudio: owners.some(
        (owner) => owner.allowMissingOriginalAudio,
      ),
      audioIso3Codes: Array.from(audioIso3Codes),
      audioTags: Array.from(audioTags),
      subtitleIso3Codes: Array.from(subtitleIso3Codes),
      subtitleTags: Array.from(subtitleTags),
    };
  }

  async encodeStarted(processJobId: number) {
    // Spec 095, REQ-13; Spec 097, REQ-7
    const { count } = await this.prisma.processJob.updateMany({
      where: {
        id: processJobId,
        status: { notIn: ['DISCARDED', 'STOPPED', 'COMPLETED'] },
      },
      data: { status: 'ENCODING' },
    });

    const processJob = await this.prisma.processJob.findUnique({
      where: { id: processJobId },
      select: { status: true, movieId: true, episodeId: true },
    });

    if (!processJob) {
      throw i18nError.notFound(ERROR_KEYS.PROCESS_JOB_NOT_FOUND, {
        id: processJobId,
      });
    }

    if (count === 0) {
      throw i18nError.conflict(
        processJob.status === 'STOPPED'
          ? ERROR_KEYS.ENCODE_STOPPED
          : processJob.status === 'COMPLETED'
            ? ERROR_KEYS.ENCODE_ALREADY_COMPLETED
            : ERROR_KEYS.ENCODE_DISCARDED,
      );
    }

    if (processJob.movieId) {
      await this.titleStatus.recomputeMovie(processJob.movieId);
    } else if (processJob.episodeId) {
      await this.titleStatus.recomputeEpisode(processJob.episodeId);
    }

    return `encoding: processJob ${processJobId}`;
  }

  async encodeProgress(
    processJobId: number,
    progress: number,
    speed?: number | null,
  ) {
    // Spec 053, NFR-3
    const encodeSpeed =
      speed === null ||
      speed === undefined ||
      !Number.isFinite(speed) ||
      speed < 0
        ? null
        : speed;

    // Spec 095, REQ-14
    await this.prisma.processJob.updateMany({
      where: { id: processJobId, status: 'ENCODING' },
      data: { progress, encodeSpeed },
    });

    return `progreso: processJob ${processJobId} ${progress}%`;
  }

  async encodeCompleted(
    processJobId: number,
    outputFilePath: string,
    ffmpegCommand: string,
  ) {
    // Spec 038, REQ-5; Spec 038, REQ-8
    const existing = await this.prisma.processJob.findUnique({
      where: { id: processJobId },
      include: {
        sourceFile: {
          select: {
            mediaSourceId: true,
            mediaSource: { select: { status: true } },
          },
        },
      },
    });

    if (!existing) {
      throw i18nError.notFound(ERROR_KEYS.PROCESS_JOB_NOT_FOUND, {
        id: processJobId,
      });
    }

    // A retry whose predecessor already landed: same row, same output path.
    // Nothing left to propagate or to notify a second time.
    const alreadyDeliveredSame =
      existing.status === 'COMPLETED' &&
      existing.outputFilePath === outputFilePath;
    // Spec 038, REQ-8
    const sourceDemoted = existing.sourceFile.mediaSource.status === 'ERROR';

    const processJob = await this.prisma.processJob.update({
      where: { id: processJobId },
      data: {
        status: 'COMPLETED',
        progress: 100,
        outputFilePath,
        ffmpegCommand,
        errorMessage: null,
        encodeSpeed: null,
      },
      include: { sourceFile: { select: { mediaSourceId: true } } },
    });

    if (!alreadyDeliveredSame && !sourceDemoted) {
      if (processJob.movieId) {
        await this.prisma.movie.update({
          where: { id: processJob.movieId },
          data: { filePath: outputFilePath },
        });
        await this.titleStatus.recomputeMovie(processJob.movieId);
      } else if (processJob.episodeId) {
        await this.prisma.episode.update({
          where: { id: processJob.episodeId },
          data: { filePath: outputFilePath },
        });
        await this.titleStatus.recomputeEpisode(processJob.episodeId);
      }
    }

    // Spec 038, REQ-5
    if (!alreadyDeliveredSame) {
      await this.mediaServer.notifyCreated(outputFilePath);

      // Spec 103, REQ-4
      if (!sourceDemoted) {
        // Spec 108, REQ-3
        if (processJob.movieId) {
          void this.libraryProbeQueue.request({ movieId: processJob.movieId });
        } else if (processJob.episodeId) {
          void this.libraryProbeQueue.request({
            episodeId: processJob.episodeId,
          });
        }
        if (processJob.movieId) {
          await this.subtitleSearchRequest.requestFor({
            kind: 'movie',
            id: processJob.movieId,
          });
        } else if (processJob.episodeId) {
          await this.subtitleSearchRequest.requestFor({
            kind: 'episode',
            id: processJob.episodeId,
          });
        }
      }
    }

    // The three cleanup instructions (013-season-pack-processing). Computed
    // here, never worker-side, because they depend on rows the worker cannot
    // see: its sibling ProcessJobs and the source's hasUnmatchedFiles flag.
    const mediaSourceId = processJob.sourceFile.mediaSourceId;
    const [siblings, mediaSource] = await Promise.all([
      this.prisma.processJob.findMany({
        where: { sourceFile: { mediaSourceId } },
        select: { id: true, status: true },
      }),
      this.prisma.mediaSource.findUnique({
        where: { id: mediaSourceId },
        select: { hasUnmatchedFiles: true },
      }),
    ]);

    // Last to *finish*, not last to *succeed*: a pack whose fifth episode
    // failed still drops the torrent once the tenth finishes.
    // A season pack (>1 ProcessJob) releases each episode's input as it is
    // consumed; a single-job source (film/single episode) leaves this false
    // because deleteDownloadPath already removes everything.
    const deleteInputFile = siblings.length > 1;
    // Spec 095, REQ-15 REQ-16
    const { removeTorrent, deleteDownloadPath } = cleanupDecision(
      siblings,
      mediaSource?.hasUnmatchedFiles !== false,
    );

    return {
      message: `completado: processJob ${processJobId}`,
      removeTorrent,
      deleteInputFile,
      deleteDownloadPath,
    };
  }

  async encodeFailed(
    processJobId: number,
    errorKey: string,
    errorParams: string | undefined,
    errorMessage: string,
  ) {
    // Spec 038, REQ-8
    const existing = await this.prisma.processJob.findUnique({
      where: { id: processJobId },
      include: {
        sourceFile: { select: { mediaSource: { select: { status: true } } } },
      },
    });

    if (!existing) {
      throw i18nError.notFound(ERROR_KEYS.PROCESS_JOB_NOT_FOUND, {
        id: processJobId,
      });
    }

    // Spec 095, REQ-14; Spec 097, REQ-8
    if (
      existing.status === 'DISCARDED' ||
      existing.status === 'STOPPED' ||
      existing.status === 'COMPLETED'
    ) {
      return true;
    }

    const sourceDemoted = existing.sourceFile.mediaSource.status === 'ERROR';

    const processJob = await this.prisma.processJob.update({
      where: { id: processJobId },
      data: {
        status: 'ERROR',
        errorKey,
        errorParams: errorParams ?? null,
        errorMessage,
        encodeSpeed: null,
      },
    });

    if (!sourceDemoted) {
      await this.propagateJobError(processJob.movieId, processJob.episodeId);
    }

    return true;
  }

  // Shared by encodeFailed and the recovery-exhaustion branch of
  // reconcileOrphanedEncodes (054-interrupted-encode-recovery): both need to
  // move the title to ERROR, and factoring this out is what "reuse the
  // propagation rather than writing a second one" (api/plan.md § Steps 4d)
  // actually means in code, not just in prose.
  private async propagateJobError(
    movieId: number | null,
    episodeId: number | null,
  ): Promise<void> {
    if (movieId) {
      await this.titleStatus.recomputeMovie(movieId);
    } else if (episodeId) {
      await this.titleStatus.recomputeEpisode(episodeId);
    }
  }

  // Spec 054, REQ-1; Spec 054, NFR-2; Spec 054, T006; Spec 054, NFR-6
  async reconcileOrphanedEncodes(): Promise<number> {
    // Spec 101, NFR-3
    await this.prisma.subtitleEmbed.updateMany({
      where: { status: { in: ['SYNCING', 'RUNNING'] } },
      data: {
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_EMBED_INTERRUPTED,
        finishedAt: new Date(),
      },
    });

    // Spec 103, NFR-4
    await this.prisma.subtitleSearchAttempt.updateMany({
      where: { status: 'RUNNING' },
      data: {
        status: 'FAILED',
        reasonKey: ERROR_KEYS.SUBTITLE_SEARCH_INTERRUPTED,
        finishedAt: new Date(),
      },
    });

    // Spec 107, NFR-2
    await this.recoverInterruptedProbes();

    // Spec 105, NFR-2
    try {
      await this.subtitleTranslations.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile subtitle translations:',
        err,
      );
    }

    // Spec 123, NFR-4
    try {
      await this.libraryTags.requeueAfterWorkerBoot();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to re-enqueue library tag items:',
        err,
      );
    }

    // Spec 127, NFR-2
    try {
      await this.musicConversion.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile music conversions:',
        err,
      );
    }

    // Spec 128, NFR-4
    try {
      await this.musicFiling.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile music filings:',
        err,
      );
    }

    // Spec 131, NFR-3
    try {
      await this.musicTorrents.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile music torrent scans:',
        err,
      );
    }

    // Spec 144, NFR-4
    try {
      await this.musicRetag.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile music retags:',
        err,
      );
    }

    // Spec 178, NFR-5
    try {
      await this.musicAlbumGain.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile music album gains:',
        err,
      );
    }

    // Spec 146, NFR-2
    try {
      await this.musicClean.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile music cleans:',
        err,
      );
    }

    // Spec 182, NFR-5
    try {
      await this.musicCoverCheck.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile music cover checks:',
        err,
      );
    }

    // Spec 156, NFR-8
    try {
      await this.musicDeviceRebuild.reconcileOrphans();
    } catch (err) {
      console.error(
        '[reconcileOrphanedEncodes] failed to reconcile music device rebuilds:',
        err,
      );
    }

    const orphaned = await this.prisma.processJob.findMany({
      where: { status: 'ENCODING' },
      select: {
        id: true,
        movieId: true,
        episodeId: true,
        recoveryCount: true,
        movie: { select: { filePath: true, mediaServerPresentAt: true } },
        episode: { select: { filePath: true, mediaServerPresentAt: true } },
        sourceFile: { select: { mediaSource: { select: { status: true } } } },
      },
    });

    if (orphaned.length === 0) return 0;

    const failed: Array<{
      id: number;
      movieId: number | null;
      episodeId: number | null;
    }> = [];
    const requeued: number[] = [];
    let skipped = 0;

    for (const job of orphaned) {
      // Spec 054, REQ-5; Spec 038, REQ-8
      const mediaSource = job.sourceFile?.mediaSource;
      // Spec 089, REQ-16 AC-22
      const target = job.movie ?? job.episode;
      if (
        !mediaSource ||
        mediaSource.status === 'ERROR' ||
        (target != null && hasPossession(target))
      ) {
        skipped += 1;
        continue;
      }

      if (job.recoveryCount >= RECOVERY_ALLOWANCE) {
        failed.push({
          id: job.id,
          movieId: job.movieId,
          episodeId: job.episodeId,
        });
        continue;
      }

      requeued.push(job.id);
    }

    if (failed.length > 0) {
      await this.failExhaustedEncodes(failed);
    }

    if (requeued.length > 0) {
      await this.requeueOrphanedEncodes(requeued);
    }

    return skipped + failed.length + requeued.length;
  }

  // Spec 107, NFR-2
  private async recoverInterruptedProbes(): Promise<void> {
    await this.prisma.subtitleSearch.updateMany({
      where: { status: 'WAITING', probeCount: { gte: 2 } },
      data: {
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_SEARCH_INTERRUPTED,
        finishedAt: new Date(),
      },
    });

    const retryable = await this.prisma.subtitleSearch.findMany({
      where: { status: 'WAITING', probeCount: 1 },
      select: { id: true },
    });

    for (const { id } of retryable) {
      try {
        // BullMQ ignores an add whose jobId still exists, so remove first.
        await this.subtitleProbeQueue.removeProbe(id);
        await this.subtitleProbeQueue.addProbe({ subtitleSearchId: id });
      } catch (err) {
        console.error(
          `[reconcileOrphanedEncodes] failed to re-enqueue probe for subtitleSearch ${id}:`,
          err,
        );
      }
    }
  }

  // Spec 054, REQ-4
  private async failExhaustedEncodes(
    jobs: Array<{
      id: number;
      movieId: number | null;
      episodeId: number | null;
    }>,
  ): Promise<void> {
    await this.prisma.processJob.updateMany({
      where: { id: { in: jobs.map((job) => job.id) } },
      data: {
        status: 'ERROR',
        errorKey: ERROR_KEYS.PROCESS_JOB_RECOVERY_EXHAUSTED,
        errorMessage: MESSAGES_EN[ERROR_KEYS.PROCESS_JOB_RECOVERY_EXHAUSTED],
        encodeSpeed: null,
      },
    });

    for (const job of jobs) {
      await this.propagateJobError(job.movieId, job.episodeId);
    }
  }

  // Spec 054, REQ-3
  private async requeueOrphanedEncodes(processJobIds: number[]): Promise<void> {
    await this.prisma.processJob.updateMany({
      where: { id: { in: processJobIds } },
      data: {
        status: 'WAITING',
        progress: 0,
        encodeSpeed: null,
        recoveryCount: { increment: 1 },
      },
    });

    const enqueued: number[] = [];
    for (const processJobId of processJobIds) {
      try {
        await this.encodeQueue.removeEncode(processJobId);
        await this.encodeQueue.addEncode({ processJobId });
        enqueued.push(processJobId);
      } catch (err) {
        console.error(
          `[reconcileOrphanedEncodes] failed to re-enqueue processJob ${processJobId}:`,
          err,
        );
      }
    }

    if (enqueued.length > 0) {
      await this.prisma.processJob.updateMany({
        where: { id: { in: enqueued } },
        data: { status: 'QUEUED' },
      });
    }
  }

  // Spec 022, REQ-15
  async downloadRemove(mediaSourceId: number, deleteFiles: boolean = true) {
    const mediaSource = await this.prisma.mediaSource.findUnique({
      where: { id: mediaSourceId },
    });
    if (!mediaSource) {
      throw i18nError.notFound(ERROR_KEYS.SOURCE_NOT_FOUND, {
        id: mediaSourceId,
      });
    }

    // Spec 022, REQ-19; Spec 022, NFR-5
    if (mediaSource.infoHash) {
      await this.torrentClient.remove(mediaSource.infoHash, deleteFiles);
    }

    // Spec 091, REQ-1 REQ-2 REQ-3
    await this.downloads.unwindLosingSiblings(mediaSource);

    if (!mediaSource.infoHash) {
      return `omitido: mediaSource ${mediaSourceId} no es un torrent`;
    }

    return `removido: mediaSource ${mediaSourceId}`;
  }
}
