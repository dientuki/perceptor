// Defends against the silent failures of the library cover check: writing or touching a library
// file it only had to read, calling an unreadable file "no picture", reading a link or a path
// outside the library, leaving an item without an outcome (the check would read RUNNING forever),
// and reporting an item api no longer knows.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  item: vi.fn(),
  finished: vi.fn(),
  fingerprint: vi.fn(),
}));

vi.mock('../api/music-cover-check-reports', () => ({
  musicCoverCheckItem: (...a: unknown[]) => h.item(...a),
  musicCoverCheckItemFinished: (...a: unknown[]) => h.finished(...a),
}));
vi.mock('../music/cover', () => ({
  readCoverFingerprint: (...a: unknown[]) => h.fingerprint(...a),
}));

import { mkdir, mkdtemp, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Job } from 'bullmq';
import { handleMusicCoverCheck } from './music-cover-check.job';
import type { MusicCoverCheckJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';

const ID = 12;
const BYTES = 'filed flac audio';
const RELATIVE = 'Music/Beckett/Caller on the Line/01 Intro.flac';
const COVER = { sha256: 'a'.repeat(64) };

const asJob = (data: unknown) => ({ data, name: 'music-cover-check' }) as Job<MusicCoverCheckJob>;
const run = () => handleMusicCoverCheck(asJob({ checkItemId: ID }));
const gone = () => new KeyedError('error.music.download_gone', 'gone');

let dir: string;
let library: string;
let file: string;

const details = (relativePath: string = RELATIVE) => ({ id: ID, outputRoot: library, relativePath });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'music-cover-check-spec-'));
  library = join(dir, 'library');
  file = join(library, RELATIVE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, BYTES);
  await utimes(file, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));

  h.item.mockReset().mockResolvedValue(details());
  h.finished.mockReset().mockResolvedValue(true);
  h.fingerprint.mockReset().mockResolvedValue(COVER);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('handleMusicCoverCheck', () => {
  it('reports READ with the fingerprint and leaves the bytes and modification time unchanged', async () => {
    const before = await stat(file);
    await run();
    expect(h.fingerprint.mock.calls[0]![0]).toBe(file);
    expect(h.finished).toHaveBeenCalledWith(ID, 'READ', COVER);
    expect(await readFile(file, 'utf8')).toBe(BYTES);
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
  });

  it('reports READ with a null sha256 for a file with no picture', async () => {
    h.fingerprint.mockResolvedValue({ sha256: null });
    await run();
    expect(h.finished).toHaveBeenCalledWith(ID, 'READ', { sha256: null });
  });

  it.each([
    ['is gone', RELATIVE, () => rm(file)],
    ['has a file where its folder was', `${RELATIVE}/02.flac`, async () => undefined],
  ])('reports MISSING when the file %s', async (_label, relativePath, arrange) => {
    await arrange();
    h.item.mockResolvedValue(details(relativePath));
    await run();
    expect(h.fingerprint).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'MISSING', null);
  });

  it.each(['../outside.flac', '', 'Music/Beckett'])(
    'reports FAILED without reading for the path %j',
    async (relativePath) => {
      await writeFile(join(dir, 'outside.flac'), BYTES);
      h.item.mockResolvedValue(details(relativePath));
      await run();
      expect(h.fingerprint).not.toHaveBeenCalled();
      expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', null);
    },
  );

  it('does not follow a link', async () => {
    const outside = join(dir, 'outside.flac');
    await writeFile(outside, BYTES);
    await rm(file);
    await symlink(outside, file);
    await run();
    expect(h.fingerprint).not.toHaveBeenCalled();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', null);
  });

  it('reports FAILED, never READ, when the read throws', async () => {
    h.fingerprint.mockRejectedValue(new Error('music cover: exit 1'));
    await run();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', null);
  });

  it('reports FAILED rather than dying on malformed details', async () => {
    h.item.mockResolvedValue({ id: ID, outputRoot: library });
    await run();
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', null);
  });

  it('reads and reports nothing when the claim is refused', async () => {
    h.item.mockRejectedValue(gone());
    await expect(run()).resolves.toBeUndefined();
    expect(h.fingerprint).not.toHaveBeenCalled();
    expect(h.finished).not.toHaveBeenCalled();
  });

  it('stops when the finish report answers download_gone', async () => {
    h.finished.mockRejectedValue(gone());
    await expect(run()).resolves.toBeUndefined();
  });

  it('discards a malformed payload', async () => {
    await handleMusicCoverCheck(asJob({}));
    expect(h.item).not.toHaveBeenCalled();
  });
});
