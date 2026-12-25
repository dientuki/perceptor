import { Injectable, Logger } from '@nestjs/common';
import { Prisma, SubtitleTranslation as TranslationRow } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS, ErrorKey } from '@/i18n/error-keys';
import { SubtitleTranslation } from './entities/subtitle-translation.entity';
import { SubtitleTranslationDetails } from './entities/subtitle-translation-details.entity';
import { SubtitleTranslationSource } from './entities/subtitle-translation-source.entity';
import { SubtitleTranslationStatus } from './entities/subtitle-translation-status.enum';
import { SubtitleTranslationStaging } from './staging';
import { readStoredSources, sourceId } from './stored-sources';
import { SubtitleTranslationDriver } from './subtitle-translation.driver';

// Spec 105, REQ-11
const WORKER_ERROR_KEYS: ErrorKey[] = [
  ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_MISMATCH,
  ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_UNREADABLE,
];

export function toTranslation(row: TranslationRow): SubtitleTranslation {
  return {
    id: row.id,
    status: row.status as SubtitleTranslationStatus,
    sourceLanguageIso3: row.sourceLanguageIso3,
    sourceTitle: row.sourceTitle,
    targetTag: row.targetTag,
    cuesDone: row.cuesDone,
    cuesTotal: row.cuesTotal,
    errorKey: row.errorKey,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
  };
}

// Spec 105, REQ-7 REQ-11 REQ-15 REQ-16
@Injectable()
export class SubtitleTranslationService {
  private readonly logger = new Logger(SubtitleTranslationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly driver: SubtitleTranslationDriver,
    private readonly staging: SubtitleTranslationStaging,
  ) {}

  latestForMovie(
    movieId: number,
    userId: string,
  ): Promise<SubtitleTranslation | null> {
    return this.latest({
      movieId,
      movie: { users: { some: { userId } } },
    });
  }

  latestForEpisode(
    episodeId: number,
    userId: string,
  ): Promise<SubtitleTranslation | null> {
    return this.latest({
      episodeId,
      episode: { season: { show: { users: { some: { userId } } } } },
    });
  }

  async byId(id: number, userId: string): Promise<SubtitleTranslation | null> {
    const row = await this.prisma.subtitleTranslation.findFirst({
      where: {
        id,
        OR: [
          { movie: { users: { some: { userId } } } },
          { episode: { season: { show: { users: { some: { userId } } } } } },
        ],
      },
    });
    return row ? toTranslation(row) : null;
  }

  async movieSources(
    movieId: number,
    userId: string,
  ): Promise<SubtitleTranslationSource[] | null> {
    const movie = await this.prisma.movie.findFirst({
      where: { id: movieId, users: { some: { userId } } },
      select: { fileSubtitleSources: true },
    });
    if (!movie) {
      throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id: movieId });
    }
    return this.sources(movie.fileSubtitleSources);
  }

  async episodeSources(
    episodeId: number,
    userId: string,
  ): Promise<SubtitleTranslationSource[] | null> {
    const episode = await this.prisma.episode.findFirst({
      where: {
        id: episodeId,
        season: { show: { users: { some: { userId } } } },
      },
      select: { fileSubtitleSources: true },
    });
    if (!episode) {
      throw i18nError.notFound(ERROR_KEYS.EPISODE_NOT_FOUND, { id: episodeId });
    }
    return this.sources(episode.fileSubtitleSources);
  }

  // Spec 105, REQ-11
  async details(id: number): Promise<SubtitleTranslationDetails> {
    const row = await this.prisma.subtitleTranslation.findUnique({
      where: { id },
    });
    if (!row || row.sourceOrdinal === null) {
      throw i18nError.notFound(ERROR_KEYS.SUBTITLE_TRANSLATION_NOT_FOUND, {
        id,
      });
    }
    return {
      id: row.id,
      filePath: row.libraryPath,
      sourceOrdinal: row.sourceOrdinal,
      sourceLanguageIso3: row.sourceLanguageIso3,
      stagedSourcePath: await this.staging.path(row.id, 'source.srt'),
    };
  }

  // Spec 105, REQ-10
  async sourceStaged(id: number): Promise<boolean> {
    const moved = await this.prisma.subtitleTranslation.updateMany({
      where: { id, status: 'EXTRACTING' },
      data: { status: 'TRANSLATING' },
    });
    if (moved.count === 1) {
      if (!(await this.driver.beginTranslating(id))) {
        await this.driver.dispatchNext();
      }
      return true;
    }

    const row = await this.prisma.subtitleTranslation.findUnique({
      where: { id },
      select: { status: true },
    });
    if (row?.status === 'FAILED') await this.staging.remove(id);
    return row?.status === 'TRANSLATING';
  }

  // Spec 105, REQ-11
  async workerFailed(id: number, errorKey: string): Promise<boolean> {
    let key = errorKey as ErrorKey;
    if (!WORKER_ERROR_KEYS.includes(key)) {
      this.logger.warn(
        `Unknown subtitle translation error key "${errorKey}" for ${id}; storing source_unreadable`,
      );
      key = ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_UNREADABLE;
    }

    if (await this.driver.fail(id, key)) {
      await this.driver.dispatchNext();
      return true;
    }

    const row = await this.prisma.subtitleTranslation.findUnique({
      where: { id },
      select: { status: true, errorKey: true },
    });
    return row?.status === 'FAILED' && row.errorKey === key;
  }

  private async latest(
    where: Prisma.SubtitleTranslationWhereInput,
  ): Promise<SubtitleTranslation | null> {
    const row = await this.prisma.subtitleTranslation.findFirst({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return row ? toTranslation(row) : null;
  }

  private sources(value: unknown): SubtitleTranslationSource[] | null {
    return (
      readStoredSources(value)?.map((source) => ({
        id: sourceId(source),
        languageIso3: source.languageIso3,
        title: source.title,
        codec: source.codec,
      })) ?? null
    );
  }
}
