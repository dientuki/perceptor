// Defends against a track download that outlives its own row, or a secret that outlives its download.
// A `download_gone` answer mid-job that still sends a later report, or leaves yt-dlp's scratch in a
// folder api is unwinding, writes a file nobody owns with every status green. A cancellation that
// reports an outcome resurrects a track the user deleted. A cookies file left behind by a failure
// keeps a Google account session on disk after the job that needed it is over. A match-only job that
// still downloads files the album from YouTube while the torrent meant to cover it covers nothing.
// A recording disambiguation dropped between the details and the scoring sends every track of a
// live album to no_match although its live videos are on YouTube.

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
  ERROR_MUSIC_DOWNLOAD_GONE,
  ERROR_MUSIC_VIDEO_UNAVAILABLE,
  ERROR_MUSIC_YOUTUBE_BLOCKED,
} from '../i18n/error-keys';
import { KeyedError } from '../i18n/keyed-error';
import type { SearchCandidate } from '../match/candidate';
import { createPacer } from '../pacing';
import type { MusicTrackJob } from '../queue/types';
import { cancelTrackDownload } from './cancellation';
import { handleMusicTrack, type MusicReports, type MusicTrackDeps } from './music-track.job';

const ID = 41;
const VIDEO_ID = 'abcdefghijk';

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
      albumTitle: 'Canción animal',
      trackTitle: 'De música ligera',
      durationMs: 213_000,
      isrcs: [],
      youtubeVideoId: VIDEO_ID,
      outputDir,
      youtubeCookies: null,
      matchOnly: false,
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
    details.youtubeCookies = '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tsecret\n';
    ytDlp = async ({ options }) => {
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
    details.youtubeCookies = '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tsecret\n';
    let seenCookies: string | null = null;
    ytDlp = async ({ cookies }) => {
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
    details.youtubeCookies = '# Netscape HTTP Cookie File\n';
    ytDlp = async () => {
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
