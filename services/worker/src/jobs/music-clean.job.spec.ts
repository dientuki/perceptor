// Defends against the silent failures of deleting a library file: removing a neighbour, the folder
// or the cover along with the track, deleting after api said the item is gone, and reporting a
// delete that did not happen, which leaves a track MISSING with its file still on disk.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  item: vi.fn(),
  started: vi.fn(),
  finished: vi.fn(),
}));

vi.mock('../api/music-clean-reports', () => ({
  musicCleanItem: (...a: unknown[]) => h.item(...a),
  musicCleanItemStarted: (...a: unknown[]) => h.started(...a),
  musicCleanItemFinished: (...a: unknown[]) => h.finished(...a),
}));

import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Job } from 'bullmq';
import { handleMusicClean } from './music-clean.job';
import type { MusicCleanJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';

const ID = 7;
const ALBUM = 'Music/Avantasia/Moonglow';
const TRACK = '01 Ghost in the Moon.opus';
const NEIGHBOURS = ['02 Book of Shallows.opus', 'cover.jpg'];

const asJob = (data: unknown) => ({ data, name: 'music-clean' }) as Job<MusicCleanJob>;
const run = () => handleMusicClean(asJob({ cleanItemId: ID }));
const gone = () => new KeyedError('error.music.download_gone', 'gone');

let root: string;
let album: string;
let file: string;

const left = async () => (await readdir(album)).sort();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'music-clean-spec-'));
  album = join(root, ALBUM);
  file = join(album, TRACK);
  await mkdir(album, { recursive: true });
  for (const name of [TRACK, ...NEIGHBOURS]) await writeFile(join(album, name), name);

  h.item.mockReset().mockResolvedValue({
    id: ID,
    outputRoot: root,
    albumFolder: ALBUM,
    relativePath: `${ALBUM}/${TRACK}`,
  });
  h.started.mockReset().mockResolvedValue(true);
  h.finished.mockReset().mockResolvedValue(true);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await chmod(album, 0o755).catch(() => undefined);
  await rm(root, { recursive: true, force: true });
});

describe('handleMusicClean', () => {
  it('deletes exactly that file and reports DELETED', async () => {
    await run();
    expect(await left()).toEqual(NEIGHBOURS);
    expect(h.finished).toHaveBeenCalledWith(ID, 'DELETED', null);
  });

  it('keeps the folder when the last file goes', async () => {
    for (const name of NEIGHBOURS) await rm(join(album, name));
    await run();
    expect(await left()).toEqual([]);
  });

  it('reports clean_refused for a link and deletes nothing', async () => {
    await rm(file);
    await symlink(join(album, 'cover.jpg'), file);
    await run();
    expect(await left()).toEqual([TRACK, ...NEIGHBOURS]);
    expect(h.finished).toHaveBeenCalledWith(ID, 'REFUSED', 'error.music.clean_refused');
  });

  it.each([
    ['the details query', () => h.item],
    ['the start report', () => h.started],
  ])('deletes and reports nothing when %s answers download_gone', async (_label, mock) => {
    mock().mockRejectedValue(gone());
    await run();
    expect(existsSync(file)).toBe(true);
    expect(h.finished).not.toHaveBeenCalled();
  });

  it('reports clean_failed when the folder does not allow the delete', async () => {
    await chmod(album, 0o555);
    await run();
    expect(existsSync(file)).toBe(true);
    expect(h.finished).toHaveBeenCalledWith(ID, 'FAILED', 'error.music.clean_failed');
  });

  it('reports MISSING on a re-run after the file is gone', async () => {
    h.finished.mockRejectedValueOnce(new Error('HTTP 502'));
    await expect(run()).rejects.toThrow('HTTP 502');
    await run();
    expect(h.finished).toHaveBeenLastCalledWith(ID, 'MISSING', null);
    expect(await left()).toEqual(NEIGHBOURS);
  });

  it('discards a malformed payload', async () => {
    await handleMusicClean(asJob({}));
    expect(h.item).not.toHaveBeenCalled();
  });
});
