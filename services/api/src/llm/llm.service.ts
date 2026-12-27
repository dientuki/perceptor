import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LlmError } from '@/clients/llm/errors';
import { OllamaClient } from '@/clients/llm/ollama.client';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { PrismaService } from '@/prisma/prisma.service';
import { TEST_TIMEOUT_MS } from '@/subtitle-translation/constants';
import { promptFor } from '@/subtitle-translation/prompts';
import { checkAnswer } from '@/subtitle-translation/translate-texts';
import { normalizeBaseUrl } from './base-url';
import { LlmModelInput } from './dto/llm-model.input';
import { LlmProviderInput } from './dto/llm-provider.input';
import { LlmModel } from './entities/llm-model.entity';
import { LlmModelTestResult } from './entities/llm-model-test-result.entity';
import { LlmProvider } from './entities/llm-provider.entity';
import { LlmProviderKind } from './entities/llm-provider-kind.enum';

// Spec 105, REQ-4
const TEST_TEXTS = [
  'Where have you been all night?',
  'I will call you as soon as I get home.',
];

const WITH_MODELS = { models: { orderBy: { id: 'asc' as const } } };

type ProviderRow = Prisma.LlmProviderGetPayload<{
  include: typeof WITH_MODELS;
}>;

function toProvider(row: ProviderRow): LlmProvider {
  return { ...row, kind: row.kind as LlmProviderKind };
}

function hasCode(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
  );
}

function providerNotFound() {
  return i18nError.notFound(ERROR_KEYS.LLM_PROVIDER_NOT_FOUND);
}

function modelNotFound() {
  return i18nError.notFound(ERROR_KEYS.LLM_MODEL_NOT_FOUND);
}

function providerData(input: LlmProviderInput) {
  const name = input.name.trim();
  if (!name) {
    throw i18nError.badRequest(ERROR_KEYS.LLM_PROVIDER_NAME_EMPTY);
  }
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (!baseUrl) {
    throw i18nError.badRequest(ERROR_KEYS.LLM_INVALID_BASE_URL);
  }
  return { kind: input.kind, name, baseUrl, enabled: input.enabled };
}

function modelData(input: LlmModelInput) {
  const model = input.model.trim();
  if (!model) {
    throw i18nError.badRequest(ERROR_KEYS.LLM_MODEL_EMPTY);
  }
  return { model, label: input.label?.trim() || null };
}

function providerWriteError(error: unknown): unknown {
  if (hasCode(error, 'P2002')) {
    return i18nError.conflict(ERROR_KEYS.LLM_PROVIDER_NAME_TAKEN);
  }
  return hasCode(error, 'P2025') ? providerNotFound() : error;
}

function modelWriteError(error: unknown): unknown {
  if (hasCode(error, 'P2002')) {
    return i18nError.conflict(ERROR_KEYS.LLM_MODEL_TAKEN);
  }
  return hasCode(error, 'P2025') ? modelNotFound() : error;
}

const SERIALIZABLE = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
};

// Spec 105, REQ-1 REQ-2 REQ-3 REQ-4
@Injectable()
export class LlmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ollama: OllamaClient,
  ) {}

  async providers(): Promise<LlmProvider[]> {
    const rows = await this.prisma.llmProvider.findMany({
      include: WITH_MODELS,
      orderBy: { id: 'asc' },
    });
    return rows.map(toProvider);
  }

  async createProvider(input: LlmProviderInput): Promise<LlmProvider> {
    const data = providerData(input);
    try {
      return toProvider(
        await this.prisma.llmProvider.create({ data, include: WITH_MODELS }),
      );
    } catch (error) {
      throw providerWriteError(error);
    }
  }

  async updateProvider(
    id: number,
    input: LlmProviderInput,
  ): Promise<LlmProvider> {
    const data = providerData(input);
    try {
      return toProvider(
        await this.prisma.llmProvider.update({
          where: { id },
          data,
          include: WITH_MODELS,
        }),
      );
    } catch (error) {
      throw providerWriteError(error);
    }
  }

  async deleteProvider(id: number): Promise<boolean> {
    const result = await this.prisma.llmProvider.deleteMany({ where: { id } });
    if (result.count === 0) throw providerNotFound();
    return true;
  }

  async createModel(
    providerId: number,
    input: LlmModelInput,
  ): Promise<LlmModel> {
    const data = modelData(input);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const provider = await tx.llmProvider.findUnique({
          where: { id: providerId },
          select: { id: true },
        });
        if (!provider) throw providerNotFound();
        const marked = await tx.llmModel.count({ where: { inUse: true } });
        return tx.llmModel.create({
          data: { ...data, providerId, inUse: marked === 0 },
        });
      }, SERIALIZABLE);
    } catch (error) {
      throw modelWriteError(error);
    }
  }

  async updateModel(id: number, input: LlmModelInput): Promise<LlmModel> {
    const data = modelData(input);
    try {
      return await this.prisma.llmModel.update({ where: { id }, data });
    } catch (error) {
      throw modelWriteError(error);
    }
  }

  async deleteModel(id: number): Promise<boolean> {
    const result = await this.prisma.llmModel.deleteMany({ where: { id } });
    if (result.count === 0) throw modelNotFound();
    return true;
  }

  // Spec 105, REQ-2
  async useModel(id: number): Promise<LlmModel> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.llmModel.updateMany({
          where: { inUse: true, id: { not: id } },
          data: { inUse: false },
        });
        return tx.llmModel.update({ where: { id }, data: { inUse: true } });
      }, SERIALIZABLE);
    } catch (error) {
      throw modelWriteError(error);
    }
  }

  // Spec 105, REQ-4
  async testModel(id: number): Promise<LlmModelTestResult> {
    const model = await this.prisma.llmModel.findUnique({
      where: { id },
      include: { provider: true },
    });
    if (!model) throw modelNotFound();

    const startedAt = Date.now();
    const result = (errorKey: string | null): LlmModelTestResult => ({
      ok: errorKey === null,
      elapsedMs: Date.now() - startedAt,
      errorKey,
    });
    try {
      const { answer, cut } = await this.ollama.chat({
        baseUrl: model.provider.baseUrl,
        model: model.model,
        system: promptFor('TRANSLATE', 'eng', 'es'),
        texts: TEST_TEXTS,
        timeoutMs: TEST_TIMEOUT_MS,
        retries: 0,
      });
      const valid = !cut && checkAnswer(answer, TEST_TEXTS.length) !== null;
      return result(
        valid ? null : ERROR_KEYS.SUBTITLE_TRANSLATION_INVALID_RESPONSE,
      );
    } catch (error) {
      if (error instanceof LlmError) return result(error.key);
      throw error;
    }
  }
}
