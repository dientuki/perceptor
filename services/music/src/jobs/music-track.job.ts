import { mkdir } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { UnrecoverableError, type Job } from 'bullmq';
import * as musicReports from '../api/music-reports';
import type { MusicCandidateInput, MusicDownloadedInput, MusicTrackDownloadDetails } from '../api/music-reports';
import { classifyFailure, isBlockedRequestError, type ClassifiedFailure } from '../download/classify-failure';
import { COOKIES_DIR, withCookiesFile } from '../download/cookies-file';
import { isDownloadedFileInPlace, parseFormatFacts } from '../download/format-facts';
import { DownloadCancelledError, runYtDlp, type RunYtDlpOptions, type YtDlpOutcome } from '../download/run-ytdlp';
import { removeTrackFiles } from '../download/scratch';
import { buildYtDlpArgs } from '../download/ytdlp-args';
import {
  ERROR_MUSIC_DOWNLOAD_FAILED,
  ERROR_MUSIC_DOWNLOAD_GONE,
  ERROR_MUSIC_YOUTUBE_BLOCKED,
  ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES,
} from '../i18n/error-keys';
import { KeyedError } from '../i18n/keyed-error';
import type { SearchCandidate, TrackQuery } from '../match/candidate';
import { scoreCandidates, type ScoredCandidate } from '../match/score';
import { searchYoutubeMusic } from '../match/search';
import { youtubePacer, type Pacer } from '../pacing';
import type { MusicTrackJob } from '../queue/types';
import { registerTrackDownload, releaseTrackDownload } from './cancellation';

export const PROGRESS_INTERVAL_MS = 2_000;

export type MusicReports = {
  details(id: number): Promise<MusicTrackDownloadDetails>;
  started(id: number): Promise<boolean>;
  matched(id: number, candidates: MusicCandidateInput[], chosenVideoId: string | null): Promise<boolean>;
  progress(id: number, progress: number): Promise<boolean>;
  downloaded(id: number, input: MusicDownloadedInput): Promise<boolean>;
  failed(id: number, errorKey: string, retryable: boolean): Promise<boolean>;
  blocked(id: number, errorKey: string): Promise<boolean>;
};

export type MusicTrackDeps = {
  reports: MusicReports;
  search(track: TrackQuery, signal: AbortSignal): Promise<SearchCandidate[]>;
  runYtDlp(args: string[], options: RunYtDlpOptions): Promise<YtDlpOutcome>;
  pacer: Pacer;
  cookiesDir: string;
  progressIntervalMs: number;
  now(): number;
};

export type MusicTrackOutcome = 'downloaded' | 'matched' | 'no_match' | 'failed' | 'blocked' | 'gone' | 'cancelled';

export function defaultMusicTrackDeps(): MusicTrackDeps {
  return {
    reports: {
      details: musicReports.musicTrackDownloadDetails,
      started: musicReports.musicTrackDownloadStarted,
      matched: musicReports.musicTrackMatched,
      progress: musicReports.musicTrackDownloadProgress,
      downloaded: musicReports.musicTrackDownloaded,
      failed: musicReports.musicTrackDownloadFailed,
      blocked: musicReports.musicServiceBlocked,
    },
    search: (track, signal) => searchYoutubeMusic(track, signal),
    runYtDlp,
    pacer: youtubePacer,
    cookiesDir: COOKIES_DIR,
    progressIntervalMs: PROGRESS_INTERVAL_MS,
    now: Date.now,
  };
}

const DOWNLOAD_FAILED: ClassifiedFailure = {
  kind: 'download_failed',
  errorKey: ERROR_MUSIC_DOWNLOAD_FAILED,
  retryable: true,
};

class AbandonedError extends Error {
  constructor(readonly outcome: 'gone' | 'cancelled') {
    super(`track download ${outcome}`);
    this.name = 'AbandonedError';
  }
}

export function isDownloadGone(error: unknown): boolean {
  return error instanceof KeyedError && error.key === ERROR_MUSIC_DOWNLOAD_GONE;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lastLine(text: string): string {
  const lines = text.trim().split('\n');
  return lines[lines.length - 1]?.trim() ?? '';
}

// Spec 126, REQ-13
export function classifySearchFailure(error: unknown): ClassifiedFailure {
  if (isBlockedRequestError(error)) {
    return { kind: 'blocked', errorKey: ERROR_MUSIC_YOUTUBE_BLOCKED, retryable: true };
  }
  return DOWNLOAD_FAILED;
}

function toCandidateInput(candidate: ScoredCandidate): MusicCandidateInput {
  return {
    videoId: candidate.videoId,
    title: candidate.title,
    channel: candidate.channel,
    durationMs: candidate.durationMs,
    kind: candidate.kind,
    score: candidate.score,
    passed: candidate.passed,
    thumbnailUrl: candidate.thumbnailUrl,
  };
}

async function reportFailure(
  id: number,
  failure: ClassifiedFailure,
  deps: MusicTrackDeps,
): Promise<MusicTrackOutcome> {
  if (failure.kind === 'blocked') {
    await deps.reports.blocked(id, failure.errorKey);
    return 'blocked';
  }
  await deps.reports.failed(id, failure.errorKey, failure.retryable);
  return 'failed';
}

// Spec 126, REQ-3 REQ-4 REQ-5 REQ-12 REQ-13 REQ-14 NFR-4
export async function runMusicTrack(
  id: number,
  signal: AbortSignal,
  deps: MusicTrackDeps,
): Promise<MusicTrackOutcome> {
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
  let progressInFlight: Promise<void> | null = null;

  const checkpoint = () => {
    if (abandoned !== null) throw new AbandonedError(abandoned);
  };

  try {
    checkpoint();
    const details = await deps.reports.details(id);
    checkpoint();
    if (!isAbsolute(details.outputDir)) {
      console.error(`[music] track download ${id}: api answered a non-absolute outputDir`);
      return await reportFailure(id, DOWNLOAD_FAILED, deps);
    }
    // Spec 131, REQ-10
    if (details.matchOnly && details.youtubeVideoId !== null) {
      console.error(`[music] track download ${id}: api sent a video for a match-only row; nothing done`);
      return 'matched';
    }
    outputDir = details.outputDir;

    await deps.reports.started(id);
    checkpoint();

    let videoId = details.youtubeVideoId;
    if (videoId === null) {
      const track: TrackQuery = {
        artistName: details.artistName,
        trackArtistName: details.trackArtistName,
        trackTitle: details.trackTitle,
        albumTitle: details.albumTitle,
        durationMs: details.durationMs,
        recordingDisambiguation: details.recordingDisambiguation,
        compilation: details.compilation,
      };
      let found: SearchCandidate[];
      try {
        found = await deps.search(track, download.signal);
      } catch (error) {
        checkpoint();
        const failure = classifySearchFailure(error);
        console.error(`[music] track download ${id}: search failed (${failure.errorKey}): ${describe(error)}`);
        return await reportFailure(id, failure, deps);
      }
      checkpoint();
      const { candidates, chosen } = scoreCandidates(track, found);
      await deps.reports.matched(id, candidates.map(toCandidateInput), chosen?.videoId ?? null);
      checkpoint();
      if (chosen === null) return 'no_match';
      // Spec 131, REQ-10
      if (details.matchOnly) return 'matched';
      videoId = chosen.videoId;
    }

    let lastProgressAt = Number.NEGATIVE_INFINITY;
    const onProgress = (fraction: number) => {
      const now = deps.now();
      if (progressInFlight !== null || now - lastProgressAt < deps.progressIntervalMs) return;
      lastProgressAt = now;
      progressInFlight = deps.reports
        .progress(id, fraction)
        .then(
          () => undefined,
          (error: unknown) => {
            if (isDownloadGone(error)) {
              abandon('gone');
              return;
            }
            console.error(`[music] track download ${id}: progress report failed: ${describe(error)}`);
          },
        )
        .finally(() => {
          progressInFlight = null;
        });
    };

    const chosenVideoId = videoId;
    const dir = outputDir;
    const attempt = (cookiesPath: string | null) =>
      deps.pacer.run(() => {
        console.log(`[music] track download ${id}: yt-dlp attempt ${cookiesPath === null ? 'anonymous' : 'with --cookies'}`);
        return deps.runYtDlp(
          buildYtDlpArgs({ videoId: chosenVideoId, outputDir: dir, fileStem: String(id), cookiesPath }),
          { signal: download.signal, onProgress },
        );
      }, download.signal);

    let outcome: YtDlpOutcome;
    let withCookies = false;
    try {
      await mkdir(dir, { recursive: true });
      // Spec 149, REQ-1 REQ-2 NFR-2
      outcome = await attempt(null);
      await progressInFlight;
      checkpoint();
      if (
        outcome.exitCode !== 0 &&
        details.youtubeCookies?.trim() &&
        classifyFailure(outcome.stderr).kind === 'age_restricted'
      ) {
        console.log(`[music] track download ${id}: anonymous attempt was age-restricted, retrying with cookies`);
        withCookies = true;
        outcome = await withCookiesFile(details.youtubeCookies, attempt, deps.cookiesDir);
      }
    } catch (error) {
      checkpoint();
      if (error instanceof DownloadCancelledError) throw error;
      console.error(`[music] track download ${id}: could not run yt-dlp: ${describe(error)}`);
      return await reportFailure(id, DOWNLOAD_FAILED, deps);
    }
    await progressInFlight;
    checkpoint();

    if (outcome.exitCode !== 0) {
      let failure = classifyFailure(outcome.stderr);
      // Spec 149, REQ-3
      if (withCookies && failure.kind === 'blocked') {
        failure = { ...failure, errorKey: ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES };
      }
      console.error(
        `[music] track download ${id}: yt-dlp exited ${outcome.exitCode} (${failure.errorKey}): ${lastLine(outcome.stderr)}`,
      );
      return await reportFailure(id, failure, deps);
    }

    const facts = parseFormatFacts(outcome.factsLine);
    if (
      facts === null ||
      !facts.fileName.startsWith(`${id}.`) ||
      !(await isDownloadedFileInPlace(facts, dir))
    ) {
      console.error(`[music] track download ${id}: yt-dlp exited 0 without a usable file`);
      return await reportFailure(id, DOWNLOAD_FAILED, deps);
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
      await progressInFlight;
      const removed = await removeTrackFiles(outputDir, String(id));
      if (removed.length > 0) console.log(`[music] track download ${id}: removed ${removed.join(', ')}`);
    }
  }
}

// Spec 126, REQ-12 NFR-1
export async function handleMusicTrack(
  job: Job<MusicTrackJob>,
  deps: MusicTrackDeps = defaultMusicTrackDeps(),
): Promise<MusicTrackOutcome> {
  const id = job.data?.trackDownloadId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    throw new UnrecoverableError(`music-track job ${job.id} carries no trackDownloadId`);
  }
  const signal = registerTrackDownload(id);
  try {
    const outcome = await runMusicTrack(id, signal, deps);
    console.log(`[music] track download ${id}: ${outcome}`);
    return outcome;
  } catch (error) {
    console.error(`[music] track download ${id} failed:`, error);
    if (error instanceof UnrecoverableError) throw error;
    throw new UnrecoverableError(describe(error));
  } finally {
    releaseTrackDownload(id, signal);
    await deps.pacer.wait();
  }
}
