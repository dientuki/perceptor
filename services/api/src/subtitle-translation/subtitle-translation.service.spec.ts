// The worker retries a report until it is acknowledged, so the same report arrives twice and a
// late one arrives for a row that already ended. Without the status guard the first moves a dead
// translation back to life and the second starts a second run, both with no error anywhere.
import { ERROR_KEYS } from '@/i18n/error-keys';
import { SubtitleTranslationService } from './subtitle-translation.service';
import {
  SOURCE_SRT,
  translationHarness,
  TranslationHarness,
} from './testing/translation-harness';

describe('SubtitleTranslationService', () => {
  let h: TranslationHarness;
  let service: SubtitleTranslationService;

  beforeEach(async () => {
    h = await translationHarness();
    service = new SubtitleTranslationService(
      h.prisma as never,
      h.driver,
      h.staging,
    );
  });

  afterEach(() => h.cleanup());

  const extracting = async () => {
    h.seed({ status: 'EXTRACTING' });
    await h.staging.write(1, 'source.srt', Buffer.from(SOURCE_SRT));
  };

  it('moves EXTRACTING to TRANSLATING once, however often it is reported', async () => {
    await extracting();

    await expect(service.sourceStaged(1)).resolves.toBe(true);
    await expect(service.sourceStaged(1)).resolves.toBe(true);

    expect(h.translations[0]).toMatchObject({
      status: 'TRANSLATING',
      cuesTotal: 2,
    });
    expect(h.runQueue.addTranslate).toHaveBeenCalledTimes(1);
  });

  it('fails a staged source with no cue as source_unreadable', async () => {
    h.seed({ status: 'EXTRACTING' });
    await h.staging.write(1, 'source.srt', Buffer.from('nothing'));

    await service.sourceStaged(1);

    expect(h.translations[0]).toMatchObject({
      status: 'FAILED',
      errorKey: ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_UNREADABLE,
    });
    expect(h.runQueue.addTranslate).not.toHaveBeenCalled();
  });

  it.each(['WAITING_EMBED', 'QUEUED', 'EMBEDDING', 'COMPLETED', 'FAILED'])(
    'refuses a staged report for a %s row and changes nothing',
    async (status) => {
      h.seed({ status });

      await expect(service.sourceStaged(1)).resolves.toBe(false);

      expect(h.translations[0].status).toBe(status);
      expect(h.runQueue.addTranslate).not.toHaveBeenCalled();
    },
  );

  it.each(['COMPLETED', 'FAILED'])(
    'never moves a %s row on a worker failure',
    async (status) => {
      h.seed({ status });

      await expect(
        service.workerFailed(
          1,
          ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_MISMATCH,
        ),
      ).resolves.toBe(false);

      expect(h.translations[0]).toMatchObject({ status, errorKey: null });
    },
  );

  it('stores a worker key once and acknowledges the repeat', async () => {
    h.seed({ status: 'EXTRACTING' });
    const key = ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_MISMATCH;

    await expect(service.workerFailed(1, key)).resolves.toBe(true);
    await expect(service.workerFailed(1, key)).resolves.toBe(true);

    expect(h.translations[0]).toMatchObject({
      status: 'FAILED',
      errorKey: key,
    });
  });

  it('never stores a key the worker does not own', async () => {
    h.seed({ status: 'EXTRACTING' });

    await service.workerFailed(1, 'error.anything');

    expect(h.translations[0].errorKey).toBe(
      ERROR_KEYS.SUBTITLE_TRANSLATION_SOURCE_UNREADABLE,
    );
  });

  it('answers false for an unknown id', async () => {
    await expect(service.sourceStaged(99)).resolves.toBe(false);
    await expect(service.workerFailed(99, 'x')).resolves.toBe(false);
  });
});
