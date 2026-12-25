import {
  HttpException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  Prisma,
  SubtitleTranslation,
  SubtitleTranslationStatus,
} from '@prisma/client';
import { LlmError } from '@/clients/llm/errors';
import { OllamaClient } from '@/clients/llm/ollama.client';
import { ERROR_KEYS, ErrorKey } from '@/i18n/error-keys';
import { TranslationRulesService } from '@/llm/translation-rules.service';
import { PrismaService } from '@/prisma/prisma.service';
import { SubtitleTranslationQueueService } from '@/queue/subtitle-translation-queue.service';
import { EmbedSettled } from '@/subtitle-embed/embed-settled';
import {
  SubtitleEmbedService,
  TargetRef,
} from '@/subtitle-embed/subtitle-embed.service';
import {
  ACTIVE_TRANSLATION_STATUSES,
  CALL_RETRIES,
  CALL_TIMEOUT_MS,
  EMBED_RETRY_MS,
  EMBED_WAIT_MS,
  NON_TERMINAL_TRANSLATION_STATUSES,
} from './constants';
import { rebuild, toArrays } from './cue-texts';
import { promptFor } from './prompts';
import { shiftCues } from './shift-cues';
import { parseSrt, serializeSrt } from './srt-cues';
import { SubtitleTranslationStaging } from './staging';
import { SubtitleTranslationRunQueueService } from './subtitle-translation-run-queue.service';
import { translateArray } from './translate-texts';

class Abandoned extends Error {}

function targetRef(row: {
  movieId: number | null;
  episodeId: number | null;
}): TargetRef {
  return row.movieId !== null
    ? { kind: 'movie', id: row.movieId }
    : { kind: 'episode', id: row.episodeId! };
}

function errorKeyOf(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  return (error.getResponse() as { i18n?: { key?: string } }).i18n?.key;
}

// Spec 105, REQ-10 REQ-13 REQ-19 NFR-2
@Injectable()
export class SubtitleTranslationDriver
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(SubtitleTranslationDriver.name);
  private readonly embedding = new Set<number>();
  private dispatching: Promise<void> = Promise.resolve();
  private retryTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly staging: SubtitleTranslationStaging,
    private readonly stageQueue: SubtitleTranslationQueueService,
    private readonly runQueue: SubtitleTranslationRunQueueService,
    private readonly ollama: OllamaClient,
    private readonly embed: SubtitleEmbedService,
    private readonly rules: TranslationRulesService,
    settled: EmbedSettled,
  ) {
    settled.on(() => this.dispatchNext());
  }

  // Spec 105, NFR-2
  async onApplicationBootstrap() {
    try {
      const interrupted = await this.prisma.subtitleTranslation.findMany({
        where: { status: 'TRANSLATING' },
        select: { id: true },
      });
      for (const { id } of interrupted) await this.interrupt(id, 'TRANSLATING');
      this.runQueue.setHandler((id) => this.translate(id));
      await this.settleEmbeds();
      await this.staging.sweep(async (id) => {
        const live = await this.prisma.subtitleTranslation.count({
          where: {
            id,
            status: { in: [...NON_TERMINAL_TRANSLATION_STATUSES] },
          },
        });
        return live > 0;
      });
      await this.dispatchNext();
      await this.retryEmbeds();
    } catch (error) {
      this.logger.error(
        `Subtitle translation recovery failed: ${String(error)}`,
      );
    }
    this.retryTimer = setInterval(() => {
      void this.retryEmbeds().catch((error) =>
        this.logger.warn(`Retrying a translation embed: ${String(error)}`),
      );
    }, EMBED_RETRY_MS);
    this.retryTimer.unref();
  }

  onModuleDestroy() {
    if (this.retryTimer) clearInterval(this.retryTimer);
  }

  // Spec 105, NFR-2
  async reconcileOrphans(): Promise<void> {
    const orphaned = await this.prisma.subtitleTranslation.findMany({
      where: { status: 'EXTRACTING' },
      select: { id: true },
    });
    for (const { id } of orphaned) await this.interrupt(id, 'EXTRACTING');
    await this.dispatchNext();
  }

  // Spec 105, REQ-10
  dispatchNext(): Promise<void> {
    const run = this.dispatching.then(() => this.dispatch());
    this.dispatching = run.catch(() => undefined);
    return run;
  }

  async fail(
    id: number,
    errorKey: ErrorKey,
    from: readonly SubtitleTranslationStatus[] = NON_TERMINAL_TRANSLATION_STATUSES,
  ): Promise<boolean> {
    return this.finish(id, from, { status: 'FAILED', errorKey });
  }

  // Spec 105, REQ-10
  async beginTranslating(id: number): Promise<boolean> {
    let total: number;
    try {
      total = parseSrt(await this.staging.read(id, 'source.srt')).length;
    } catch (error) {
      this.logger.warn(
        `Could not read the source of subtitle translation ${id}: ${String(error)}`,
      );
      total = 0;
    }
    if (total === 0) {
      await this.fail(id, ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_UNREADABLE, [
        'TRANSLATING',
      ]);
      return false;
    }
    await this.prisma.subtitleTranslation.updateMany({
      where: { id, status: 'TRANSLATING' },
      data: { cuesTotal: total },
    });
    try {
      await this.runQueue.addTranslate(id);
    } catch (error) {
      this.logger.error(
        `Could not queue subtitle translation ${id}: ${String(error)}`,
      );
      await this.interrupt(id, 'TRANSLATING');
      return false;
    }
    return true;
  }

  // Spec 105, REQ-3 REQ-8 REQ-9 REQ-10
  async translate(id: number): Promise<void> {
    const row = await this.prisma.subtitleTranslation.findUnique({
      where: { id },
    });
    if (!row || row.status !== 'TRANSLATING') return;

    try {
      await this.runTranslation(row);
    } catch (error) {
      if (error instanceof Abandoned) return;
      if (error instanceof LlmError) {
        await this.fail(id, error.key, ['TRANSLATING']);
      } else {
        this.logger.error(
          `Subtitle translation ${id} failed: ${String(error)}`,
        );
        await this.interrupt(id, 'TRANSLATING');
      }
      await this.dispatchNext();
      return;
    }

    const moved = await this.prisma.subtitleTranslation.updateMany({
      where: { id, status: 'TRANSLATING' },
      data: { status: 'EMBEDDING' },
    });
    if (moved.count === 1) await this.embedResult(id);
    await this.dispatchNext();
  }

  // Spec 105, REQ-13
  async embedResult(id: number): Promise<void> {
    if (this.embedding.has(id)) return;
    this.embedding.add(id);
    try {
      await this.attemptEmbed(id);
    } finally {
      this.embedding.delete(id);
    }
  }

  async retryEmbeds(): Promise<void> {
    const waiting = await this.prisma.subtitleTranslation.findMany({
      where: { status: 'EMBEDDING', resultEmbedId: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    for (const { id } of waiting) await this.embedResult(id);
  }

  // Spec 105, REQ-13 REQ-19
  async settleEmbeds(): Promise<void> {
    const rows = await this.prisma.subtitleTranslation.findMany({
      where: {
        OR: [
          { status: 'WAITING_EMBED' },
          { status: 'EMBEDDING', resultEmbedId: { not: null } },
        ],
      },
      include: { uploadEmbed: true, resultEmbed: true },
    });
    for (const row of rows) {
      if (row.status === 'WAITING_EMBED') {
        await this.settleUpload(row, row.uploadEmbed);
      } else if (row.resultEmbed?.status === 'COMPLETED') {
        await this.finish(row.id, ['EMBEDDING'], { status: 'COMPLETED' });
      } else if (!row.resultEmbed || row.resultEmbed.status === 'FAILED') {
        await this.fail(row.id, ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_FAILED, [
          'EMBEDDING',
        ]);
      }
    }
  }

  // Spec 105, REQ-19
  private async settleUpload(
    row: SubtitleTranslation,
    embed: { status: string; tracks: Prisma.JsonValue } | null,
  ): Promise<void> {
    if (!embed || embed.status === 'FAILED') {
      await this.fail(
        row.id,
        ERROR_KEYS.SUBTITLE_TRANSLATION_UPLOAD_NOT_EMBEDDED,
        ['WAITING_EMBED'],
      );
      return;
    }
    if (embed.status !== 'COMPLETED') return;

    const track = (
      embed.tracks as unknown as { fileName: string; offsetMs?: number }[]
    ).find((candidate) => candidate.fileName === row.sourceTitle);
    try {
      const cues = shiftCues(
        parseSrt(await this.staging.read(row.id, 'upload.srt')),
        track?.offsetMs ?? 0,
      );
      if (cues.length === 0) throw new Error('no cue left');
      await this.staging.write(
        row.id,
        'source.srt',
        Buffer.from(serializeSrt(cues)),
      );
    } catch (error) {
      this.logger.warn(
        `Could not prepare the source of subtitle translation ${row.id}: ${String(error)}`,
      );
      await this.fail(
        row.id,
        ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_UNREADABLE,
        ['WAITING_EMBED'],
      );
      return;
    }
    await this.prisma.subtitleTranslation.updateMany({
      where: { id: row.id, status: 'WAITING_EMBED' },
      data: { status: 'QUEUED' },
    });
  }

  private async dispatch(): Promise<void> {
    await this.settleEmbeds();
    for (;;) {
      const row = await this.claimNext();
      if (!row) return;
      if (row.status === 'TRANSLATING') {
        if (await this.beginTranslating(row.id)) return;
        continue;
      }
      try {
        await this.stageQueue.addStageSource({
          subtitleTranslationId: row.id,
        });
        return;
      } catch (error) {
        this.logger.error(
          `Could not queue the source of subtitle translation ${row.id}: ${String(error)}`,
        );
        await this.interrupt(row.id, 'EXTRACTING');
      }
    }
  }

  // Spec 105, REQ-10 REQ-19
  private claimNext(): Promise<SubtitleTranslation | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const active = await tx.subtitleTranslation.count({
          where: { status: { in: [...ACTIVE_TRANSLATION_STATUSES] } },
        });
        if (active > 0) return null;
        const next = await tx.subtitleTranslation.findFirst({
          where: { status: 'QUEUED' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        if (!next) return null;
        const status: SubtitleTranslationStatus =
          next.uploadEmbedId !== null || next.sourceOrdinal === null
            ? 'TRANSLATING'
            : 'EXTRACTING';
        const claimed = await tx.subtitleTranslation.updateMany({
          where: { id: next.id, status: 'QUEUED' },
          data: { status },
        });
        return claimed.count === 1 ? { ...next, status } : null;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async runTranslation(row: SubtitleTranslation): Promise<void> {
    let source: string;
    try {
      source = await this.staging.read(row.id, 'source.srt');
    } catch {
      throw new LlmError(ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_UNREADABLE);
    }
    const cues = parseSrt(source);
    const { model } = await this.usableModel(row);
    const system = promptFor(
      row.mode,
      row.sourceLanguageIso3,
      row.targetTag,
      await this.rules.own(),
    );

    const call = async (texts: string[]) => {
      const current = await this.prisma.subtitleTranslation.findUnique({
        where: { id: row.id },
        select: { status: true },
      });
      if (current?.status !== 'TRANSLATING') throw new Abandoned();
      const { provider } = await this.usableModel(row);
      return this.ollama.chat({
        baseUrl: provider.baseUrl,
        model,
        system,
        texts,
        timeoutMs: CALL_TIMEOUT_MS,
        retries: CALL_RETRIES,
      });
    };

    const translated: string[] = [];
    for (const array of toArrays(cues)) {
      translated.push(
        ...(await translateArray(call, array.texts, () =>
          this.logger.warn(
            `Subtitle translation ${row.id}: kept a source text, its answer was suspicious`,
          ),
        )),
      );
      await this.prisma.subtitleTranslation.updateMany({
        where: { id: row.id, status: 'TRANSLATING' },
        data: { cuesDone: array.cuesDoneAfter },
      });
    }

    await this.staging.write(
      row.id,
      'output.srt',
      Buffer.from(serializeSrt(rebuild(cues, translated))),
    );
  }

  // Spec 105, REQ-3
  private async usableModel(row: SubtitleTranslation) {
    const model =
      row.modelId === null
        ? null
        : await this.prisma.llmModel.findUnique({
            where: { id: row.modelId },
            include: { provider: true },
          });
    if (!model || !model.provider.enabled) {
      throw new LlmError(ERROR_KEYS.SUBTITLE_TRANSLATION_MODEL_UNAVAILABLE);
    }
    return model;
  }

  private async attemptEmbed(id: number): Promise<void> {
    const row = await this.prisma.subtitleTranslation.findFirst({
      where: { id, status: 'EMBEDDING', resultEmbedId: null },
      include: {
        llmModel: { select: { model: true } },
        movie: { select: { filePath: true } },
        episode: { select: { filePath: true } },
      },
    });
    if (!row) return;

    const fail = (key: ErrorKey) => this.fail(id, key, ['EMBEDDING']);
    const ref = targetRef(row);

    // Spec 105, REQ-13
    const delivered = await this.prisma.processJob.count({
      where: {
        ...(ref.kind === 'movie' ? { movieId: ref.id } : { episodeId: ref.id }),
        status: 'COMPLETED',
        updatedAt: { gt: row.createdAt },
      },
    });
    const currentPath = (row.movie ?? row.episode)?.filePath;
    if (delivered > 0 || (currentPath && currentPath !== row.libraryPath)) {
      await fail(ERROR_KEYS.SUBTITLE_TRANSLATION_FILE_GONE);
      return;
    }

    const readyAt = await this.staging.modifiedAt(id, 'output.srt');
    const language = await this.prisma.language.findUnique({
      where: { tag: row.targetTag },
      select: { iso3: true },
    });
    if (readyAt === null || !language) {
      await fail(ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_FAILED);
      return;
    }

    const output = await this.staging.path(id, 'output.srt');
    try {
      await this.embed.embedStaged(
        ref,
        [
          {
            languageIso3: language.iso3,
            variantTag: row.targetTag,
            fileName: 'translation.srt',
            offsetMs: 0,
            isDefault: false,
            isForced: false,
            provider: 'translation',
            provenance: row.llmModel?.model ?? row.modelDisplayName,
          },
        ],
        row.libraryPath,
        [],
        async (embedId) => {
          const claimed = await this.prisma.subtitleTranslation.updateMany({
            where: { id, status: 'EMBEDDING', resultEmbedId: null },
            data: { resultEmbedId: embedId },
          });
          if (claimed.count !== 1) {
            throw new Error('the translation no longer waits for an embed');
          }
          return [output];
        },
      );
    } catch (error) {
      if (errorKeyOf(error) !== ERROR_KEYS.SUBTITLE_EMBED_BUSY) {
        this.logger.warn(
          `Could not embed subtitle translation ${id}: ${String(error)}`,
        );
        await fail(ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_FAILED);
      } else if (Date.now() - readyAt >= EMBED_WAIT_MS) {
        await fail(ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_BUSY);
      }
    }
  }

  private interrupt(
    id: number,
    from: SubtitleTranslationStatus,
  ): Promise<boolean> {
    return this.fail(id, ERROR_KEYS.SUBTITLE_TRANSLATION_INTERRUPTED, [from]);
  }

  // Spec 105, REQ-11
  private async finish(
    id: number,
    from: readonly SubtitleTranslationStatus[],
    data: { status: 'COMPLETED' | 'FAILED'; errorKey?: string },
  ): Promise<boolean> {
    const result = await this.prisma.subtitleTranslation.updateMany({
      where: { id, status: { in: [...from] } },
      data: { ...data, finishedAt: new Date() },
    });
    if (result.count !== 1) return false;
    await this.staging.remove(id);
    return true;
  }
}
