// Which model runs is read from a single mark: two marked models, or none after the first was
// added, make every translation use an arbitrary one or hide the button, with no error anywhere.
// "Probar" answering success for a broken answer sends the administrator into an hour-long failure.
import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LlmError } from '@/clients/llm/errors';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { TEST_TIMEOUT_MS } from '@/subtitle-translation/constants';
import { LlmProviderKind } from './entities/llm-provider-kind.enum';
import { LlmService } from './llm.service';

type Model = { id: number; providerId: number; model: string; inUse: boolean };

const known = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '7' });

describe('LlmService', () => {
  let models: Model[];
  let prisma: {
    llmProvider: Record<string, jest.Mock>;
    llmModel: Record<string, jest.Mock>;
    $transaction: jest.Mock;
  };
  let ollama: { chat: jest.Mock };
  let service: LlmService;

  const provider = {
    kind: LlmProviderKind.OLLAMA,
    name: 'Desktop',
    baseUrl: 'http://192.168.1.10:11434/',
    enabled: true,
  };

  beforeEach(() => {
    models = [];
    prisma = {
      llmProvider: {
        create: jest.fn(({ data }: { data: object }) =>
          Promise.resolve({ id: 1, models: [], ...data }),
        ),
        update: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({ id: 1 }),
      },
      llmModel: {
        count: jest.fn(() =>
          Promise.resolve(models.filter((model) => model.inUse).length),
        ),
        create: jest.fn(({ data }: { data: Omit<Model, 'id'> }) => {
          const model = { id: models.length + 1, ...data };
          models.push(model);
          return Promise.resolve(model);
        }),
        update: jest.fn(
          ({ where, data }: { where: { id: number }; data: object }) => {
            const model = models.find((item) => item.id === where.id);
            if (!model) return Promise.reject(known('P2025'));
            return Promise.resolve(Object.assign(model, data));
          },
        ),
        updateMany: jest.fn(({ where }: { where: { id: { not: number } } }) => {
          for (const model of models) {
            if (model.id !== where.id.not) model.inUse = false;
          }
          return Promise.resolve({ count: 0 });
        }),
        deleteMany: jest.fn(({ where }: { where: { id: number } }) => {
          const before = models.length;
          models = models.filter((model) => model.id !== where.id);
          return Promise.resolve({ count: before - models.length });
        }),
        findUnique: jest.fn().mockResolvedValue({
          id: 1,
          model: 'gemma',
          provider: { baseUrl: 'http://ollama', enabled: true },
        }),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
    );
    ollama = { chat: jest.fn() };
    service = new LlmService(prisma as never, ollama as never);
  });

  const keyOf = async (promise: Promise<unknown>) => {
    const error = await promise.then(
      () => undefined,
      (e: HttpException) => e,
    );
    return (error?.getResponse() as { i18n: { key: string } }).i18n.key;
  };

  const add = (model: string) => service.createModel(1, { model });

  it('stores a provider with its trailing slash trimmed', async () => {
    await expect(service.createProvider(provider)).resolves.toMatchObject({
      baseUrl: 'http://192.168.1.10:11434',
    });
  });

  it.each(['', 'ollama', 'ftp://host', 'localhost:11434'])(
    'refuses the base URL %p',
    async (baseUrl) => {
      expect(
        await keyOf(service.createProvider({ ...provider, baseUrl })),
      ).toBe(ERROR_KEYS.LLM_INVALID_BASE_URL);
    },
  );

  it('answers each provider and model error with its key', async () => {
    expect(
      await keyOf(service.createProvider({ ...provider, name: '  ' })),
    ).toBe(ERROR_KEYS.LLM_PROVIDER_NAME_EMPTY);
    prisma.llmProvider.create.mockRejectedValueOnce(known('P2002'));
    expect(await keyOf(service.createProvider(provider))).toBe(
      ERROR_KEYS.LLM_PROVIDER_NAME_TAKEN,
    );
    prisma.llmProvider.update.mockRejectedValueOnce(known('P2025'));
    expect(await keyOf(service.updateProvider(9, provider))).toBe(
      ERROR_KEYS.LLM_PROVIDER_NOT_FOUND,
    );
    prisma.llmProvider.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await keyOf(service.deleteProvider(9))).toBe(
      ERROR_KEYS.LLM_PROVIDER_NOT_FOUND,
    );
    prisma.llmProvider.findUnique.mockResolvedValueOnce(null);
    expect(await keyOf(add('gemma'))).toBe(ERROR_KEYS.LLM_PROVIDER_NOT_FOUND);
    expect(await keyOf(add(' '))).toBe(ERROR_KEYS.LLM_MODEL_EMPTY);
    prisma.llmModel.create.mockRejectedValueOnce(known('P2002'));
    expect(await keyOf(add('gemma'))).toBe(ERROR_KEYS.LLM_MODEL_TAKEN);
    expect(await keyOf(service.updateModel(9, { model: 'x' }))).toBe(
      ERROR_KEYS.LLM_MODEL_NOT_FOUND,
    );
    expect(await keyOf(service.deleteModel(9))).toBe(
      ERROR_KEYS.LLM_MODEL_NOT_FOUND,
    );
    expect(await keyOf(service.useModel(9))).toBe(
      ERROR_KEYS.LLM_MODEL_NOT_FOUND,
    );
  });

  it('puts the first model in use, moves the mark to exactly one, and promotes none on delete', async () => {
    await add('a');
    await add('b');
    expect(models.map((model) => model.inUse)).toEqual([true, false]);

    await service.useModel(2);
    expect(models.map((model) => model.inUse)).toEqual([false, true]);

    await service.deleteModel(2);
    expect(models.map((model) => model.inUse)).toEqual([false]);
  });

  describe('testModel', () => {
    const items = (count: number) =>
      JSON.stringify(
        Array.from({ length: count }, (_, i) => ({ n: i + 1, t: 'hola' })),
      );

    const writes = () => [
      ...Object.values(prisma.llmModel),
      prisma.llmProvider.create,
      prisma.llmProvider.update,
      prisma.$transaction,
    ];

    const nothingWritten = () => {
      for (const mock of writes()) {
        if (mock === prisma.llmModel.findUnique) continue;
        expect(mock).not.toHaveBeenCalled();
      }
    };

    it('succeeds on a valid answer with one call, no retry and the short timeout', async () => {
      ollama.chat.mockResolvedValue({ answer: items(2), cut: false });

      const result = await service.testModel(1);

      expect(result).toMatchObject({ ok: true, errorKey: null });
      expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(ollama.chat).toHaveBeenCalledTimes(1);
      expect(ollama.chat).toHaveBeenCalledWith(
        expect.objectContaining({ retries: 0, timeoutMs: TEST_TIMEOUT_MS }),
      );
      nothingWritten();
    });

    it.each([
      ['one text fewer', { answer: items(1), cut: false }],
      ['a cut answer', { answer: items(2), cut: true }],
    ])('does not halve on %s', async (_case, answer) => {
      ollama.chat.mockResolvedValue(answer);

      await expect(service.testModel(1)).resolves.toMatchObject({
        ok: false,
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_INVALID_RESPONSE,
      });
      expect(ollama.chat).toHaveBeenCalledTimes(1);
      nothingWritten();
    });

    it('returns the provider key', async () => {
      ollama.chat.mockRejectedValue(
        new LlmError(ERROR_KEYS.SUBTITLE_TRANSLATION_PROVIDER_UNAVAILABLE),
      );

      await expect(service.testModel(1)).resolves.toMatchObject({
        ok: false,
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_PROVIDER_UNAVAILABLE,
      });
      nothingWritten();
    });
  });
});
