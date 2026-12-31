// Defends against the silent failures of rewriting tags in place on a library file: writing to a
// file that is missing, read-only or outside the library root, reporting a damaged file as
// retagged, writing a second time to "fix" it, reporting for a removed album, and calling the tag
// writer without the keep flags, which would strip provenance and cover art. For the cover-only
// mode: fetching a catalog cover the file did not need, picking the wrong picture source, calling
// an unreadable file "no cover", and rewriting tags or the file when there is no picture at all.
// And the failures that leave one album with mixed or shrunk covers while every item reads
// RETAGGED: preparing (re-encoding) the picture that should be copied, taking a smaller picture over
// a larger one held by another file, and reading a candidate that is a link or outside the library.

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
  fingerprint: vi.fn(),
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
  readCoverFingerprint: (...a: unknown[]) => h.fingerprint(...a),
}));

import { createHash } from 'node:crypto';
import { appendFile, chmod, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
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

const COVER = { sha256: 'a'.repeat(64) };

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
  h.fingerprint.mockReset().mockResolvedValue(COVER);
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
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
  });

  it('keeps the embedded picture when the cover preparation throws', async () => {
    h.cover.mockRejectedValue(new Error('no cover'));
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.tags.mock.calls[0]![0].coverPath).toBeNull();
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
  });

  it('reports MISSING without writing when the file is gone', async () => {
    await rm(file);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'MISSING', null, null, null);
  });

  it('reports retag_unwritable for a read-only file and leaves its bytes unchanged', async () => {
    await chmod(file, 0o444);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(await readFile(file, 'utf8')).toBe(BYTES);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable', null, null);
  });

  it('refuses a symlink and does not write through it', async () => {
    const outside = join(dir, 'outside.flac');
    await writeFile(outside, BYTES);
    await rm(file);
    await symlink(outside, file);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable', null, null);
  });

  it('refuses a file that does not probe as audio', async () => {
    h.capture.mockResolvedValue({ code: 1, stdoutBytes: 0, stderr: 'no audio', stdout: '' });
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable', null, null);
  });

  it.each(['../outside.flac', ''])('refuses the path %j outside the library', async (relativePath) => {
    await writeFile(join(dir, 'outside.flac'), BYTES);
    h.item.mockResolvedValue(details({ relativePath }));
    await run();
    expect(h.capture).not.toHaveBeenCalled();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable', null, null);
  });

  it('reports retag_failed when the tag writer fails', async () => {
    hashes(MD5_A);
    h.tags.mockRejectedValue(new Error('mutagen'));
    await run();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_failed', null, COVER);
  });

  it('reports retag_audio_changed on a hash mismatch and writes only once', async () => {
    hashes(MD5_A, MD5_B);
    await run();
    expect(h.tags).toHaveBeenCalledTimes(1);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_audio_changed', null, COVER);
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
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, NEW, COVER);
  });

  it('does not rename when the audio hash changed', async () => {
    hashes(MD5_A, MD5_B);
    await run();
    expect(existsSync(file)).toBe(true);
    expect(existsSync(join(library, NEW))).toBe(false);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_audio_changed', null, COVER);
  });

  it('does not rename in cover-only mode', async () => {
    h.item.mockResolvedValue(details({ renameTo: NEW, coverOnly: true }));
    h.cover.mockResolvedValue({ path: '/tmp/prepared.jpg', temporary: false });
    h.extract.mockResolvedValue({ path: join(dir, 'e.jpg'), temporary: false, width: 1000, height: 1000 });
    hashes(MD5_A, MD5_A);
    await run();
    expect(existsSync(file)).toBe(true);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
  });

  it('reports success with no renamedTo when the target is taken', async () => {
    await writeFile(join(library, NEW), 'someone else');
    hashes(MD5_A, MD5_A);
    await run();
    expect(await readFile(join(library, NEW), 'utf8')).toBe('someone else');
    expect(existsSync(file)).toBe(true);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
  });

  it('reports success with no renamedTo when renameTo is in another folder', async () => {
    h.item.mockResolvedValue(details({ renameTo: 'Music/Beckett/Elsewhere/01 Intro.flac' }));
    hashes(MD5_A, MD5_A);
    await run();
    expect(existsSync(file)).toBe(true);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
  });

  it('reports success with no renamedTo when the source is a link', async () => {
    const outside = join(dir, 'outside.flac');
    await writeFile(outside, BYTES);
    await rm(file);
    await symlink(outside, file);
    hashes(MD5_A, MD5_A);
    await run();
    expect(existsSync(join(library, NEW))).toBe(false);
    expect(h.finished).not.toHaveBeenCalledWith(ID, 'RETAGGED', null, NEW, COVER);
  });

  it('recovers a rename done before a crash: retags the target and reports renamedTo', async () => {
    await rename(file, join(library, NEW));
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.tags.mock.calls[0]![0].path).toBe(join(library, NEW));
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, NEW, COVER);
  });

  it('reports MISSING when neither the source nor the target exists', async () => {
    await rm(file);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'MISSING', null, null, null);
  });
});

// Spec 153, REQ-6 REQ-7 REQ-14 NFR-2 NFR-4 NFR-6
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
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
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
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
  });

  it('null falls back to the small embedded picture', async () => {
    const path = await embedded(300, 300);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.cover).toHaveBeenCalledTimes(1);
    expect(h.cover).toHaveBeenCalledWith(ID, path, 500, 60, expect.anything());
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
    await expect(readFile(path)).rejects.toThrow();
  });

  it('nothing anywhere reports NO_COVER with the file\'s sha256 unchanged', async () => {
    const before = await sha256();
    hashes(MD5_A);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.capture).toHaveBeenCalledTimes(1);
    expect(h.finished).toHaveBeenCalledWith(ID, 'NO_COVER', null, null, null);
    expect(await sha256()).toBe(before);
  });

  it('falls through to the staged cover when the large embedded one cannot be prepared', async () => {
    await embedded(1000, 1000);
    h.stage.mockResolvedValue(STAGED);
    h.cover.mockResolvedValueOnce(null);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.cover.mock.calls[1]![1]).toBe(STAGED);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
  });

  it('reports retag_failed, not NO_COVER, when a found picture cannot be prepared', async () => {
    await embedded(300, 300);
    h.cover.mockResolvedValue(null);
    hashes(MD5_A);
    await run();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_failed', null, null);
  });

  it('reports retag_failed, not NO_COVER, when the embedded picture cannot be read', async () => {
    h.extract.mockRejectedValue(new Error('mutagen'));
    hashes(MD5_A);
    await run();
    expect(h.stage).not.toHaveBeenCalled();
    expect(h.tags).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_failed', null, null);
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
    expect(h.finished).toHaveBeenCalledWith(ID, 'MISSING', null, null, null);
  });

  it('a read-only file reports retag_unwritable before any extraction', async () => {
    await chmod(file, 0o444);
    await run();
    expect(h.extract).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_unwritable', null, null);
  });

  it('defaults a malformed coverQuality to 75', async () => {
    h.item.mockResolvedValue(details({ coverOnly: true, coverQuality: 101 }));
    await embedded(1000, 1000);
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.cover.mock.calls[0]![3]).toBe(75);
  });

  describe('one picture per album', () => {
    const FOLDER = dirname(RELATIVE);
    const SECOND = `${FOLDER}/02 Second.flac`;
    const THIRD = `${FOLDER}/03 Third.flac`;
    const COPY = `${FOLDER}/00 Done.flac`;

    let pictures: Map<string, [number, number] | 'throws'>;
    let written: string[];

    // Each extraction of a library file leaves its own temporary picture, named after the file.
    async function library_(relative: string, picture: [number, number] | 'throws' | null) {
      const path = join(library, relative);
      if (relative !== RELATIVE) await writeFile(path, BYTES);
      if (picture) pictures.set(path, picture);
    }

    const extractedFrom = () => h.extract.mock.calls.map((c) => c[1]);
    const temporaryOf = (relative: string) => written.find((p) => p.endsWith(`${basename(relative)}.jpg`));
    const used = () => h.tags.mock.calls[0]![0].coverPath as string;
    const leftovers = () => written.filter((p) => existsSync(p));
    const item = (over: Record<string, unknown>) => h.item.mockResolvedValue(details({ coverOnly: true, ...over }));

    beforeEach(async () => {
      pictures = new Map();
      written = [];
      h.extract.mockImplementation(async (_id: number, path: string) => {
        const picture = pictures.get(path);
        if (picture === 'throws') throw new Error('mutagen');
        if (!picture) return null;
        const out = join(dir, `${written.length}-${basename(path)}.jpg`);
        await writeFile(out, path);
        written.push(out);
        return { path: out, temporary: true, width: picture[0], height: picture[1] };
      });
      h.cover.mockImplementation(async (_id: number, path: string) => ({ path: `${path}.prepared`, temporary: false }));
      hashes(MD5_A, MD5_A);
    });

    it('copies the picture as it is, with no preparation and no staging', async () => {
      await library_(COPY, [800, 800]);
      await library_(RELATIVE, [1200, 1200]);
      item({ coverCopyFrom: COPY, coverCandidates: [COPY, RELATIVE] });
      await run();
      expect(extractedFrom()).toEqual([join(library, COPY)]);
      expect(used()).toBe(temporaryOf(COPY));
      expect(h.cover).not.toHaveBeenCalled();
      expect(h.stage).not.toHaveBeenCalled();
      expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
      expect(leftovers()).toEqual([]);
    });

    it.each([
      ['holds no picture', () => library_(COPY, null), COPY],
      ['cannot be read', () => library_(COPY, 'throws'), COPY],
      ['is missing', async () => undefined, COPY],
      [
        'is a link',
        async () => {
          await writeFile(join(dir, 'outside.flac'), BYTES);
          await symlink(join(dir, 'outside.flac'), join(library, COPY));
          pictures.set(join(library, COPY), [900, 900]);
        },
        COPY,
      ],
      [
        'is outside the library',
        async () => {
          await writeFile(join(dir, 'outside.flac'), BYTES);
          pictures.set(join(dir, 'outside.flac'), [900, 900]);
        },
        '../outside.flac',
      ],
    ])('a copy source that %s is logged and the candidates decide', async (_label, arrange, copy) => {
      await arrange();
      await library_(RELATIVE, [600, 600]);
      item({ coverCopyFrom: copy, coverCandidates: [RELATIVE] });
      await run();
      expect(used()).toBe(`${temporaryOf(RELATIVE)}.prepared`);
      expect(console.warn).toHaveBeenCalled();
      expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
      expect(leftovers()).toEqual([]);
    });

    it('logs and ignores an unrecognised coverCopyFrom', async () => {
      await library_(RELATIVE, [600, 600]);
      item({ coverCopyFrom: 5, coverCandidates: [RELATIVE] });
      await run();
      expect(used()).toBe(`${temporaryOf(RELATIVE)}.prepared`);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('coverCopyFrom'));
    });

    it('a larger picture in a later file beats the small one of the item, and nothing is staged', async () => {
      await library_(RELATIVE, [300, 300]);
      await library_(SECOND, [1000, 1000]);
      item({ coverCandidates: [RELATIVE, SECOND] });
      await run();
      expect(used()).toBe(`${temporaryOf(SECOND)}.prepared`);
      expect(h.stage).not.toHaveBeenCalled();
      expect(leftovers()).toEqual([]);
    });

    it('compares the shorter side, not the longer one', async () => {
      await library_(RELATIVE, [3000, 510]);
      await library_(SECOND, [700, 700]);
      await library_(THIRD, [600, 2000]);
      item({ coverCandidates: [RELATIVE, SECOND, THIRD] });
      await run();
      expect(used()).toBe(`${temporaryOf(SECOND)}.prepared`);
      expect(leftovers()).toEqual([]);
    });

    it('keeps the first of two equal pictures', async () => {
      await library_(SECOND, [700, 700]);
      await library_(RELATIVE, [700, 700]);
      item({ coverCandidates: [SECOND, RELATIVE] });
      await run();
      expect(used()).toBe(`${temporaryOf(SECOND)}.prepared`);
      expect(leftovers()).toEqual([]);
    });

    it.each([
      ['the staged cover when there is one', '/staged.jpg'],
      ['the largest candidate when nothing is staged', null],
    ])('with every candidate too small uses %s', async (_label, staged) => {
      await library_(RELATIVE, [200, 200]);
      await library_(SECOND, [400, 400]);
      h.stage.mockResolvedValue(staged);
      item({ coverCandidates: [RELATIVE, SECOND] });
      await run();
      expect(h.stage).toHaveBeenCalledWith(ID);
      expect(used()).toBe(`${staged ?? temporaryOf(SECOND)}.prepared`);
      expect(leftovers()).toEqual([]);
    });

    it('skips missing, unreadable, linked and outside candidates', async () => {
      await writeFile(join(dir, 'outside.flac'), BYTES);
      pictures.set(join(dir, 'outside.flac'), [2000, 2000]);
      await symlink(join(dir, 'outside.flac'), join(library, THIRD));
      pictures.set(join(library, THIRD), [2000, 2000]);
      await library_(SECOND, 'throws');
      await library_(RELATIVE, [600, 600]);
      item({ coverCandidates: [`${FOLDER}/99 Gone.flac`, SECOND, THIRD, '../outside.flac', RELATIVE] });
      await run();
      expect(extractedFrom()).toEqual([join(library, SECOND), file]);
      expect(used()).toBe(`${temporaryOf(RELATIVE)}.prepared`);
      expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
      expect(leftovers()).toEqual([]);
    });

    it.each([
      ['missing', undefined],
      ['malformed', 'Music/a.flac'],
      ['empty', []],
      ['without a usable path', ['../outside.flac', 3]],
    ])("uses the item's own file when coverCandidates is %s", async (_label, coverCandidates) => {
      await library_(RELATIVE, [600, 600]);
      item({ coverCandidates });
      await run();
      expect(extractedFrom()).toEqual([file]);
      expect(used()).toBe(`${temporaryOf(RELATIVE)}.prepared`);
      expect(console.warn).toHaveBeenCalled();
      expect(leftovers()).toEqual([]);
    });

    it("fails when the item's own picture cannot be read, releasing the others", async () => {
      await library_(SECOND, [1000, 1000]);
      await library_(RELATIVE, 'throws');
      item({ coverCandidates: [SECOND, RELATIVE] });
      await run();
      expect(h.tags).not.toHaveBeenCalled();
      expect(h.stage).not.toHaveBeenCalled();
      expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.retag_failed', null, null);
      expect(leftovers()).toEqual([]);
    });

    it('ignores both fields for an item that is not cover-only', async () => {
      await library_(COPY, [900, 900]);
      h.item.mockResolvedValue(details({ coverCopyFrom: COPY, coverCandidates: [COPY] }));
      await run();
      expect(h.extract).not.toHaveBeenCalled();
      expect(h.cover).toHaveBeenCalledWith(ID, null, 500, 60, expect.anything());
      expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
    });
  });
});

// Spec 182, REQ-3 NFR-3
describe('handleMusicRetag, cover fingerprint', () => {
  const NEW = 'Music/Beckett/Caller on the Line/01 Renamed.flac';

  it('reads the file after writing it', async () => {
    hashes(MD5_A, MD5_A);
    h.fingerprint.mockImplementation(async () => {
      expect(h.tags).toHaveBeenCalledTimes(1);
      return COVER;
    });
    await run();
    expect(h.fingerprint.mock.calls[0]![0]).toBe(file);
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, COVER);
  });

  it('reads the renamed path', async () => {
    h.item.mockResolvedValue(details({ renameTo: NEW }));
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.fingerprint.mock.calls[0]![0]).toBe(join(library, NEW));
  });

  it('keeps "no picture" apart from "not read"', async () => {
    h.fingerprint.mockResolvedValue({ sha256: null });
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, { sha256: null });
  });

  it('still reports RETAGGED, with cover null, when the read fails', async () => {
    h.fingerprint.mockRejectedValue(new Error('music cover: exit 1'));
    hashes(MD5_A, MD5_A);
    await run();
    expect(h.finished).toHaveBeenCalledWith(ID, 'RETAGGED', null, null, null);
  });

  it.each([
    ['the file is missing', () => rm(file)],
    ['the file is read-only', () => chmod(file, 0o444)],
    [
      'there is no cover to write',
      async () => {
        h.item.mockResolvedValue(details({ coverOnly: true }));
        hashes(MD5_A);
      },
    ],
  ])('reads nothing when %s', async (_label, arrange) => {
    await arrange();
    await run();
    expect(h.fingerprint).not.toHaveBeenCalled();
    expect(h.finished.mock.calls[0]![4]).toBeNull();
  });
});
