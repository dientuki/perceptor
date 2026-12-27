// Defends against the silent failures of rewriting tags in place on a library file: writing to a
// file that is missing, read-only or outside the library root, reporting a damaged file as
// retagged, writing a second time to "fix" it, reporting for a removed album, and calling the tag
// writer without the keep flags, which would strip provenance and cover art. For the cover-only
// mode: fetching a catalog cover the file did not need, picking the wrong picture source, calling
// an unreadable file "no cover", and rewriting tags or the file when there is no picture at all.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  item: vi.fn(),
  started: vi.fn(),
  finished: vi.fn(),
  capture: vi.fn(),
  tags: vi.fn(),
  cover: vi.fn(),
  extract: vi.fn(),
  stage: vi.fn(),
}));

vi.mock('../api/music-retag-reports', () => ({
  musicRetagItem: (...a: unknown[]) => h.item(...a),
  musicRetagItemStarted: (...a: unknown[]) => h.started(...a),
  musicRetagItemFinished: (...a: unknown[]) => h.finished(...a),
  stageMusicRetagCover: (...a: unknown[]) => h.stage(...a),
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
  extractEmbeddedCover: (...a: unknown[]) => h.extract(...a),
}));

import { createHash } from 'node:crypto';
import { appendFile, chmod, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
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
    coverQuality: 60,
    coverOnly: false,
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
  h.extract.mockReset().mockResolvedValue(null);
  h.stage.mockReset().mockResolvedValue(null);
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
      keepLoudness: true,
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

// Spec 173, REQ-11 NFR-2b AC-13 AC-14
describe('handleMusicRetag, rename', () => {
  const NEW = 'Music/Beckett/Caller on the Line/01 Renamed.flac';

  beforeEach(() => {
    h.item.mockResolvedValue(details({ renameTo: NEW }));
  });

  it('renames only after the audio hash check passes and reports renamedTo', async () => {
    hashes(MD5_A, MD5_A);
    h.tags.mockImplementation(async () => {
      expect(existsSync(file)).toBe(true);
      expect(existsSync(join(library, NEW))).toBe(false);
    });
    await run();
    expect(existsSync(file)).toBe(false);
    expect(existsSync(join(library, NEW))).toBe(true);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, NEW);
  });

  it('does not rename when the audio hash changed', async () => {
    hashes(MD5_A, MD5_B);
    await run();
    expect(existsSync(file)).toBe(true);
    expect(existsSync(join(library, NEW))).toBe(false);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_audio_changed');
  });

  it('does not rename in cover-only mode', async () => {
    h.item.mockResolvedValue(details({ renameTo: NEW, coverOnly: true }));
    h.cover.mockResolvedValue({ path: '/tmp/prepared.jpg', temporary: false });
    h.extract.mockResolvedValue({ path: join(dir, 'e.jpg'), temporary: false, width: 1000, height: 1000 });
    hashes(MD5_A, MD5_A);
    await run();
    expect(existsSync(file)).toBe(true);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
  });

  it('reports success with no renamedTo when the target is taken', async () => {
    await writeFile(join(library, NEW), 'someone else');
    hashes(MD5_A, MD5_A);
    await run();
    expect(await readFile(join(library, NEW), 'utf8')).toBe('someone else');
    expect(existsSync(file)).toBe(true);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
  });

  it('reports success with no renamedTo when renameTo is in another folder', async () => {
    h.item.mockResolvedValue(details({ renameTo: 'Music/Beckett/Elsewhere/01 Intro.flac' }));
    hashes(MD5_A, MD5_A);
    await run();
    expect(existsSync(file)).toBe(true);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
  });

  it('reports success with no renamedTo when the source is a link', async () => {
    const outside = join(dir, 'outside.flac');
    await writeFile(outside, BYTES);
    await rm(file);
    await symlink(outside, file);
    hashes(MD5_A, MD5_A);
    await run();
    expect(existsSync(join(library, NEW))).toBe(false);
    expect(h.finished).not.toHaveBeenCalledWith(ID, 'RETAGGED', null, NEW);
  });

  it('recovers a rename done before a crash: retags the target and reports renamedTo', async () => {
    await rename(file, join(library, NEW));
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.tags.mock.calls[0]![0].path).toBe(join(library, NEW));
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, NEW);
  });

  it('reports MISSING when neither the source nor the target exists', async () => {
    await rm(file);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'MISSING', null);
  });
});

// Spec 153, REQ-6 REQ-7 NFR-2 NFR-4 NFR-6
describe('handleMusicRetag, cover only', () => {
  const STAGED = '/downloads/.perceptor/music-cover/9.jpg';
  const PREPARED = '/tmp/prepared-cover.jpg';
  const sha256 = async () => createHash('sha256').update(await readFile(file)).digest('hex');

  async function embedded(width: number, height: number) {
    const path = join(dir, 'embedded.jpg');
    await writeFile(path, 'picture');
    h.extract.mockResolvedValue({ path, temporary: true, width, height });
    return path;
  }

  beforeEach(() => {
    h.item.mockResolvedValue(details({ coverOnly: true }));
    h.cover.mockResolvedValue({ path: PREPARED, temporary: false });
    h.tags.mockImplementation(() => appendFile(file, 'written'));
  });

  it('large embedded cover never calls stageMusicRetagCover and writes only the cover', async () => {
    const path = await embedded(1024, 500);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.stage).not.toHaveBeenCalled();
    expect(h.cover).toHaveBeenCalledWith(ID, path, 500, 60, expect.anything());
    expect(h.tags.mock.calls[0]![0]).toEqual({ path: file, tags: TAGS, coverPath: PREPARED, coverOnly: true });
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
    await expect(readFile(path)).rejects.toThrow();
  });

  it.each([
    ['small', () => embedded(499, 1000)],
    ['missing', async () => undefined],
  ])('a %s embedded cover uses the staged one', async (_label, arrange) => {
    await arrange();
    h.stage.mockResolvedValue(STAGED);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.stage).toHaveBeenCalledWith(ID);
    expect(h.cover).toHaveBeenCalledTimes(1);
    expect(h.cover).toHaveBeenCalledWith(ID, STAGED, 500, 60, expect.anything());
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
  });

  it('null falls back to the small embedded picture', async () => {
    const path = await embedded(300, 300);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.cover).toHaveBeenCalledTimes(1);
    expect(h.cover).toHaveBeenCalledWith(ID, path, 500, 60, expect.anything());
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
    await expect(readFile(path)).rejects.toThrow();
  });

  it('nothing anywhere reports NO_COVER with the file\'s sha256 unchanged', async () => {
    const before = await sha256();
    hashes(MD5_A);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.capture).toHaveBeenCalledTimes(1);
    expect(h.finished).toHaveBeenCalledWith(ID, 'NO_COVER', null);
    expect(await sha256()).toBe(before);
  });

  it('falls through to the staged cover when the large embedded one cannot be prepared', async () => {
    await embedded(1000, 1000);
    h.stage.mockResolvedValue(STAGED);
    h.cover.mockResolvedValueOnce(null);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.cover.mock.calls[1]![1]).toBe(STAGED);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null);
  });

  it('reports retag_failed, not NO_COVER, when a found picture cannot be prepared', async () => {
    await embedded(300, 300);
    h.cover.mockResolvedValue(null);
    hashes(MD5_A);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_failed');
  });

  it('reports retag_failed, not NO_COVER, when the embedded picture cannot be read', async () => {
    h.extract.mockRejectedValue(new Error('mutagen'));
    hashes(MD5_A);
    await run();
    expect(h.stage).not.toHaveBeenCalled();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_failed');
  });

  it('abandons silently when stageMusicRetagCover answers download_gone', async () => {
    const path = await embedded(300, 300);
    h.stage.mockRejectedValue(gone());
    hashes(MD5_A);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).not.toHaveBeenCalled();
    await expect(readFile(path)).rejects.toThrow();
  });

  it('missing file reports MISSING before any extraction', async () => {
    await rm(file);
    await run();
    expect(h.extract).not.toHaveBeenCalled();
    expect(h.stage).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'MISSING', null);
  });

  it('a read-only file reports retag_unwritable before any extraction', async () => {
    await chmod(file, 0o444);
    await run();
    expect(h.extract).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable');
  });

  it('defaults a malformed coverQuality to 75', async () => {
    h.item.mockResolvedValue(details({ coverOnly: true, coverQuality: 101 }));
    await embedded(1000, 1000);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.cover.mock.calls[0]![3]).toBe(75);
  });
});
