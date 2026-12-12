import { isAbsolute } from 'node:path';
import { UnrecoverableError, type Job } from 'bullmq';
import * as musicReports from '../api/music-reports';
import type { MusicDiscVideoDownloadDetails, MusicDiscVideoDownloadedInput } from '../api/music-reports';
import { classifyFailure, type ClassifiedFailure } from '../download/classify-failure';
import { COOKIES_DIR } from '../download/cookies-file';
import { isDownloadedFileInPlace, parseFormatFacts } from '../download/format-facts';
import { DownloadCancelledError, runYtDlp, type RunYtDlpOptions, type YtDlpOutcome } from '../download/run-ytdlp';
import { removeTrackFiles } from '../download/scratch';
import { ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES } from '../i18n/error-keys';
import { youtubePacer, type Pacer } from '../pacing';
import type { MusicDiscVideoJob } from '../queue/types';
import { registerDownload, releaseDownload } from './cancellation';
import {
  AbandonedError,
  DOWNLOAD_FAILED,
  createProgressThrottle,
  describe,
  isDownloadGone,
  lastLine,
  runYtDlpAnonymousThenCookies,
  type ProgressThrottle,
} from './download-shared';
import { PROGRESS_INTERVAL_MS } from './music-track.job';

export type MusicDiscVideoReports = {
  details(id: number): Promise<MusicDiscVideoDownloadDetails>;
  started(id: number): Promise<boolean>;
  progress(id: number, progress: number): Promise<boolean>;
  downloaded(id: number, input: MusicDiscVideoDownloadedInput): Promise<boolean>;
  failed(id: number, errorKey: string, retryable: boolean): Promise<boolean>;
};

export type MusicDiscVideoDeps = {
  reports: MusicDiscVideoReports;
  runYtDlp(args: string[], options: RunYtDlpOptions): Promise<YtDlpOutcome>;
  pacer: Pacer;
  cookiesDir: string;
  progressIntervalMs: number;
  now(): number;
};

export type MusicDiscVideoOutcome = 'downloaded' | 'failed' | 'gone' | 'cancelled';

export function defaultMusicDiscVideoDeps(): MusicDiscVideoDeps {
  return {
    reports: {
      details: musicReports.musicDiscVideoDownloadDetails,
      started: musicReports.musicDiscVideoDownloadStarted,
      progress: musicReports.musicDiscVideoDownloadProgress,
      downloaded: musicReports.musicDiscVideoDownloaded,
      failed: musicReports.musicDiscVideoDownloadFailed,
    },
    runYtDlp,
    pacer: youtubePacer,
    cookiesDir: COOKIES_DIR,
    progressIntervalMs: PROGRESS_INTERVAL_MS,
    now: Date.now,
  };
}

export function discVideoFileStem(id: number): string {
  return `disc-video-${id}`;
}

// Spec 162, REQ-8 REQ-9 NFR-1 NFR-4
export async function runMusicDiscVideo(
  id: number,
  signal: AbortSignal,
  deps: MusicDiscVideoDeps,
): Promise<MusicDiscVideoOutcome> {
  const label = `disc video download ${id}`;
  const stem = discVideoFileStem(id);
  const download = new AbortController();
  let abandoned: 'gone' | 'cancelled' | null = null;
  const abandon = (outcome: 'gone' | 'cancelled') => {
    abandoned ??= outcome;
    download.abort();
  };
  const onCancel = () => abandon('cancelled');
  signal.addEventListener('abort', onCancel, { once: true });
  if (signal.aborted) abandon('cancelled');

  let outputDir: string | null = null;
  let delivered = false;
  let progress: ProgressThrottle | null = null;

  const checkpoint = () => {
    if (abandoned !== null) throw new AbandonedError(abandoned);
  };

  const fail = async (failure: ClassifiedFailure): Promise<MusicDiscVideoOutcome> => {
    await deps.reports.failed(id, failure.errorKey, failure.retryable);
    return 'failed';
  };

  try {
    checkpoint();
    const details = await deps.reports.details(id);
    checkpoint();
    if (!isAbsolute(details.outputDir)) {
      console.error(`[music] ${label}: api answered a non-absolute outputDir`);
      return await fail(DOWNLOAD_FAILED);
    }
    outputDir = details.outputDir;

    await deps.reports.started(id);
    checkpoint();

    const throttle = createProgressThrottle({
      label,
      intervalMs: deps.progressIntervalMs,
      now: deps.now,
      report: (fraction) => deps.reports.progress(id, fraction),
      onGone: () => abandon('gone'),
    });
    progress = throttle;

    const dir = outputDir;
    let outcome: YtDlpOutcome;
    let withCookies = false;
    try {
      ({ outcome, withCookies } = await runYtDlpAnonymousThenCookies({
        label,
        videoId: details.youtubeVideoId,
        outputDir: dir,
        fileStem: stem,
        cookies: details.youtubeCookies,
        signal: download.signal,
        onProgress: throttle.onProgress,
        afterAnonymous: async () => {
          await throttle.settled();
          checkpoint();
        },
        deps,
      }));
    } catch (error) {
      checkpoint();
      if (error instanceof DownloadCancelledError) throw error;
      console.error(`[music] ${label}: could not run yt-dlp: ${describe(error)}`);
      return await fail(DOWNLOAD_FAILED);
    }
    await throttle.settled();
    checkpoint();

    if (outcome.exitCode !== 0) {
      let failure = classifyFailure(outcome.stderr);
      if (withCookies && failure.kind === 'blocked') {
        failure = { ...failure, errorKey: ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES };
      }
      console.error(`[music] ${label}: yt-dlp exited ${outcome.exitCode} (${failure.errorKey}): ${lastLine(outcome.stderr)}`);
      return await fail(failure);
    }

    const facts = parseFormatFacts(outcome.factsLine);
    if (facts === null || !facts.fileName.startsWith(`${stem}.`) || !(await isDownloadedFileInPlace(facts, dir))) {
      console.error(`[music] ${label}: yt-dlp exited 0 without a usable file`);
      return await fail(DOWNLOAD_FAILED);
    }

    await deps.reports.downloaded(id, {
      relativePath: facts.fileName,
      container: facts.container,
      codec: facts.codec,
      bitrateKbps: facts.bitrateKbps,
      durationMs: facts.durationMs,
    });
    delivered = true;
    return 'downloaded';
  } catch (error) {
    if (error instanceof AbandonedError) return error.outcome;
    if (isDownloadGone(error)) return 'gone';
    if (abandoned !== null) return abandoned;
    throw error;
  } finally {
    signal.removeEventListener('abort', onCancel);
    if (!delivered && outputDir !== null) {
      await progress?.settled();
      const removed = await removeTrackFiles(outputDir, stem);
      if (removed.length > 0) console.log(`[music] ${label}: removed ${removed.join(', ')}`);
    }
  }
}

// Spec 162, NFR-4
export async function handleMusicDiscVideo(
  job: Job<MusicDiscVideoJob>,
  deps: MusicDiscVideoDeps = defaultMusicDiscVideoDeps(),
): Promise<MusicDiscVideoOutcome> {
  const id = job.data?.discVideoDownloadId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    throw new UnrecoverableError(`music-disc-video job ${job.id} carries no discVideoDownloadId`);
  }
  const signal = registerDownload('disc-video', id);
  try {
    const outcome = await runMusicDiscVideo(id, signal, deps);
    console.log(`[music] disc video download ${id}: ${outcome}`);
    return outcome;
  } catch (error) {
    console.error(`[music] disc video download ${id} failed:`, error);
    if (error instanceof UnrecoverableError) throw error;
    throw new UnrecoverableError(describe(error));
  } finally {
    releaseDownload('disc-video', id, signal);
    await deps.pacer.wait();
  }
}
