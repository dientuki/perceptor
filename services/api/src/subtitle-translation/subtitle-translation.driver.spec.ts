// Every failure of the driver is silent: two translations running at once share one local model
// box and fail each other, a row left active blocks every translation of the installation forever,
// a result embedded twice or into a replaced file puts wrong subtitles in the library, and an
// offset applied twice or never leaves a track out of sync. It runs the real embed service and
// staging over a temp directory, with Prisma, the queues and the model faked.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LlmError } from '@/clients/llm/errors';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { adaptEs419Prompt } from './prompts';
import {
  SOURCE_SRT,
  translationHarness,
  TranslationHarness,
} from './testing/translation-harness';

const answer = (texts: string[]) => ({
  answer: JSON.stringify(texts.map((t, i) => ({ n: i + 1, t: `${t}!` }))),
  cut: false,
});

describe('SubtitleTranslationDriver', () => {
  let h: TranslationHarness;

  beforeEach(async () => {
    h = await translationHarness();
    h.ollama.chat.mockImplementation(({ texts }: { texts: string[] }) =>
      Promise.resolve(answer(texts)),
    );
  });

  afterEach(async () => {
    h.driver.onModuleDestroy();
    jest.useRealTimers();
    await h.cleanup();
  });

  const write = (id: number, file: 'source.srt' | 'output.srt', text: string) =>
    h.staging.write(id, file, Buffer.from(text));

  const statuses = () => h.translations.map((row) => row.status);

  describe('dispatchNext', () => {
    it('starts the oldest request and never a second one while it is active', async () => {
      h.seed({ createdAt: new Date(2000) });
      h.seed({ createdAt: new Date(1000) });
      h.translations.sort((a, b) => Number(a.createdAt) - Number(b.createdAt));

      await Promise.all([h.driver.dispatchNext(), h.driver.dispatchNext()]);
      await h.driver.dispatchNext();

      expect(statuses()).toEqual(['EXTRACTING', 'QUEUED']);
      expect(h.stageQueue.addStageSource).toHaveBeenCalledTimes(1);
      expect(h.stageQueue.addStageSource).toHaveBeenCalledWith({
        subtitleTranslationId: 2,
      });
    });

    it('is not held back by a row waiting for or running an embed', async () => {
      h.embeds.push({ id: 7, status: 'RUNNING', tracks: [] });
      h.seed({ status: 'WAITING_EMBED', uploadEmbedId: 7 });
      h.seed({ status: 'EMBEDDING', resultEmbedId: 7 });
      h.seed();

      await h.driver.dispatchNext();

      expect(statuses()).toEqual(['WAITING_EMBED', 'EMBEDDING', 'EXTRACTING']);
    });

    it('fails a row whose source cannot be queued and moves to the next', async () => {
      h.stageQueue.addStageSource.mockRejectedValueOnce(new Error('redis'));
      h.seed();
      h.seed();

      await h.driver.dispatchNext();

      expect(statuses()).toEqual(['FAILED', 'EXTRACTING']);
    });

    it('never sends an uploaded source to the worker', async () => {
      h.embeds.push({ id: 7, status: 'COMPLETED', tracks: [] });
      h.seed({ uploadEmbedId: 7, sourceOrdinal: null });
      await write(1, 'source.srt', SOURCE_SRT);

      await h.driver.dispatchNext();

      expect(h.translations[0]).toMatchObject({
        status: 'TRANSLATING',
        cuesTotal: 2,
      });
      expect(h.runQueue.addTranslate).toHaveBeenCalledWith(1);
      expect(h.stageQueue.addStageSource).not.toHaveBeenCalled();
    });
  });

  describe('translate', () => {
    it("sends the administrator's rules to the model", async () => {
      const own = { vocabulary: 'instituto -> escuela', grammar: '' };
      h.rules.own.mockResolvedValue(own);
      h.seed({ status: 'TRANSLATING' });
      await write(1, 'source.srt', SOURCE_SRT);

      await h.driver.translate(1);

      expect(h.ollama.chat).toHaveBeenCalledWith(
        expect.objectContaining({ system: adaptEs419Prompt(own) }),
      );
    });

    it('translates, reports progress, embeds one Latino track and waits for it', async () => {
      h.seed({ status: 'TRANSLATING' });
      await write(1, 'source.srt', SOURCE_SRT);

      await h.driver.translate(1);

      expect(h.ollama.chat).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemma',
          baseUrl: 'http://ollama',
          system: adaptEs419Prompt(),
          texts: ['Hola', 'Vale'],
        }),
      );
      expect(h.translations[0]).toMatchObject({
        status: 'EMBEDDING',
        cuesDone: 2,
        resultEmbedId: 1,
      });
      expect(h.embeds[0].tracks).toEqual([
        expect.objectContaining({
          languageIso3: 'spa',
          trackTitle: 'Latino',
          isDefault: false,
          isForced: false,
          offsetMs: 0,
          provider: 'translation',
          provenance: 'gemma',
          stagedPath: join(h.stagingDir(1), 'output.srt'),
        }),
      ]);
      expect(await readFile(join(h.stagingDir(1), 'output.srt'), 'utf8')).toBe(
        SOURCE_SRT.replace('Hola', 'Hola!').replace('Vale', 'Vale!'),
      );
      expect(h.embedStaged.mock.calls[0][3]).toEqual([]);
    });

    it.each([
      [
        'its provider is disabled',
        () => {
          (h.models[0].provider as { enabled: boolean }).enabled = false;
        },
      ],
      ['it is deleted', () => h.models.splice(0, 1)],
    ])('stops at the next call when %s', async (_case, change) => {
      const cues = Array.from(
        { length: 31 },
        (_, i) => `${i + 1}\n00:00:01,000 --> 00:00:02,000\nline ${i}\n\n`,
      ).join('');
      h.seed({ status: 'TRANSLATING' });
      await write(1, 'source.srt', cues);
      h.ollama.chat.mockImplementation(({ texts }: { texts: string[] }) => {
        change();
        return Promise.resolve(answer(texts));
      });

      await h.driver.translate(1);

      expect(h.ollama.chat).toHaveBeenCalledTimes(1);
      expect(h.translations[0]).toMatchObject({
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_MODEL_UNAVAILABLE,
        cuesDone: 30,
      });
    });

    it('keeps running when the model loses only the in-use mark', async () => {
      h.models[0].inUse = false;
      h.seed({ status: 'TRANSLATING' });
      await write(1, 'source.srt', SOURCE_SRT);

      await h.driver.translate(1);

      expect(h.translations[0].status).toBe('EMBEDDING');
    });

    it('stores the provider key, deletes the staging and starts the next one', async () => {
      h.ollama.chat.mockRejectedValue(
        new LlmError(ERROR_KEYS.SUBTITLE_TRANSLATION_MODEL_NOT_FOUND),
      );
      h.seed({ status: 'TRANSLATING' });
      h.seed();
      await write(1, 'source.srt', SOURCE_SRT);

      await h.driver.translate(1);

      expect(h.translations[0]).toMatchObject({
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_MODEL_NOT_FOUND,
      });
      expect(statuses()[1]).toBe('EXTRACTING');
      await expect(readdir(h.stagingDir(1))).rejects.toThrow();
    });

    it('does nothing for a row that is no longer translating', async () => {
      h.seed({ status: 'FAILED' });

      await h.driver.translate(1);

      expect(h.ollama.chat).not.toHaveBeenCalled();
      expect(statuses()).toEqual(['FAILED']);
    });
  });

  describe('embedding the result', () => {
    const ready = async (over: Record<string, unknown> = {}) => {
      h.seed({ status: 'EMBEDDING', ...over });
      await write(1, 'output.srt', SOURCE_SRT);
    };

    it('retries while the title is busy, then embeds once it is free', async () => {
      h.sources.push({ movieId: 1, retiredAt: null, status: 'DOWNLOADING' });
      await ready();

      await h.driver.retryEmbeds();
      expect(statuses()).toEqual(['EMBEDDING']);
      expect(h.embeds).toEqual([]);

      h.sources.length = 0;
      await h.driver.retryEmbeds();
      expect(h.translations[0].resultEmbedId).toBe(1);
    });

    it('gives up with embed_busy after 30 minutes', async () => {
      h.sources.push({ movieId: 1, retiredAt: null, status: 'DOWNLOADING' });
      await ready();
      jest.useFakeTimers({ now: Date.now() + 30 * 60_000 + 1000 });

      await h.driver.embedResult(1);

      expect(h.translations[0]).toMatchObject({
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_BUSY,
      });
    });

    it('is file_gone after a newer encode, and nothing is embedded', async () => {
      h.jobs.push({ movieId: 1, status: 'COMPLETED', updatedAt: new Date() });
      await ready();

      await h.driver.embedResult(1);

      expect(h.translations[0]).toMatchObject({
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_FILE_GONE,
      });
      expect(h.embedStaged).not.toHaveBeenCalled();
    });

    it('is file_gone when the title now points at another file', async () => {
      await ready({ libraryPath: '/elsewhere/Movie.mkv' });

      await h.driver.embedResult(1);

      expect(h.translations[0].errorKey).toBe(
        ERROR_KEYS.SUBTITLE_TRANSLATION_FILE_GONE,
      );
      expect(h.embedStaged).not.toHaveBeenCalled();
    });

    it('never embeds twice', async () => {
      await ready();

      await Promise.all([h.driver.embedResult(1), h.driver.embedResult(1)]);
      await h.driver.embedResult(1);
      await h.driver.retryEmbeds();

      expect(h.embedStaged).toHaveBeenCalledTimes(1);
      expect(h.embeds).toHaveLength(1);
    });

    it('is embed_failed on any other refusal', async () => {
      await writeFile(h.mkv, 'mkv');
      await ready({ libraryPath: h.mkv });
      h.embedQueue.addEmbed.mockRejectedValue(new Error('redis'));

      await h.driver.embedResult(1);

      expect(h.translations[0]).toMatchObject({
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_FAILED,
      });
    });

    it.each([
      ['COMPLETED', 'COMPLETED', null],
      ['FAILED', 'FAILED', ERROR_KEYS.SUBTITLE_TRANSLATION_EMBED_FAILED],
    ])(
      'follows its embed %s when it is emitted',
      async (embed, status, errorKey) => {
        h.embeds.push({ id: 7, status: embed, tracks: [] });
        await ready({ resultEmbedId: 7 });

        await h.settled.emit(7);

        expect(h.translations[0]).toMatchObject({ status, errorKey });
        await expect(readdir(h.stagingDir(1))).rejects.toThrow();
      },
    );
  });

  describe('a translation waiting for its upload', () => {
    const waiting = async (embed: Record<string, unknown>) => {
      h.embeds.push({ id: 7, tracks: [], ...embed });
      h.seed({
        status: 'WAITING_EMBED',
        uploadEmbedId: 7,
        sourceOrdinal: null,
        sourceTitle: 'a.srt',
      });
      await h.staging.write(1, 'upload.srt', Buffer.from(SOURCE_SRT));
    };

    const source = () => readFile(join(h.stagingDir(1), 'source.srt'), 'utf8');

    it('is queued on COMPLETED with the stored offset, and settled twice shifts once', async () => {
      await waiting({
        status: 'COMPLETED',
        tracks: [{ fileName: 'a.srt', offsetMs: 1500 }],
      });
      h.seed({ status: 'TRANSLATING' });

      await h.driver.settleEmbeds();
      h.translations[0].status = 'WAITING_EMBED';
      await h.driver.settleEmbeds();

      expect(h.translations[0].status).toBe('QUEUED');
      expect(await source()).toContain('00:00:02,500 --> 00:00:03,500');
      expect(await readFile(join(h.stagingDir(1), 'upload.srt'), 'utf8')).toBe(
        SOURCE_SRT,
      );
    });

    it('fails with upload_not_embedded when the embed failed, without calling the model', async () => {
      await waiting({ status: 'FAILED' });

      await h.settled.emit(7);

      expect(h.translations[0]).toMatchObject({
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_UPLOAD_NOT_EMBEDDED,
      });
      expect(h.ollama.chat).not.toHaveBeenCalled();
      await expect(readdir(h.stagingDir(1))).rejects.toThrow();
    });

    it('is left alone while the embed runs', async () => {
      await waiting({ status: 'SYNCING' });

      await h.driver.settleEmbeds();

      expect(statuses()).toEqual(['WAITING_EMBED']);
    });
  });

  describe('recovery', () => {
    it('at boot fails TRANSLATING, keeps QUEUED and EXTRACTING, and sweeps dead staging', async () => {
      h.seed({ status: 'TRANSLATING' });
      h.seed({ status: 'EXTRACTING' });
      h.seed({ status: 'QUEUED' });
      h.seed({ status: 'COMPLETED' });
      await write(1, 'source.srt', SOURCE_SRT);
      await write(3, 'source.srt', SOURCE_SRT);
      await write(4, 'source.srt', SOURCE_SRT);

      await h.driver.onApplicationBootstrap();

      expect(statuses()).toEqual([
        'FAILED',
        'EXTRACTING',
        'QUEUED',
        'COMPLETED',
      ]);
      expect(h.translations[0].errorKey).toBe(
        ERROR_KEYS.SUBTITLE_TRANSLATION_INTERRUPTED,
      );
      await expect(readdir(h.stagingDir(1))).rejects.toThrow();
      await expect(readdir(h.stagingDir(4))).rejects.toThrow();
      expect(await readdir(h.stagingDir(3))).toEqual(['source.srt']);
    });

    it('on the worker boot fails EXTRACTING and starts the next one', async () => {
      h.seed({ status: 'EXTRACTING' });
      h.seed({ status: 'QUEUED' });

      await h.driver.reconcileOrphans();

      expect(h.translations[0]).toMatchObject({
        status: 'FAILED',
        errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_INTERRUPTED,
      });
      expect(statuses()[1]).toBe('EXTRACTING');
    });
  });
});
