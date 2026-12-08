// Defends against the silent failures of rewriting tags in place on a library file: writing to a
// file that is missing, read-only or outside the library root, reporting a damaged file as
// retagged, writing a second time to "fix" it, reporting for a removed album, and calling the tag
// writer without the keep flags, which would strip provenance and cover art.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  item: vi.fn(),
  started: vi.fn(),
  finished: vi.fn(),
  capture: vi.fn(),
  tags: vi.fn(),
  cover: vi.fn(),
}));

vi.mock('../api/music-retag-reports', () => ({
  musicRetagItem: (...a: unknown[]) => h.item(...a),
  musicRetagItemStarted: (...a: unknown[]) => h.started(...a),
  musicRetagItemFinished: (...a: unknown[]) => h.finished(...a),
}));
vi.mock('../ffmpeg/capture', () => ({
  runFfmpegCapture: (...a: unknown[]) => h.capture(...a),
}));
vi.mock('../music/write-tags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../music/write-tags')>()),
  writeMusicTags: (...a: unknown[]) => h.tags(...a),
}));
vi.mock('../music/cover', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../music/cover')>()),
  prepareMusicCover: (...a: unknown[]) => h.cover(...a),
}));

import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Job } from 'bullmq';
import { handleMusicRetag } from './music-retag.job';
import type { MusicRetagJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';

const ID = 7;
const BYTES = 'filed flac audio';
const RELATIVE = 'Music/Beckett/Caller on the Line/01 Intro.flac';
const MD5_A = 'MD5=0123456789abcdef0123456789abcdef';
const MD5_B = 'MD5=fedcba9876543210fedcba9876543210';
const TAGS = { title: 'Intro', genres: ['indie rock'] };

const asJob = (data: unknown) => ({ data, name: 'music-retag' }) as Job<MusicRetagJob>;
const run = () => handleMusicRetag(asJob({ retagItemId: ID }));
const gone = () => new KeyedError('error.music.download_gone', 'gone');

let dir: string;
let library: string;
let file: string;

function details(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    outputRoot: library,
    relativePath: RELATIVE,
    coverPath: null,
    coverSize: 500,
    tags: TAGS,
    ...over,
  };
}

function hashes(...digests: string[]) {
  for (const digest of digests) {
    h.capture.mockResolvedValueOnce({ code: 0, stdoutBytes: 0, stderr: '', stdout: `${digest}\n` });
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'music-retag-spec-'));
  library = join(dir, 'library');
  file = join(library, RELATIVE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, BYTES);

  h.item.mockReset().mockResolvedValue(details());
  h.started.mockReset().mockResolvedValue(true);
  h.finished.mockReset().mockResolvedValue(true);
  h.capture.mockReset();
  h.tags.mockReset().mockResolvedValue(undefined);
  h.cover.mockReset().mockResolvedValue(null);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('handleMusicRetag', () => {
  it('writes the file in place keeping provenance and cover, then reports RETAGGED', async () => {
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.tags).toHaveBeenCalledTimes(1);
    expect(h.tags.mock.calls[0]![0]).toEqual({
      path: file,
      tags: TAGS,
      coverPath: null,
      keepProvenance: true,
      keepCoverWhenNone: true,
    });
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
  });

  it('keeps the embedded picture when the cover preparation throws', async () => {
    h.cover.mockRejectedValue(new Error('no cover'));
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.tags.mock.calls[0]![0].coverPath).toBeNull();
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
  });

  it('reports MISSING without writing when the file is gone', async () => {
    await rm(file);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'MISSING', null);
  });

  it('reports retag_unwritable for a read-only file and leaves its bytes unchanged', async () => {
    await chmod(file, 0o444);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(await readFile(file, 'utf8')).toBe(BYTES);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable');
  });

  it('refuses a symlink and does not write through it', async () => {
    const outside = join(dir, 'outside.flac');
    await writeFile(outside, BYTES);
    await rm(file);
    await symlink(outside, file);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable');
  });

  it('refuses a file that does not probe as audio', async () => {
    h.capture.mockResolvedValue({ code: 1, stdoutBytes: 0, stderr: 'no audio', stdout: '' });
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable');
  });

  it.each(['../outside.flac', ''])('refuses the path %j outside the library', async (relativePath) => {
    await writeFile(join(dir, 'outside.flac'), BYTES);
    h.item.mockResolvedValue(details({ relativePath }));
    await run();
    expect(h.capture).not.toHaveBeenCalled();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable');
  });

  it('reports retag_failed when the tag writer fails', async () => {
    hashes(MD5_A);
    h.tags.mockRejectedValue(new Error('mutagen'));
    await run();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_failed');
  });

  it('reports retag_audio_changed on a hash mismatch and writes only once', async () => {
    hashes(MD5_A, MD5_B);
    await run();
    expect(h.tags).toHaveBeenCalledTimes(1);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_audio_changed');
  });

  it.each([
    ['the details query', () => h.item],
    ['the start report', () => h.started],
  ])('abandons silently when %s answers download_gone', async (_label, mock) => {
    mock().mockRejectedValue(gone());
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).not.toHaveBeenCalled();
  });

  it('stops when the finish report answers download_gone', async () => {
    hashes(MD5_A, MD5_A);
    h.finished.mockRejectedValue(gone());
    await expect(run()).resolves.toBeUndefined();
  });

  it('rethrows an unkeyed finish report failure', async () => {
    hashes(MD5_A, MD5_A);
    h.finished.mockRejectedValue(new Error('HTTP 502'));
    await expect(run()).rejects.toThrow('HTTP 502');
  });

  it('discards a malformed payload', async () => {
    await handleMusicRetag(asJob({}));
    expect(h.item).not.toHaveBeenCalled();
  });
});
