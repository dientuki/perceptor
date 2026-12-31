// Defends against the silent failures of filing a music track into the library: writing over a
// track the library already holds, writing a held file at all, filing that fails or reports a
// made-up fingerprint because the cover could not be read, leaving a `.part` beside a
// destination after a failure or a cancel, reporting anything after a cancel, deleting the
// converted input (api deletes it only after recording the file), deleting a placed library file
// when api answers `download_gone`, and reporting a `relativePath` that is not where the file is.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  details: vi.fn(),
  started: vi.fn(),
  filed: vi.fn(),
  failed: vi.fn(),
  capture: vi.fn(),
  tags: vi.fn(),
  cover: vi.fn(),
  measure: vi.fn(),
  fingerprint: vi.fn(),
}));

vi.mock('../api/music-file-reports', () => ({
  musicFileDetails: (...a: unknown[]) => h.details(...a),
  musicFileStarted: (...a: unknown[]) => h.started(...a),
  musicTrackFiled: (...a: unknown[]) => h.filed(...a),
  musicFileFailed: (...a: unknown[]) => h.failed(...a),
}));
vi.mock('../ffmpeg/capture', () => ({
  runFfmpegCapture: (...a: unknown[]) => h.capture(...a),
}));
vi.mock('../music/loudness', () => ({
  measureLoudness: (...a: unknown[]) => h.measure(...a),
}));
vi.mock('../music/write-tags', () => ({
  writeMusicTags: (...a: unknown[]) => h.tags(...a),
}));
vi.mock('../music/cover', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../music/cover')>()),
  prepareMusicCover: (...a: unknown[]) => h.cover(...a),
  readCoverFingerprint: (...a: unknown[]) => h.fingerprint(...a),
}));

import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Job } from 'bullmq';
import { handleMusicFile, musicFilePartPath } from './music-file.job';
import type { MusicFileJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';
import { EncodeCancelledError, musicConvertCancellation } from '../encode/cancellation';

const ID = 44;
const INPUT_BYTES = 'converted mp3 audio';
const HELD_BYTES = 'hand-kept library file';
const STEM = 'Music/Metallica/S&M/2-09 Enter Sandman';
const MD5_A = 'MD5=0123456789abcdef0123456789abcdef';
const MD5_B = 'MD5=fedcba9876543210fedcba9876543210';
const TAGS = {
  title: 'Enter Sandman',
  artist: 'Metallica',
  albumArtist: 'Metallica',
  album: 'S&M',
  trackNumber: 9,
  trackTotal: 12,
  discNumber: 2,
  discTotal: 2,
  year: 1999,
  genres: ['heavy metal'],
  compilation: false,
  recordingMbid: 'r',
  releaseMbid: 'e',
  releaseGroupMbid: 'g',
  artistMbids: ['a'],
  albumArtistMbid: 'a',
};

const LOUDNESS = { silent: false, lufs: -12.5, peak: 0.9 };

const COVER = { sha256: 'a'.repeat(64) };

const asJob = (data: MusicFileJob) => ({ data, name: 'music-file' }) as Job<MusicFileJob>;
const gone = () => new KeyedError('error.music.download_gone', 'gone');

let dir: string;
let downloads: string;
let library: string;
let input: string;
let albumDir: string;
let finalPath: string;

function details(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    inputPath: input,
    outputRoot: library,
    relativeStem: STEM,
    heldPrefixes: ['2-09 '],
    coverPath: null,
    coverSize: 1000,
    coverQuality: 60,
    tags: TAGS,
    ...over,
  };
}

function hashes(byPath: (path: string) => string = () => MD5_A) {
  h.capture.mockImplementation(async (args: string[]) => {
    const path = args[args.indexOf('-i') + 1]!;
    return { code: 0, stdoutBytes: 0, stderr: '', stdout: `${byPath(path)}\n` };
  });
}

async function tree(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(d: string, prefix: string) {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
      if (e.isDirectory()) await walk(join(d, e.name), rel);
      else out.push(rel);
    }
  }
  await walk(root, '');
  return out.sort();
}

async function inputUntouched(): Promise<void> {
  expect(await readFile(input, 'utf8')).toBe(INPUT_BYTES);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'music-file-spec-'));
  downloads = join(dir, 'downloads');
  library = join(dir, 'library');
  await mkdir(downloads, { recursive: true });
  await mkdir(library, { recursive: true });
  input = join(downloads, '09 Enter Sandman.mp3');
  await writeFile(input, INPUT_BYTES);
  albumDir = join(library, 'Music/Metallica/S&M');
  finalPath = join(library, `${STEM}.mp3`);

  h.details.mockReset().mockResolvedValue(details());
  h.started.mockReset().mockResolvedValue(true);
  h.filed.mockReset().mockResolvedValue(true);
  h.failed.mockReset().mockResolvedValue(true);
  h.capture.mockReset();
  hashes();
  h.tags.mockReset().mockImplementation(async ({ path }: { path: string }) => {
    await writeFile(path, `${await readFile(path, 'utf8')}+tags`);
  });
  h.cover.mockReset().mockResolvedValue(null);
  h.measure.mockReset().mockResolvedValue(LOUDNESS);
  h.fingerprint.mockReset().mockResolvedValue(COVER);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  musicConvertCancellation.release(ID);
  await rm(dir, { recursive: true, force: true });
});

describe('musicFilePartPath', () => {
  it('puts .part before the extension, so the container stays readable from the name', () => {
    expect(musicFilePartPath('/lib/Music/A/B/01 X.mp3')).toBe('/lib/Music/A/B/01 X.part.mp3');
    expect(musicFilePartPath('/lib/Music/A/B.C/01 X.Y.opus')).toBe('/lib/Music/A/B.C/01 X.Y.part.opus');
  });
});

describe('handleMusicFile — filing', () => {
  it('copies, tags and places the file at outputRoot + relativeStem + the input extension', async () => {
    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.started).toHaveBeenCalledWith(ID);
    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, false, 'WRITTEN', COVER);
    expect(h.failed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([`${STEM}.mp3`]);
    expect(await readFile(finalPath, 'utf8')).toBe(`${INPUT_BYTES}+tags`);
    expect((await stat(finalPath)).mode & 0o777).toBe(0o664);
    await inputUntouched();
  });

  it('tags the .part copy, never the input, and hashes the audio of both', async () => {
    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.tags).toHaveBeenCalledTimes(1);
    expect(h.tags.mock.calls[0]![0]).toEqual({
      path: musicFilePartPath(finalPath),
      tags: TAGS,
      coverPath: null,
      loudness: LOUDNESS,
    });
    const hashed = h.capture.mock.calls.map((c) => (c[0] as string[])[(c[0] as string[]).indexOf('-i') + 1]);
    expect(hashed).toEqual([input, musicFilePartPath(finalPath)]);
    expect(h.capture.mock.calls[0]![0]).toEqual(expect.arrayContaining(['-map', '0:a', '-c', 'copy', '-f', 'md5']));
  });

  it('keeps the album folder spelling api sent instead of re-deriving it', async () => {
    await mkdir(join(library, 'Music/metallica/s&m'), { recursive: true });
    h.details.mockResolvedValue(details({ relativeStem: 'Music/metallica/s&m/2-09 Enter Sandman' }));

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).toHaveBeenCalledWith(ID, 'Music/metallica/s&m/2-09 Enter Sandman.mp3', false, 'WRITTEN', COVER);
    expect(await readFile(join(library, 'Music/metallica/s&m/2-09 Enter Sandman.mp3'), 'utf8')).toBe(
      `${INPUT_BYTES}+tags`,
    );
  });

  it('clears a .part a crashed run left before copying', async () => {
    await mkdir(albumDir, { recursive: true });
    await writeFile(musicFilePartPath(finalPath), 'half written by a dead worker');

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(await readFile(finalPath, 'utf8')).toBe(`${INPUT_BYTES}+tags`);
    expect(await tree(library)).toEqual([`${STEM}.mp3`]);
  });

  it('embeds a resized temporary cover and removes it afterwards, never the staged one', async () => {
    const staged = join(downloads, '.perceptor/music-cover/1.png');
    await mkdir(join(downloads, '.perceptor/music-cover'), { recursive: true });
    await writeFile(staged, 'png');
    const resized = join(dir, 'resized.jpg');
    await writeFile(resized, 'jpg');
    h.details.mockResolvedValue(details({ coverPath: staged }));
    h.cover.mockResolvedValue({ path: resized, temporary: true });

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.cover).toHaveBeenCalledWith(ID, staged, 1000, 60, expect.anything());
    expect(h.tags.mock.calls[0]![0]).toEqual(expect.objectContaining({ coverPath: resized }));
    await expect(stat(resized)).rejects.toThrow();
    expect(await readFile(staged, 'utf8')).toBe('png');
    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, false, 'WRITTEN', COVER);
  });

  it('files without a cover when none could be prepared', async () => {
    h.details.mockResolvedValue(details({ coverPath: join(downloads, 'missing.jpg') }));
    h.cover.mockResolvedValue(null);

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.tags.mock.calls[0]![0]).toEqual(expect.objectContaining({ coverPath: null }));
    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, false, 'WRITTEN', COVER);
  });
});

describe('handleMusicFile — adoption', () => {
  it('adopts a held file with any title and case, without opening, tagging or copying anything', async () => {
    await mkdir(albumDir, { recursive: true });
    const held = join(albumDir, '2-09 ENTER SANDMAN (live).MP3');
    await writeFile(held, HELD_BYTES);
    const before = await stat(held);

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).toHaveBeenCalledWith(ID, 'Music/Metallica/S&M/2-09 ENTER SANDMAN (live).MP3', true, null, COVER);
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.capture).not.toHaveBeenCalled();
    expect(h.cover).not.toHaveBeenCalled();
    expect(h.measure).not.toHaveBeenCalled();
    expect(await readFile(held, 'utf8')).toBe(HELD_BYTES);
    expect((await stat(held)).mtimeMs).toBe(before.mtimeMs);
    expect(await tree(library)).toEqual(['Music/Metallica/S&M/2-09 ENTER SANDMAN (live).MP3']);
    await inputUntouched();
  });

  it('adopts a held file even when the converted input is already gone', async () => {
    await mkdir(albumDir, { recursive: true });
    await writeFile(join(albumDir, '2-09 Enter Sandman.flac'), HELD_BYTES);
    await rm(input);

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).toHaveBeenCalledWith(ID, 'Music/Metallica/S&M/2-09 Enter Sandman.flac', true, null, COVER);
    expect(h.failed).not.toHaveBeenCalled();
  });

  it('does not take 12-09 for 2-09', async () => {
    await mkdir(albumDir, { recursive: true });
    await writeFile(join(albumDir, '12-09 Other.mp3'), HELD_BYTES);

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, false, 'WRITTEN', COVER);
    expect(await readFile(join(albumDir, '12-09 Other.mp3'), 'utf8')).toBe(HELD_BYTES);
  });

  it('never replaces a destination that appears unmatched by the prefixes: adopts it byte-identical', async () => {
    h.details.mockResolvedValue(details({ heldPrefixes: [] }));
    await mkdir(albumDir, { recursive: true });
    await writeFile(finalPath, HELD_BYTES);

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, true, null, COVER);
    expect(await readFile(finalPath, 'utf8')).toBe(HELD_BYTES);
    expect(await tree(library)).toEqual([`${STEM}.mp3`]);
    await inputUntouched();
  });
});

describe('handleMusicFile — failure', () => {
  it('reports file_input_missing and creates nothing when the converted input is gone', async () => {
    await rm(input);

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.file_input_missing', true);
    expect(h.filed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([]);
  });

  it('reports file_failed and leaves no .part and no final file when tagging fails', async () => {
    h.tags.mockRejectedValue(new Error('music tags: exit 1 on x: mutagen error'));

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.file_failed', true);
    expect(h.filed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([]);
    await inputUntouched();
  });

  it('refuses to place a file whose audio packets changed while tagging', async () => {
    hashes((path) => (path === input ? MD5_A : MD5_B));

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.file_failed', true);
    expect(h.filed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([]);
  });

  it('fails rather than placing when the audio hash itself cannot be read', async () => {
    h.capture.mockResolvedValue({ code: 1, stdoutBytes: 0, stderr: 'Invalid data', stdout: '' });

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.file_failed', true);
    expect(await tree(library)).toEqual([]);
  });

  it('refuses a relativeStem that escapes outputRoot and writes nothing', async () => {
    h.details.mockResolvedValue(details({ relativeStem: '../escaped/01 X' }));

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.file_failed', true);
    expect(await tree(dir)).toEqual(['downloads/09 Enter Sandman.mp3']);
  });

  it('sends a fixed key, never a raw message', async () => {
    h.tags.mockRejectedValue(new Error('EACCES: permission denied, open /library/x'));

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    for (const call of h.failed.mock.calls) {
      expect(['error.music.file_failed', 'error.music.file_input_missing']).toContain(call[1]);
    }
  });
});

describe('handleMusicFile — cancellation', () => {
  it('removes the .part and reports nothing when cancelled while tagging', async () => {
    h.tags.mockImplementation(async () => {
      musicConvertCancellation.cancel(ID);
      throw new EncodeCancelledError();
    });

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([]);
    await inputUntouched();
  });

  it('removes the .part and reports nothing when cancelled while hashing', async () => {
    h.capture.mockImplementation(async () => {
      musicConvertCancellation.cancel(ID);
      throw new EncodeCancelledError();
    });

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([]);
  });

  it('releases the registry so a later cancel of the same row finds nothing running', async () => {
    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(musicConvertCancellation.cancel(ID)).toBe(false);
  });
});

describe('handleMusicFile — api answers', () => {
  it('stops silently on download_gone from the details query', async () => {
    h.details.mockRejectedValue(gone());

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.started).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([]);
  });

  it('keeps a placed library file when musicTrackFiled answers download_gone', async () => {
    h.filed.mockRejectedValue(gone());

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(await readFile(finalPath, 'utf8')).toBe(`${INPUT_BYTES}+tags`);
    expect(await tree(library)).toEqual([`${STEM}.mp3`]);
    await inputUntouched();
  });

  it('logs and stops on any other keyed refusal of the report', async () => {
    h.filed.mockRejectedValue(new KeyedError('error.music.file_not_running', 'nope'));

    await expect(handleMusicFile(asJob({ trackDownloadId: ID }))).resolves.toBeUndefined();
    expect(await tree(library)).toEqual([`${STEM}.mp3`]);
  });

  it('rejects a malformed payload without calling api', async () => {
    await handleMusicFile({ data: { trackDownloadId: 'x' } } as unknown as Job<MusicFileJob>);

    expect(h.details).not.toHaveBeenCalled();
  });
});

// Spec 178, REQ-1 REQ-4 REQ-8 NFR-1 NFR-2 AC-11
describe('handleMusicFile — loudness', () => {
  it('measures the .part, not the input, before tagging it', async () => {
    h.measure.mockImplementation(async (paths: string[]) => {
      expect(paths).toEqual([musicFilePartPath(finalPath)]);
      expect(h.tags).not.toHaveBeenCalled();
      return LOUDNESS;
    });

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.measure).toHaveBeenCalledTimes(1);
    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, false, 'WRITTEN', COVER);
  });

  it.each([
    ['failed', () => h.measure.mockRejectedValue(new Error('loudness: ffmpeg exited 1')), 'FAILED'],
    ['silent', () => h.measure.mockResolvedValue({ silent: true }), 'SILENT'],
  ])('still files a track whose measurement %s, without a gain, and says why', async (_label, arrange, outcome) => {
    arrange();

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.tags.mock.calls[0]![0]).toEqual(expect.objectContaining({ loudness: null }));
    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, false, outcome, COVER);
    expect(h.failed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([`${STEM}.mp3`]);
    expect(vi.mocked(console.warn).mock.calls.some((call) => String(call[0]).includes(finalPath))).toBe(true);
  });

  it('reads a cancelled measurement as a cancellation, leaving no .part and reporting nothing', async () => {
    h.measure.mockImplementation(async () => {
      musicConvertCancellation.cancel(ID);
      throw new EncodeCancelledError();
    });

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.tags).not.toHaveBeenCalled();
    expect(h.filed).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([]);
    await inputUntouched();
  });

  it('reports no loudness for a destination adopted at placement', async () => {
    h.details.mockResolvedValue(details({ heldPrefixes: [] }));
    await mkdir(albumDir, { recursive: true });
    await writeFile(finalPath, HELD_BYTES);

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, true, null, COVER);
  });
});

// Spec 182, REQ-3 NFR-3
describe('handleMusicFile, cover fingerprint', () => {
  it('reads the placed library file, not the input or the .part', async () => {
    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.fingerprint).toHaveBeenCalledTimes(1);
    expect(h.fingerprint.mock.calls[0]![0]).toBe(finalPath);
    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, false, 'WRITTEN', COVER);
  });

  it('reports an adopted file with its own fingerprint and leaves it untouched', async () => {
    await mkdir(albumDir, { recursive: true });
    const held = join(albumDir, '2-09 Enter Sandman.flac');
    await writeFile(held, HELD_BYTES);
    const before = await stat(held);

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.fingerprint.mock.calls[0]![0]).toBe(held);
    expect(h.filed).toHaveBeenCalledWith(ID, 'Music/Metallica/S&M/2-09 Enter Sandman.flac', true, null, COVER);
    expect(await readFile(held, 'utf8')).toBe(HELD_BYTES);
    expect((await stat(held)).mtimeMs).toBe(before.mtimeMs);
  });

  it('keeps "no picture" apart from "not read"', async () => {
    h.fingerprint.mockResolvedValue({ sha256: null });

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, false, 'WRITTEN', { sha256: null });
  });

  it.each([
    ['a filed track', async () => undefined, false, 'WRITTEN'],
    [
      'an adopted one',
      async () => {
        await mkdir(albumDir, { recursive: true });
        await writeFile(finalPath, HELD_BYTES);
      },
      true,
      null,
    ],
  ])('still reports %s, with cover null, when the read fails', async (_label, arrange, adopted, loudness) => {
    await arrange();
    h.fingerprint.mockRejectedValue(new Error('music cover: exit 1'));

    await handleMusicFile(asJob({ trackDownloadId: ID }));

    expect(h.filed).toHaveBeenCalledWith(ID, `${STEM}.mp3`, adopted, loudness, null);
    expect(h.failed).not.toHaveBeenCalled();
    expect(await tree(library)).toEqual([`${STEM}.mp3`]);
  });
});
