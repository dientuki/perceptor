// Defends against a track download that outlives its own row, or a secret that outlives its download.
// A `download_gone` answer mid-job that still sends a later report, or leaves yt-dlp's scratch in a
// folder api is unwinding, writes a file nobody owns with every status green. A cancellation that
// reports an outcome resurrects a track the user deleted. A cookies file left behind by a failure
// keeps a Google account session on disk after the job that needed it is over. A match-only job that
// still downloads files the album from YouTube while the torrent meant to cover it covers nothing.
// A recording disambiguation dropped between the details and the scoring sends every track of a
// live album to no_match although its live videos are on YouTube. Cookies sent on a download that
// never asked for an age check expose a real Google account while every status stays green, and an
// anonymous block blamed on the cookies makes an administrator replace a working export.

import type { Job } from 'bullmq';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { MusicTrackDownloadDetails } from '../api/music-reports';
import type { RunYtDlpOptions, YtDlpOutcome } from '../download/run-ytdlp';
import { DownloadCancelledError } from '../download/run-ytdlp';
import { FACTS_PREFIX } from '../download/ytdlp-args';
import {
  ERROR_MUSIC_AGE_RESTRICTED,
  ERROR_MUSIC_DOWNLOAD_FAILED,
  ERROR_MUSIC_DOWNLOAD_GONE,
  ERROR_MUSIC_VIDEO_UNAVAILABLE,
  ERROR_MUSIC_YOUTUBE_BLOCKED,
  ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES,
} from '../i18n/error-keys';
import { KeyedError } from '../i18n/keyed-error';
import type { SearchCandidate } from '../match/candidate';
import { createPacer } from '../pacing';
import type { MusicTrackJob } from '../queue/types';
import { cancelTrackDownload } from './cancellation';
import { handleMusicTrack, type MusicReports, type MusicTrackDeps } from './music-track.job';

const ID = 41;
const VIDEO_ID = 'abcdefghijk';
const COOKIE_VALUE = 'fake-session-value';
const COOKIES = `# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\t${COOKIE_VALUE}\n`;

const AGE_GATE: YtDlpOutcome = {
  exitCode: 1,
  stderr: 'ERROR: [youtube] abcdefghijk: Sign in to confirm your age. This video may be inappropriate for some users.',
  factsLine: null,
};

const BOT_CHECK: YtDlpOutcome = {
  exitCode: 1,
  stderr: "ERROR: [youtube] abcdefghijk: Sign in to confirm you're not a bot.",
  factsLine: null,
};

function gone(): KeyedError {
  return new KeyedError(ERROR_MUSIC_DOWNLOAD_GONE, 'gone');
}

function job(id = ID): Job<MusicTrackJob> {
  return { id: `music-track-${id}`, data: { trackDownloadId: id } } as Job<MusicTrackJob>;
}

type YtDlpCall = { args: string[]; options: RunYtDlpOptions; cookies: string | null; outputPattern: string };

function argAfter(args: string[], flag: string): string | null {
  const index = args.indexOf(flag);
  return index === -1 ? null : args[index + 1];
}

describe('handleMusicTrack', () => {
  let root: string;
  let outputDir: string;
  let cookiesDir: string;
  let details: MusicTrackDownloadDetails;
  let deps: MusicTrackDeps;
  let reports: { [K in keyof MusicReports]: Mock<MusicReports[K]> };
  let ytDlp: (call: YtDlpCall) => Promise<YtDlpOutcome>;

  async function cookiesLeft(): Promise<string[]> {
    try {
      return await readdir(cookiesDir);
    } catch {
      return [];
    }
  }

  async function writeOutput(name: string): Promise<string> {
    const path = join(outputDir, name);
    await writeFile(path, 'audio bytes');
    return path;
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

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'music-job-'));
    outputDir = join(root, 'downloads', 'music', '7');
    cookiesDir = join(root, 'tmp', 'perceptor-music');
    details = {
      id: ID,
      artistName: 'Soda Stereo',
      trackArtistName: null,
      albumTitle: 'Canción animal',
      trackTitle: 'De música ligera',
      durationMs: 213_000,
      isrcs: [],
      youtubeVideoId: VIDEO_ID,
      outputDir,
      youtubeCookies: null,
      matchOnly: false,
      compilation: false,
      recordingDisambiguation: null,
    };
    reports = {
      details: vi.fn<MusicReports['details']>(async () => details),
      started: vi.fn<MusicReports['started']>(async () => true),
      matched: vi.fn<MusicReports['matched']>(async () => true),
      progress: vi.fn<MusicReports['progress']>(async () => true),
      downloaded: vi.fn<MusicReports['downloaded']>(async () => true),
      failed: vi.fn<MusicReports['failed']>(async () => true),
      blocked: vi.fn<MusicReports['blocked']>(async () => true),
    };
    ytDlp = async () => ({ exitCode: 1, stderr: 'ERROR: unexpected', factsLine: null });
    deps = {
      reports,
      search: vi.fn(async (): Promise<SearchCandidate[]> => []),
      runYtDlp: async (args, options) => {
        const cookies = argAfter(args, '--cookies');
        return ytDlp({
          args,
          options,
          cookies: cookies === null ? null : await readFile(cookies, 'utf8'),
          outputPattern: argAfter(args, '-o') ?? '',
        });
      },
      pacer: createPacer(0),
      cookiesDir,
      progressIntervalMs: 0,
      now: Date.now,
    };
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it('reports the downloaded file relative to outputDir, named after the track download id', async () => {
    ytDlp = async ({ outputPattern }) => {
      expect(outputPattern).toBe(join(outputDir, `${ID}.%(ext)s`));
      const path = await writeOutput(`${ID}.webm`);
      return { exitCode: 0, stderr: '', factsLine: `${FACTS_PREFIX}${path}|webm|opus|129.5|213.4` };
    };

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('downloaded');

    expect(deps.search).not.toHaveBeenCalled();
    expect(reports.downloaded).toHaveBeenCalledWith(ID, {
      relativePath: `${ID}.webm`,
      container: 'webm',
      codec: 'opus',
      bitrateKbps: 130,
      durationMs: 213_400,
    });
    expect(reports.failed).not.toHaveBeenCalled();
    expect(await readdir(outputDir)).toEqual([`${ID}.webm`]);
  });

  it('abandons silently when a progress report answers download_gone mid-download', async () => {
    reports.progress.mockRejectedValue(gone());
    ytDlp = async ({ options }) => {
      await writeOutput(`${ID}.webm.part`);
      options.onProgress?.(0.3);
      return waitForAbort(options.signal);
    };

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('gone');

    expect(reports.downloaded).not.toHaveBeenCalled();
    expect(reports.failed).not.toHaveBeenCalled();
    expect(reports.blocked).not.toHaveBeenCalled();
    expect(await readdir(outputDir)).toEqual([]);
  });

  it('removes the finished file and reports nothing else when downloaded answers download_gone', async () => {
    reports.downloaded.mockRejectedValue(gone());
    ytDlp = async () => {
      const path = await writeOutput(`${ID}.m4a`);
      return { exitCode: 0, stderr: '', factsLine: `${FACTS_PREFIX}${path}|m4a|mp4a.40.2|128|200` };
    };

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('gone');

    expect(reports.failed).not.toHaveBeenCalled();
    expect(await readdir(outputDir)).toEqual([]);
  });

  it('leaves files of other track downloads in the same folder alone', async () => {
    reports.progress.mockRejectedValue(gone());
    await mkdir(outputDir, { recursive: true });
    await writeOutput('4.webm');
    await writeOutput(`${ID}0.webm`);
    ytDlp = async ({ options }) => {
      await writeOutput(`${ID}.webm.part`);
      options.onProgress?.(0.5);
      return waitForAbort(options.signal);
    };

    await handleMusicTrack(job(), deps);

    expect((await readdir(outputDir)).sort()).toEqual(['4.webm', `${ID}0.webm`]);
  });

  it('sends no report at all once the job is cancelled', async () => {
    details.youtubeCookies = COOKIES;
    ytDlp = async ({ options, cookies }) => {
      if (cookies === null) return AGE_GATE;
      await writeOutput(`${ID}.webm.part`);
      expect(cancelTrackDownload(ID)).toBe(true);
      return waitForAbort(options.signal);
    };

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('cancelled');

    expect(reports.started).toHaveBeenCalledTimes(1);
    expect(reports.downloaded).not.toHaveBeenCalled();
    expect(reports.failed).not.toHaveBeenCalled();
    expect(reports.blocked).not.toHaveBeenCalled();
    expect(await readdir(outputDir)).toEqual([]);
    expect(await cookiesLeft()).toEqual([]);
    expect(cancelTrackDownload(ID)).toBe(false);
  });

  it('sends no match report when cancelled during the search', async () => {
    details.youtubeVideoId = null;
    deps.search = vi.fn(async (_track, signal: AbortSignal) => {
      cancelTrackDownload(ID);
      return waitForAbort(signal);
    });

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('cancelled');

    expect(reports.matched).not.toHaveBeenCalled();
    expect(reports.failed).not.toHaveBeenCalled();
  });

  it('removes the cookies file when the download fails, and reports the failure', async () => {
    details.youtubeCookies = COOKIES;
    let seenCookies: string | null = null;
    ytDlp = async ({ cookies }) => {
      if (cookies === null) return AGE_GATE;
      seenCookies = cookies;
      expect(await cookiesLeft()).toHaveLength(1);
      expect((await stat(join(cookiesDir, (await cookiesLeft())[0]))).mode & 0o777).toBe(0o600);
      await writeOutput(`${ID}.webm.part`);
      return { exitCode: 1, stderr: 'ERROR: [youtube] abcdefghijk: Video unavailable', factsLine: null };
    };

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('failed');

    expect(seenCookies).toBe(details.youtubeCookies);
    expect(await cookiesLeft()).toEqual([]);
    expect(reports.failed).toHaveBeenCalledWith(ID, ERROR_MUSIC_VIDEO_UNAVAILABLE, false);
    expect(await readdir(outputDir)).toEqual([]);
  });

  it('removes the cookies file when yt-dlp cannot even start', async () => {
    details.youtubeCookies = COOKIES;
    ytDlp = async ({ cookies }) => {
      if (cookies === null) return AGE_GATE;
      throw new Error('spawn EACCES');
    };

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('failed');

    expect(await cookiesLeft()).toEqual([]);
  });

  it('holds the queue through musicServiceBlocked on a bot check, never through a failure', async () => {
    ytDlp = async () => ({
      exitCode: 1,
      stderr: "ERROR: [youtube] abcdefghijk: Sign in to confirm you're not a bot.",
      factsLine: null,
    });

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('blocked');

    expect(reports.blocked).toHaveBeenCalledWith(ID, ERROR_MUSIC_YOUTUBE_BLOCKED);
    expect(reports.failed).not.toHaveBeenCalled();
  });

  it('reports no match with a null choice and downloads nothing', async () => {
    details.youtubeVideoId = null;
    const runYtDlp = vi.fn(deps.runYtDlp);
    deps.runYtDlp = runYtDlp;
    deps.search = vi.fn(async () => [
      { videoId: 'zzzzzzzzzzz', title: 'Something else entirely', channel: 'Nobody', durationMs: 90_000, kind: 'UPLOAD' as const, thumbnailUrl: null },
    ]);

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('no_match');

    expect(reports.matched).toHaveBeenCalledWith(ID, expect.any(Array), null);
    expect(runYtDlp).not.toHaveBeenCalled();
  });

  it('reports a file yt-dlp claims but did not write as a failure', async () => {
    ytDlp = async () => ({
      exitCode: 0,
      stderr: '',
      factsLine: `${FACTS_PREFIX}${join(outputDir, `${ID}.webm`)}|webm|opus|130|200`,
    });

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('failed');

    expect(reports.downloaded).not.toHaveBeenCalled();
  });

  it('fails the job without retry when api answers anything other than download_gone', async () => {
    reports.started.mockRejectedValue(new KeyedError('error.auth.unauthenticated', 'nope'));

    await expect(handleMusicTrack(job(), deps)).rejects.toMatchObject({ name: 'UnrecoverableError' });
  });

  it('ends silently when the details answer download_gone', async () => {
    reports.details.mockRejectedValue(gone());

    await expect(handleMusicTrack(job(), deps)).resolves.toBe('gone');

    expect(reports.started).not.toHaveBeenCalled();
  });

  describe('cookies', () => {
    let invocations: boolean[];

    beforeEach(() => {
      details.youtubeCookies = COOKIES;
      invocations = [];
    });

    function answer(...outcomes: (YtDlpOutcome | 'download')[]): void {
      ytDlp = async ({ args }) => {
        invocations.push(args.includes('--cookies'));
        const next = outcomes[invocations.length - 1];
        if (next === undefined) throw new Error('unexpected yt-dlp invocation');
        if (next !== 'download') return next;
        const path = await writeOutput(`${ID}.webm`);
        return { exitCode: 0, stderr: '', factsLine: `${FACTS_PREFIX}${path}|webm|opus|130|213` };
      };
    }

    async function cookiesDirWasCreated(): Promise<boolean> {
      return stat(cookiesDir).then(
        () => true,
        () => false,
      );
    }

    it('downloads anonymously and writes no cookie file although cookies are stored', async () => {
      answer('download');

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('downloaded');

      expect(invocations).toEqual([false]);
      expect(await cookiesDirWasCreated()).toBe(false);
    });

    it('retries an age-restricted track once with cookies, paced, and removes the file', async () => {
      const run = vi.spyOn(deps.pacer, 'run');
      const log = vi.spyOn(console, 'log');
      const error = vi.spyOn(console, 'error');
      answer(AGE_GATE, 'download');

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('downloaded');

      expect(invocations).toEqual([false, true]);
      expect(run).toHaveBeenCalledTimes(2);
      expect(reports.downloaded).toHaveBeenCalledTimes(1);
      expect(reports.failed).not.toHaveBeenCalled();
      expect(await cookiesDirWasCreated()).toBe(true);
      expect(await cookiesLeft()).toEqual([]);
      expect(JSON.stringify([...log.mock.calls, ...error.mock.calls])).not.toContain(COOKIE_VALUE);
    });

    it.each([null, '  \n'])('fails an age-restricted track after one attempt with cookies %j', async (stored) => {
      details.youtubeCookies = stored;
      answer(AGE_GATE);

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('failed');

      expect(invocations).toEqual([false]);
      expect(reports.failed).toHaveBeenCalledWith(ID, ERROR_MUSIC_AGE_RESTRICTED, true);
      expect(await cookiesDirWasCreated()).toBe(false);
    });

    it('reports plain age_restricted when the cookie attempt is refused too', async () => {
      answer(AGE_GATE, AGE_GATE);

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('failed');

      expect(invocations).toEqual([false, true]);
      expect(reports.failed).toHaveBeenCalledTimes(1);
      expect(reports.failed).toHaveBeenCalledWith(ID, ERROR_MUSIC_AGE_RESTRICTED, true);
      expect(await cookiesLeft()).toEqual([]);
    });

    it('never retries a blocked anonymous attempt and does not blame the cookies', async () => {
      answer(BOT_CHECK);

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('blocked');

      expect(invocations).toEqual([false]);
      expect(reports.blocked).toHaveBeenCalledWith(ID, ERROR_MUSIC_YOUTUBE_BLOCKED);
      expect(await cookiesDirWasCreated()).toBe(false);
    });

    it('names the cookies when the cookie attempt is the blocked one', async () => {
      answer(AGE_GATE, BOT_CHECK);

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('blocked');

      expect(invocations).toEqual([false, true]);
      expect(reports.blocked).toHaveBeenCalledWith(ID, ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES);
      expect(reports.failed).not.toHaveBeenCalled();
      expect(await cookiesLeft()).toEqual([]);
    });

    it('never retries a generic failure with cookies', async () => {
      answer({ exitCode: 1, stderr: 'ERROR: unexpected', factsLine: null });

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('failed');

      expect(invocations).toEqual([false]);
      expect(reports.failed).toHaveBeenCalledWith(ID, ERROR_MUSIC_DOWNLOAD_FAILED, true);
      expect(await cookiesDirWasCreated()).toBe(false);
    });

    it('starts no cookie attempt when cancelled during the anonymous one', async () => {
      ytDlp = async ({ args }) => {
        invocations.push(args.includes('--cookies'));
        cancelTrackDownload(ID);
        return AGE_GATE;
      };

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('cancelled');

      expect(invocations).toEqual([false]);
      expect(reports.failed).not.toHaveBeenCalled();
      expect(await cookiesDirWasCreated()).toBe(false);
    });
  });

  describe('match-only', () => {
    let runYtDlp: Mock<MusicTrackDeps['runYtDlp']>;

    beforeEach(() => {
      details.matchOnly = true;
      details.youtubeVideoId = null;
      runYtDlp = vi.fn(deps.runYtDlp);
      deps.runYtDlp = runYtDlp;
    });

    function expectNothingAfterTheMatch(): void {
      expect(runYtDlp).not.toHaveBeenCalled();
      expect(reports.progress).not.toHaveBeenCalled();
      expect(reports.downloaded).not.toHaveBeenCalled();
      expect(reports.failed).not.toHaveBeenCalled();
    }

    it('reports the passing candidate once and never runs yt-dlp', async () => {
      deps.search = vi.fn(async () => [
        { videoId: VIDEO_ID, title: 'De música ligera', channel: 'Soda Stereo', durationMs: 213_000, kind: 'SONG' as const, thumbnailUrl: null },
      ]);

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('matched');

      expect(reports.matched).toHaveBeenCalledTimes(1);
      expect(reports.matched).toHaveBeenCalledWith(ID, expect.any(Array), VIDEO_ID);
      expectNothingAfterTheMatch();
      expect(reports.blocked).not.toHaveBeenCalled();
    });

    it('reports a null choice when no candidate passes and never runs yt-dlp', async () => {
      deps.search = vi.fn(async () => [
        { videoId: 'zzzzzzzzzzz', title: 'Something else entirely', channel: 'Nobody', durationMs: 90_000, kind: 'UPLOAD' as const, thumbnailUrl: null },
      ]);

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('no_match');

      expect(reports.matched).toHaveBeenCalledWith(ID, expect.any(Array), null);
      expectNothingAfterTheMatch();
    });

    it('hands the recording disambiguation to the search and the scoring', async () => {
      details.recordingDisambiguation = 'live, 1992-02-28: Estadio Obras Sanitarias';
      const live = { videoId: VIDEO_ID, title: 'De música ligera (Live)', channel: 'Soda Stereo', durationMs: 213_000, kind: 'SONG' as const, thumbnailUrl: null };
      const search = vi.fn<MusicTrackDeps['search']>(async () => [live]);
      deps.search = search;

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('matched');

      expect(search.mock.calls[0][0].recordingDisambiguation).toBe(details.recordingDisambiguation);
      expect(reports.matched).toHaveBeenCalledWith(ID, expect.any(Array), VIDEO_ID);
    });

    it('refuses the same live candidate when the details carry no disambiguation', async () => {
      deps.search = vi.fn(async () => [
        { videoId: VIDEO_ID, title: 'De música ligera (Live)', channel: 'Soda Stereo', durationMs: 213_000, kind: 'SONG' as const, thumbnailUrl: null },
      ]);

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('no_match');

      expect(reports.matched).toHaveBeenCalledWith(ID, expect.any(Array), null);
    });

    it('holds the queue through musicServiceBlocked on a bot check during the search', async () => {
      deps.search = vi.fn(async () => {
        throw new Error("Sign in to confirm you're not a bot");
      });

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('blocked');

      expect(reports.blocked).toHaveBeenCalledWith(ID, ERROR_MUSIC_YOUTUBE_BLOCKED);
      expect(reports.matched).not.toHaveBeenCalled();
      expectNothingAfterTheMatch();
    });

    it('reports nothing and downloads nothing when a match-only row arrives with a video', async () => {
      details.youtubeVideoId = VIDEO_ID;

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('matched');

      expect(reports.started).not.toHaveBeenCalled();
      expect(reports.matched).not.toHaveBeenCalled();
      expect(deps.search).not.toHaveBeenCalled();
      expectNothingAfterTheMatch();
      expect(reports.blocked).not.toHaveBeenCalled();
    });

    it('still downloads the chosen candidate when matchOnly is false', async () => {
      details.matchOnly = false;
      deps.search = vi.fn(async () => [
        { videoId: VIDEO_ID, title: 'De música ligera', channel: 'Soda Stereo', durationMs: 213_000, kind: 'SONG' as const, thumbnailUrl: null },
      ]);
      ytDlp = async () => {
        const path = await writeOutput(`${ID}.webm`);
        return { exitCode: 0, stderr: '', factsLine: `${FACTS_PREFIX}${path}|webm|opus|130|213` };
      };

      await expect(handleMusicTrack(job(), deps)).resolves.toBe('downloaded');

      expect(reports.matched).toHaveBeenCalledWith(ID, expect.any(Array), VIDEO_ID);
      expect(runYtDlp).toHaveBeenCalledTimes(1);
      expect(reports.downloaded).toHaveBeenCalledTimes(1);
    });
  });
});
