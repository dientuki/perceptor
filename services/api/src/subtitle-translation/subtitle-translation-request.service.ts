import { Injectable, Logger } from '@nestjs/common';
import { SubtitleTranslation, SubtitleTranslationMode } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { LibraryLocationService } from '@/library-location/library-location.service';
import { hasPossession } from '@/pipeline-status/pipeline-status';
import {
  SubtitleEmbedService,
  TargetRef,
} from '@/subtitle-embed/subtitle-embed.service';
import { RequestSubtitleTranslationInput } from './dto/request-subtitle-translation.input';
import { assertNotTranslating, createTranslation } from './create-translation';
import { findModelInUse } from './model-in-use';
import { readStoredSources, sourceId } from './stored-sources';
import { SubtitleTranslationDriver } from './subtitle-translation.driver';
import { SubtitleTranslationStaging } from './staging';

export interface UploadTranslationRow {
  fileName: string;
  languageTag: string;
  isForced: boolean;
  translateToTag?: string | null;
}

export interface UploadTranslation {
  index: number;
  data: {
    requestedById: string;
    modelId: number;
    modelDisplayName: string;
    mode: SubtitleTranslationMode;
    sourceLanguageIso3: string;
    sourceTitle: string;
    targetTag: string;
  };
}

function modeFor(
  sourceIso3: string,
  targetIso3: string,
): SubtitleTranslationMode {
  return sourceIso3.toLowerCase() === targetIso3.toLowerCase()
    ? 'ADAPT'
    : 'TRANSLATE';
}

function unavailable() {
  return i18nError.badRequest(ERROR_KEYS.SUBTITLE_TRANSLATION_UNAVAILABLE);
}

function noLibraryPath() {
  return i18nError.badRequest(ERROR_KEYS.SUBTITLE_TRANSLATION_NO_LIBRARY_PATH);
}

// Spec 105, REQ-7 REQ-19
@Injectable()
export class SubtitleTranslationRequestService {
  private readonly logger = new Logger(SubtitleTranslationRequestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embed: SubtitleEmbedService,
    private readonly location: LibraryLocationService,
    private readonly driver: SubtitleTranslationDriver,
    private readonly staging: SubtitleTranslationStaging,
  ) {}

  // Spec 105, REQ-6 REQ-7 REQ-10
  async request(
    input: RequestSubtitleTranslationInput,
    userId: string,
  ): Promise<SubtitleTranslation> {
    const model = await findModelInUse(this.prisma);
    if (!model) throw unavailable();

    const ref = this.refOf(input);
    const target = await this.embed.resolveTarget(ref, userId);
    if (!hasPossession(target)) throw noLibraryPath();

    const libraryPath = target.filePath ?? (await this.locate(ref, target));
    await this.embed.assertUsableMkv(libraryPath);

    const source = (await this.storedSources(ref)).find(
      (candidate) => sourceId(candidate) === input.sourceId,
    );
    if (!source) {
      throw i18nError.badRequest(
        ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_NOT_FOUND,
      );
    }
    if (!source.languageIso3) {
      throw i18nError.badRequest(
        ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_LANGUAGE_UNKNOWN,
      );
    }
    const targetIso3 = await this.targetIso3(input.targetTag);

    const row = await createTranslation(this.prisma, ref, {
      requestedById: userId,
      modelId: model.id,
      modelDisplayName: model.label ?? model.model,
      libraryPath,
      mode: modeFor(source.languageIso3, targetIso3),
      status: 'QUEUED',
      sourceOrdinal: source.ordinal,
      sourceLanguageIso3: source.languageIso3,
      sourceTitle: source.title,
      targetTag: input.targetTag,
    });

    try {
      await this.driver.dispatchNext();
    } catch (error) {
      this.logger.error(
        `Could not dispatch subtitle translation ${row.id}: ${String(error)}`,
      );
    }
    return (
      (await this.prisma.subtitleTranslation.findUnique({
        where: { id: row.id },
      })) ?? row
    );
  }

  // Spec 105, REQ-19
  async prepareUpload(
    ref: TargetRef,
    rows: UploadTranslationRow[],
    languages: Map<string, { iso3: string }>,
    userId: string,
  ): Promise<UploadTranslation | null> {
    const marked = rows.flatMap((row, index) =>
      row.translateToTag == null ? [] : [{ row, index }],
    );
    if (marked.length === 0) return null;
    if (marked.length > 1) {
      throw i18nError.badRequest(
        ERROR_KEYS.SUBTITLE_TRANSLATION_UPLOAD_TOO_MANY,
      );
    }

    const [{ row, index }] = marked;
    if (row.isForced) {
      throw i18nError.badRequest(ERROR_KEYS.SUBTITLE_TRANSLATION_UPLOAD_FORCED);
    }
    const model = await findModelInUse(this.prisma);
    if (!model) throw unavailable();
    const targetTag = row.translateToTag!;
    const targetIso3 = await this.targetIso3(targetTag);
    await assertNotTranslating(this.prisma, ref);

    const sourceIso3 = languages.get(row.languageTag)!.iso3;
    return {
      index,
      data: {
        requestedById: userId,
        modelId: model.id,
        modelDisplayName: model.label ?? model.model,
        mode: modeFor(sourceIso3, targetIso3),
        sourceLanguageIso3: sourceIso3,
        sourceTitle: row.fileName,
        targetTag,
      },
    };
  }

  // Spec 105, REQ-19
  async createWaiting(
    ref: TargetRef,
    upload: UploadTranslation,
    uploadEmbedId: number,
    libraryPath: string,
    bytes: Buffer,
  ): Promise<number> {
    const row = await createTranslation(this.prisma, ref, {
      ...upload.data,
      status: 'WAITING_EMBED',
      uploadEmbedId,
      libraryPath,
    });
    try {
      await this.staging.write(row.id, 'upload.srt', bytes);
    } catch (error) {
      await this.discard(row.id);
      throw error;
    }
    return row.id;
  }

  async discard(id: number): Promise<void> {
    await this.prisma.subtitleTranslation.deleteMany({ where: { id } });
    await this.staging.remove(id);
  }

  private refOf(input: RequestSubtitleTranslationInput): TargetRef {
    const movieId = input.movieId ?? null;
    const episodeId = input.episodeId ?? null;
    if (movieId !== null && episodeId === null) {
      return { kind: 'movie', id: movieId };
    }
    if (episodeId !== null && movieId === null) {
      return { kind: 'episode', id: episodeId };
    }
    throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id: movieId ?? 0 });
  }

  private async locate(
    ref: TargetRef,
    target: {
      tmdbId?: number;
      seasonNumber?: number;
      episodeNumber?: number;
    },
  ): Promise<string> {
    const located = await this.location.locate({
      kind: ref.kind,
      tmdbId: target.tmdbId!,
      seasonNumber: target.seasonNumber,
      episodeNumber: target.episodeNumber,
    });
    if ('path' in located) return located.path;
    if (located.reason === 'unavailable') {
      throw i18nError.serviceUnavailable(
        ERROR_KEYS.SUBTITLE_TRANSLATION_MEDIA_SERVER_UNAVAILABLE,
      );
    }
    if (located.reason === 'outside_library') {
      throw i18nError.badRequest(ERROR_KEYS.SUBTITLE_EMBED_OUTSIDE_LIBRARY);
    }
    throw noLibraryPath();
  }

  private async storedSources(ref: TargetRef) {
    const args = {
      where: { id: ref.id },
      select: { fileSubtitleSources: true },
    };
    const row =
      ref.kind === 'movie'
        ? await this.prisma.movie.findUnique(args)
        : await this.prisma.episode.findUnique(args);
    return readStoredSources(row?.fileSubtitleSources) ?? [];
  }

  private async targetIso3(tag: string): Promise<string> {
    const language = await this.prisma.language.findUnique({
      where: { tag },
      select: { iso3: true },
    });
    if (!language) {
      throw i18nError.badRequest(
        ERROR_KEYS.SUBTITLE_TRANSLATION_TARGET_NOT_FOUND,
      );
    }
    return language.iso3;
  }
}
