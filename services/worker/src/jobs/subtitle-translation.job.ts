import type { Job } from 'bullmq';
import { mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { SubtitleTranslationJob } from '../queue/types';
import {
  subtitleTranslationDetails,
  subtitleTranslationSourceStaged,
  subtitleTranslationWorkerFailed,
} from '../api/subtitle-translation-reports';
import type { SubtitleTranslationDetails } from '../api/subtitle-translation-reports';
import { deliverReport } from '../api/deliver-report';
import { runFfmpegCapture } from '../ffmpeg/capture';
import { getMetadata } from '../ffmpeg/metadata';
import {
  ERROR_SUBTITLE_TRANSLATION_SOURCE_MISMATCH,
  ERROR_SUBTITLE_TRANSLATION_SOURCE_UNREADABLE,
} from '../i18n/error-keys';
import { KeyedError } from '../i18n/keyed-error';
import { resolveTextSource } from '../subtitles/subtitle-sources';

const STDERR_TAIL_CHARS = 2000;

async function extract(details: SubtitleTranslationDetails): Promise<void> {
  const { filePath, sourceOrdinal, stagedSourcePath } = details;
  await mkdir(dirname(stagedSourcePath), { recursive: true });
  const result = await runFfmpegCapture(
    [
      '-nostdin',
      '-v', 'error',
      '-y',
      '-i', filePath,
      '-map', `0:s:${sourceOrdinal}`,
      '-c:s', 'srt',
      '-f', 'srt',
      stagedSourcePath,
    ],
    new AbortController().signal,
    { binary: 'ffmpeg' },
  );
  if (result.code !== 0) {
    throw new Error(
      `ffmpeg failed with exit code ${result.code}: ${result.stderr.slice(-STDERR_TAIL_CHARS)}`,
    );
  }
  if ((await stat(stagedSourcePath)).size === 0) {
    throw new Error(`ffmpeg wrote an empty subtitle to ${stagedSourcePath}`);
  }
}

// Spec 105, REQ-11
export async function handleStageSource(job: Job<SubtitleTranslationJob>): Promise<void> {
  const id = job.data.subtitleTranslationId;
  const fail = async (errorKey: string) => {
    await deliverReport(`subtitleTranslationWorkerFailed(${id})`, () =>
      subtitleTranslationWorkerFailed(id, errorKey),
    );
  };

  try {
    let details: SubtitleTranslationDetails;
    try {
      details = await deliverReport(`subtitleTranslationDetails(${id})`, () =>
        subtitleTranslationDetails(id),
      );
    } catch (err) {
      if (err instanceof KeyedError) {
        console.log(`[subtitle-translation] ${id}: ${err.key}, reporting nothing`);
        return;
      }
      throw err;
    }

    const { metadata } = await getMetadata(details.filePath);
    const source = resolveTextSource(
      metadata.streams ?? [],
      details.sourceOrdinal,
      details.sourceLanguageIso3,
    );
    if (!source) {
      console.log(
        `[subtitle-translation] ${id}: subtitle track ${details.sourceOrdinal} of ${details.filePath} is not the requested ${details.sourceLanguageIso3} text track`,
      );
      await fail(ERROR_SUBTITLE_TRANSLATION_SOURCE_MISMATCH);
      return;
    }

    await extract(details);

    const accepted = await deliverReport(`subtitleTranslationSourceStaged(${id})`, () =>
      subtitleTranslationSourceStaged(id),
    );
    if (!accepted) {
      console.log(`[subtitle-translation] ${id} no longer extracting, nothing else to do`);
    }
  } catch (err) {
    console.error(`[subtitle-translation] ${id} failed:`, err);
    await fail(ERROR_SUBTITLE_TRANSLATION_SOURCE_UNREADABLE);
  }
}
