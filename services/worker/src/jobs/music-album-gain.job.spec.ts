// The album gain is the one in-place write that touches a whole album, and it fails silently: a
// file written although another is read-only, missing, a link or outside the library, a silent
// track given a gain, a second write over damaged audio, a `written` count api would act on that is
// wrong, or a report sent for a run api deleted. The files, FFmpeg and mutagen are real; only api
// is mocked. Without ffmpeg, python3 and mutagen it is skipped with the reason logged.

// Spec 178, REQ-6 REQ-8 REQ-10 NFR-4 NFR-5 NFR-6 AC-12

import { afterEach, beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  details: vi.fn(),
  started: vi.fn(),
  finished: vi.fn(),
  write: vi.fn(),
  md5: vi.fn(),
  measure: vi.fn(),
}));

vi.mock('../api/music-album-gain-reports', () => ({
  musicAlbumGain: (...a: unknown[]) => h.details(...a),
  musicAlbumGainStarted: (...a: unknown[]) => h.started(...a),
  musicAlbumGainFinished: (...a: unknown[]) => h.finished(...a),
}));
vi.mock('../music/write-tags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../music/write-tags')>()),
  writeAlbumGain: (...a: unknown[]) => h.write(...a),
}));
vi.mock('../music/audio-packet-md5', () => ({
  audioPacketMd5: (...a: unknown[]) => h.md5(...a),
}));
vi.mock('../music/loudness', () => ({
  measureLoudness: (...a: unknown[]) => h.measure(...a),
}));

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Job } from 'bullmq';
import { handleMusicAlbumGain } from './music-album-gain.job';
import type { MusicAlbumGainJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';

function toolMissing(): string | null {
  const python = spawnSync('python3', ['-I', '-c', 'import mutagen']);
  if (python.error || python.status !== 0) return 'python3 with mutagen is not available';
  const ffmpeg = spawnSync('ffmpeg', ['-version']);
  if (ffmpeg.error || ffmpeg.status !== 0) return 'ffmpeg is not available';
  return null;
}

const missing = toolMissing();
if (missing) {
  console.warn(`[music-album-gain.job.spec] skipped: ${missing}`);
}

const ID = 12;
const FOLDER = 'Music/Beckett/Caller on the Line';
const NAMES = ['01 Loud.flac', '02 Quiet.opus', '03 Hush.flac'];

const READ = `
import json, sys, mutagen
print(json.dumps({k.upper(): v for k, v in mutagen.File(sys.argv[1]).tags if "GAIN" in k.upper()}))
`;

const asJob = (data: unknown) => ({ data, name: 'music-album-gain' }) as Job<MusicAlbumGainJob>;
const run = () => handleMusicAlbumGain(asJob({ albumGainId: ID }));
const gone = () => new KeyedError('error.music.download_gone', 'gone');

function ffmpeg(args: string[]): void {
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
}

let samples: string;
let dir: string;
let library: string;
let paths: string[];

const sha = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
const shas = (list: string[] = paths) => Promise.all(list.map(sha));

function gains(path: string): Record<string, string> {
  const result = spawnSync('python3', ['-I', '-c', READ, path], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}

function details(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    outputRoot: library,
    files: NAMES.map((name, i) => ({ trackId: i + 1, relativePath: `${FOLDER}/${name}`, silent: i === 2 })),
    ...over,
  };
}

describe.skipIf(missing !== null)('handleMusicAlbumGain', { timeout: 60_000 }, () => {
  let actual: {
    write: typeof import('../music/write-tags').writeAlbumGain;
    md5: typeof import('../music/audio-packet-md5').audioPacketMd5;
    measure: typeof import('../music/loudness').measureLoudness;
  };

  beforeAll(async () => {
    actual = {
      write: (await vi.importActual<typeof import('../music/write-tags')>('../music/write-tags')).writeAlbumGain,
      md5: (await vi.importActual<typeof import('../music/audio-packet-md5')>('../music/audio-packet-md5'))
        .audioPacketMd5,
      measure: (await vi.importActual<typeof import('../music/loudness')>('../music/loudness')).measureLoudness,
    };
    samples = await mkdtemp(join(tmpdir(), 'album-gain-samples-'));
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=997:duration=3', join(samples, NAMES[0]!)]);
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-af', 'volume=-20dB', join(samples, NAMES[1]!)]);
    ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=duration=3', join(samples, NAMES[2]!)]);
  });

  afterAll(async () => {
    if (samples) await rm(samples, { recursive: true, force: true });
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'album-gain-spec-'));
    library = join(dir, 'library');
    paths = NAMES.map((name) => join(library, FOLDER, name));
    await mkdir(join(library, FOLDER), { recursive: true });
    await Promise.all(NAMES.map((name, i) => copyFile(join(samples, name), paths[i]!)));

    h.details.mockReset().mockResolvedValue(details());
    h.started.mockReset().mockResolvedValue(true);
    h.finished.mockReset().mockResolvedValue(true);
    h.write.mockReset().mockImplementation(actual.write);
    h.md5.mockReset().mockImplementation(actual.md5);
    h.measure.mockReset().mockImplementation(actual.measure);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  const logged = (text: string) => vi.mocked(console.error).mock.calls.some((call) => String(call[0]).includes(text));

  it('writes one album gain to every file that is not silent, having measured them all', async () => {
    const silentBefore = await sha(paths[2]!);

    await run();

    expect(h.measure.mock.calls[0]![0]).toEqual(paths);
    const flac = gains(paths[0]!);
    const opus = gains(paths[1]!);
    expect(flac.REPLAYGAIN_ALBUM_GAIN).toMatch(/^-?\d+\.\d\d dB$/);
    const lufs = -18 - parseFloat(flac.REPLAYGAIN_ALBUM_GAIN!);
    expect(Math.abs(Number(opus.R128_ALBUM_GAIN) / 256 - (-23 - lufs))).toBeLessThanOrEqual(0.01);
    expect(await sha(paths[2]!)).toBe(silentBefore);
    expect(h.finished).toHaveBeenCalledWith(ID, 'WRITTEN', 2, null);
  });

  it('leaves the same tags when the run is repeated', async () => {
    await run();
    const first = paths.slice(0, 2).map(gains);
    await run();
    expect(paths.slice(0, 2).map(gains)).toEqual(first);
  });

  // Spec 178, AC-12
  it('writes nothing when one file is read-only, and names it', async () => {
    await chmod(paths[1]!, 0o444);
    const before = await shas();

    await run();

    expect(await shas()).toEqual(before);
    expect(h.write).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 0, 'error.music.retag_unwritable');
    expect(logged(paths[1]!)).toBe(true);
  });

  it('writes nothing when one file is missing', async () => {
    await rm(paths[1]!);
    const rest = [paths[0]!, paths[2]!];
    const before = await shas(rest);

    await run();

    expect(await shas(rest)).toEqual(before);
    expect(h.write).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 0, 'error.music.retag_unwritable');
  });

  it('writes nothing, through the link or otherwise, when one file is a link', async () => {
    const outside = join(dir, 'outside.opus');
    await copyFile(paths[1]!, outside);
    await rm(paths[1]!);
    await symlink(outside, paths[1]!);
    const before = await sha(outside);

    await run();

    expect(await sha(outside)).toBe(before);
    expect(h.write).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 0, 'error.music.retag_unwritable');
  });

  it('writes nothing when one path leaves the library root', async () => {
    const outside = join(dir, 'outside.flac');
    await copyFile(paths[0]!, outside);
    const all = [...paths, outside];
    const before = await shas(all);
    h.details.mockResolvedValue(
      details({ files: [...details().files, { trackId: 4, relativePath: '../outside.flac', silent: false }] }),
    );

    await run();

    expect(await shas(all)).toEqual(before);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 0, 'error.music.retag_unwritable');
  });

  it('writes nothing when the album cannot be measured', async () => {
    h.measure.mockRejectedValue(new Error('loudness: ffmpeg exited 1'));
    await run();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 0, 'error.music.retag_unwritable');
  });

  it('reports WRITTEN with nothing written for an album of silent tracks', async () => {
    h.details.mockResolvedValue(
      details({ files: [{ trackId: 3, relativePath: `${FOLDER}/${NAMES[2]}`, silent: true }] }),
    );
    await run();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'WRITTEN', 0, null);
  });

  it('counts only the files written before a write failed', async () => {
    h.write.mockImplementationOnce(actual.write).mockRejectedValueOnce(new Error('mutagen'));
    await run();
    expect(h.write).toHaveBeenCalledTimes(2);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 1, 'error.music.retag_failed');
  });

  it('stops at a changed audio hash, counting the file, without writing again', async () => {
    const seen = new Set<string>();
    h.md5.mockImplementation(async (path: string) => {
      const after = seen.has(path);
      seen.add(path);
      return after ? 'MD5=changed' : 'MD5=original';
    });

    await run();

    expect(h.write).toHaveBeenCalledTimes(1);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 1, 'error.music.retag_audio_changed');
    expect(logged(paths[0]!)).toBe(true);
  });

  it.each([
    ['the details query', () => h.details],
    ['the start report', () => h.started],
  ])('abandons silently, writing and reporting nothing, when %s answers download_gone', async (_label, mock) => {
    mock().mockRejectedValue(gone());
    await run();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.finished).not.toHaveBeenCalled();
  });

  it('stops on any other keyed refusal of the claim', async () => {
    h.started.mockRejectedValue(new KeyedError('error.auth.unauthenticated', 'no'));
    await expect(run()).resolves.toBeUndefined();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.finished).not.toHaveBeenCalled();
  });

  it('stops when the finish report answers download_gone and rethrows an unkeyed failure', async () => {
    h.finished.mockRejectedValue(gone());
    await expect(run()).resolves.toBeUndefined();
    h.finished.mockRejectedValue(new Error('HTTP 502'));
    await expect(run()).rejects.toThrow('HTTP 502');
  });

  it('discards a malformed payload', async () => {
    await handleMusicAlbumGain(asJob({ albumGainId: 'x' }));
    expect(h.details).not.toHaveBeenCalled();
  });
});
