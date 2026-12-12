import { mkdir } from 'node:fs/promises';
import { classifyFailure, type ClassifiedFailure } from '../download/classify-failure';
import { withCookiesFile } from '../download/cookies-file';
import type { RunYtDlpOptions, YtDlpOutcome } from '../download/run-ytdlp';
import { buildYtDlpArgs } from '../download/ytdlp-args';
import { ERROR_MUSIC_DOWNLOAD_FAILED, ERROR_MUSIC_DOWNLOAD_GONE } from '../i18n/error-keys';
import { KeyedError } from '../i18n/keyed-error';
import type { Pacer } from '../pacing';

export const DOWNLOAD_FAILED: ClassifiedFailure = {
  kind: 'download_failed',
  errorKey: ERROR_MUSIC_DOWNLOAD_FAILED,
  retryable: true,
};

export class AbandonedError extends Error {
  constructor(readonly outcome: 'gone' | 'cancelled') {
    super(`download ${outcome}`);
    this.name = 'AbandonedError';
  }
}

export function isDownloadGone(error: unknown): boolean {
  return error instanceof KeyedError && error.key === ERROR_MUSIC_DOWNLOAD_GONE;
}

export function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function lastLine(text: string): string {
  const lines = text.trim().split('\n');
  return lines[lines.length - 1]?.trim() ?? '';
}

export type ProgressThrottle = {
  onProgress(fraction: number): void;
  settled(): Promise<void>;
};

// Spec 126, REQ-7
export function createProgressThrottle(options: {
  label: string;
  intervalMs: number;
  now(): number;
  report(fraction: number): Promise<boolean>;
  onGone(): void;
}): ProgressThrottle {
  let inFlight: Promise<void> | null = null;
  let lastAt = Number.NEGATIVE_INFINITY;
  return {
    onProgress(fraction) {
      const now = options.now();
      if (inFlight !== null || now - lastAt < options.intervalMs) return;
      lastAt = now;
      inFlight = options
        .report(fraction)
        .then(
          () => undefined,
          (error: unknown) => {
            if (isDownloadGone(error)) {
              options.onGone();
              return;
            }
            console.error(`[music] ${options.label}: progress report failed: ${describe(error)}`);
          },
        )
        .finally(() => {
          inFlight = null;
        });
    },
    async settled() {
      await inFlight;
    },
  };
}

export type YtDlpRunDeps = {
  pacer: Pacer;
  runYtDlp(args: string[], options: RunYtDlpOptions): Promise<YtDlpOutcome>;
  cookiesDir: string;
};

// Spec 149, REQ-1 REQ-2 NFR-2
export async function runYtDlpAnonymousThenCookies(options: {
  label: string;
  videoId: string;
  outputDir: string;
  fileStem: string;
  cookies: string | null;
  signal: AbortSignal;
  onProgress(fraction: number): void;
  afterAnonymous(): Promise<void>;
  deps: YtDlpRunDeps;
}): Promise<{ outcome: YtDlpOutcome; withCookies: boolean }> {
  const { deps } = options;
  const attempt = (cookiesPath: string | null) =>
    deps.pacer.run(() => {
      console.log(`[music] ${options.label}: yt-dlp attempt ${cookiesPath === null ? 'anonymous' : 'with --cookies'}`);
      return deps.runYtDlp(
        buildYtDlpArgs({
          videoId: options.videoId,
          outputDir: options.outputDir,
          fileStem: options.fileStem,
          cookiesPath,
        }),
        { signal: options.signal, onProgress: options.onProgress },
      );
    }, options.signal);

  await mkdir(options.outputDir, { recursive: true });
  let outcome = await attempt(null);
  await options.afterAnonymous();
  let withCookies = false;
  if (
    outcome.exitCode !== 0 &&
    options.cookies?.trim() &&
    classifyFailure(outcome.stderr).kind === 'age_restricted'
  ) {
    console.log(`[music] ${options.label}: anonymous attempt was age-restricted, retrying with cookies`);
    withCookies = true;
    outcome = await withCookiesFile(options.cookies, attempt, deps.cookiesDir);
  }
  return { outcome, withCookies };
}
