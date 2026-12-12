// Defends against a disc video download that outlives its own row, or a secret that outlives its download.
// A download_gone answer mid-job that still sends a later report, or leaves disc-video-<id>.* in a
// folder api is unwinding, writes a file nobody owns with every status green. Cookies sent on a first
// attempt expose a real Google account on a video that never asked for an age check. A cancel keyed
// by the wrong id, or a message carrying both ids acted on, stops the wrong download (or a track)
// while the right one keeps hitting YouTube.

import type { Job } from 'bullmq';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { MusicDiscVideoDownloadDetails } from '../api/music-reports';
import type { RunYtDlpOptions, YtDlpOutcome } from '../download/run-ytdlp';
import { DownloadCancelledError } from '../download/run-ytdlp';
import { FACTS_PREFIX } from '../download/ytdlp-args';
import { ERROR_MUSIC_AGE_RESTRICTED, ERROR_MUSIC_DOWNLOAD_GONE } from '../i18n/error-keys';
import { KeyedError } from '../i18n/keyed-error';
import { createPacer } from '../pacing';
import type { MusicDiscVideoJob } from '../queue/types';
import { cancelDownload, parseCancelTarget } from './cancellation';
import {
  handleMusicDiscVideo,
  type MusicDiscVideoDeps,
  type MusicDiscVideoReports,
} from './music-disc-video.job';

const ID = 9;
const STEM = `disc-video-${ID}`;
const VIDEO_ID = 'Wg9rIYnKGxA';
const COOKIES = `# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tfake-session-value\n`;
const AGE_GATE: YtDlpOutcome = {
  exitCode: 1,
  stderr: 'ERROR: [youtube] Wg9rIYnKGxA: Sign in to confirm your age. This video may be inappropriate for some users.',
  factsLine: null,
};

function job(id = ID): Job<MusicDiscVideoJob> {
  return { id: `music-disc-video-${id}`, data: { discVideoDownloadId: id } } as Job<MusicDiscVideoJob>;
}

function gone(): KeyedError {
  return new KeyedError(ERROR_MUSIC_DOWNLOAD_GONE, 'gone');
}

function argAfter(args: string[], flag: string): string | null {
  const index = args.indexOf(flag);
  return index === -1 ? null : args[index + 1];
}

function waitForAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(new DownloadCancelledError());
      return;
    }
    signal.addEventListener('abort', () => reject(new DownloadCancelledError()), { once: true });
  });
}

describe('handleMusicDiscVideo', () => {
  let root: string;
  let outputDir: string;
  let details: MusicDiscVideoDownloadDetails;
  let deps: MusicDiscVideoDeps;
  let reports: { [K in keyof MusicDiscVideoReports]: Mock<MusicDiscVideoReports[K]> };
  let ytDlp: (call: { options: RunYtDlpOptions; cookies: string | null; output: string }) => Promise<YtDlpOutcome>;
  let calls: Array<string | null>;

  async function writeOutput(name: string): Promise<string> {
    const path = join(outputDir, name);
    await writeFile(path, 'audio bytes');
    return path;
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'music-disc-video-'));
    outputDir = join(root, 'downloads', 'music', '7');
    details = { id: ID, youtubeVideoId: VIDEO_ID, outputDir, youtubeCookies: null };
    calls = [];
    reports = {
      details: vi.fn<MusicDiscVideoReports['details']>(async () => details),
      started: vi.fn<MusicDiscVideoReports['started']>(async () => true),
      progress: vi.fn<MusicDiscVideoReports['progress']>(async () => true),
      downloaded: vi.fn<MusicDiscVideoReports['downloaded']>(async () => true),
      failed: vi.fn<MusicDiscVideoReports['failed']>(async () => true),
    };
    ytDlp = async () => ({ exitCode: 1, stderr: 'ERROR: unexpected', factsLine: null });
    deps = {
      reports,
      runYtDlp: async (args, options) => {
        const cookies = argAfter(args, '--cookies');
        const cookieText = cookies === null ? null : await readFile(cookies, 'utf8');
        calls.push(cookieText);
        return ytDlp({ options, cookies: cookieText, output: argAfter(args, '-o') ?? '' });
      },
      pacer: createPacer(0),
      cookiesDir: join(root, 'tmp', 'perceptor-music'),
      progressIntervalMs: 0,
      now: Date.now,
    };
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it('reports the file named disc-video-<id> relative to outputDir', async () => {
    ytDlp = async ({ output }) => {
      expect(output).toBe(join(outputDir, `${STEM}.%(ext)s`));
      const path = await writeOutput(`${STEM}.webm`);
      return { exitCode: 0, stderr: '', factsLine: `${FACTS_PREFIX}${path}|webm|opus|129.5|3600.4` };
    };

    await expect(handleMusicDiscVideo(job(), deps)).resolves.toBe('downloaded');

    expect(reports.downloaded).toHaveBeenCalledWith(ID, {
      relativePath: `${STEM}.webm`,
      container: 'webm',
      codec: 'opus',
      bitrateKbps: 130,
      durationMs: 3_600_400,
    });
    expect(await readdir(outputDir)).toEqual([`${STEM}.webm`]);
  });

  it('abandons silently and removes disc-video-<id>.* when a progress report answers download_gone', async () => {
    reports.progress.mockRejectedValue(gone());
    ytDlp = async ({ options }) => {
      await writeOutput(`${STEM}.webm.part`);
      options.onProgress?.(0.3);
      return waitForAbort(options.signal);
    };

    await expect(handleMusicDiscVideo(job(), deps)).resolves.toBe('gone');

    expect(reports.downloaded).not.toHaveBeenCalled();
    expect(reports.failed).not.toHaveBeenCalled();
    expect(await readdir(outputDir)).toEqual([]);
  });

  it('removes the finished file and reports nothing else when downloaded answers download_gone', async () => {
    reports.downloaded.mockRejectedValue(gone());
    ytDlp = async () => {
      const path = await writeOutput(`${STEM}.m4a`);
      return { exitCode: 0, stderr: '', factsLine: `${FACTS_PREFIX}${path}|m4a|mp4a.40.2|128|200` };
    };

    await expect(handleMusicDiscVideo(job(), deps)).resolves.toBe('gone');

    expect(reports.failed).not.toHaveBeenCalled();
    expect(await readdir(outputDir)).toEqual([]);
  });

  it('runs anonymously first and uses cookies only after an age-restricted failure', async () => {
    details.youtubeCookies = COOKIES;
    ytDlp = async ({ cookies }) => {
      if (cookies === null) return AGE_GATE;
      const path = await writeOutput(`${STEM}.webm`);
      return { exitCode: 0, stderr: '', factsLine: `${FACTS_PREFIX}${path}|webm|opus|130|100` };
    };

    await expect(handleMusicDiscVideo(job(), deps)).resolves.toBe('downloaded');

    expect(calls).toEqual([null, COOKIES]);
    expect(await readdir(deps.cookiesDir)).toEqual([]);
  });

  it('never sends cookies when the anonymous failure is not an age gate', async () => {
    details.youtubeCookies = COOKIES;
    ytDlp = async () => ({ exitCode: 1, stderr: 'ERROR: unexpected', factsLine: null });

    await expect(handleMusicDiscVideo(job(), deps)).resolves.toBe('failed');

    expect(calls).toEqual([null]);
  });

  it('reports an age-restricted failure as retryable when there are no cookies', async () => {
    ytDlp = async () => AGE_GATE;

    await expect(handleMusicDiscVideo(job(), deps)).resolves.toBe('failed');

    expect(reports.failed).toHaveBeenCalledWith(ID, ERROR_MUSIC_AGE_RESTRICTED, true);
    expect(calls).toEqual([null]);
  });

  it('aborts the running job on a cancel by discVideoDownloadId, reporting nothing', async () => {
    ytDlp = async ({ options }) => {
      await writeOutput(`${STEM}.webm.part`);
      expect(cancelDownload('track', ID)).toBe(false);
      expect(cancelDownload('disc-video', ID)).toBe(true);
      return waitForAbort(options.signal);
    };

    await expect(handleMusicDiscVideo(job(), deps)).resolves.toBe('cancelled');

    expect(reports.downloaded).not.toHaveBeenCalled();
    expect(reports.failed).not.toHaveBeenCalled();
    expect(await readdir(outputDir)).toEqual([]);
    expect(cancelDownload('disc-video', ID)).toBe(false);
  });
});

describe('parseCancelTarget', () => {
  it('routes exactly one id by kind', () => {
    expect(parseCancelTarget({ trackDownloadId: 4 })).toEqual({ kind: 'track', id: 4 });
    expect(parseCancelTarget({ discVideoDownloadId: 4 })).toEqual({ kind: 'disc-video', id: 4 });
  });

  it('ignores a message with both ids, neither, or a non-number', () => {
    expect(parseCancelTarget({ trackDownloadId: 4, discVideoDownloadId: 4 })).toBeNull();
    expect(parseCancelTarget({})).toBeNull();
    expect(parseCancelTarget({ trackDownloadId: '4' as unknown as number })).toBeNull();
  });
});
