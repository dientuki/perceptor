// Defends against the silent failures of a device rebuild: a library file removed or overwritten
// while emptying a phone's folder, a phone kept on the old copy of a replaced file, a copy made
// where a link failed, and a rebuild reported done that did not happen. Runs on a real temp tree
// with real hardlinks and symbolic links.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  details: vi.fn(),
  started: vi.fn(),
  finished: vi.fn(),
}));

vi.mock('../api/music-device-rebuild-reports', () => ({
  musicDeviceRebuild: (...a: unknown[]) => h.details(...a),
  musicDeviceRebuildStarted: (...a: unknown[]) => h.started(...a),
  musicDeviceRebuildFinished: (...a: unknown[]) => h.finished(...a),
}));

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { link, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Job } from 'bullmq';
import { handleMusicDeviceRebuild } from './music-device-rebuild.job';
import type { MusicDeviceRebuildJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';

const ID = 11;
const DEVICE = 'Devices/3';
const ONE = 'Avantasia/Moonglow/01 Ghost in the Moon.opus';
const TWO = 'Avantasia/Moonglow/02 Book of Shallows.opus';
const OTHER = 'Recopilaciones/Metal/03 Raven Child.flac';
const ALL = [ONE, TWO, OTHER];
const FAILED = 'error.musicSync.link_failed';
const REFUSED = 'error.musicSync.rebuild_refused';

let root: string;
let device: string;

const library = (path: string) => join(root, 'Music', path);
const copy = (path: string) => join(device, path);
const inode = (path: string) => lstatSync(path, { bigint: true }).ino;
const tree = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).sort();

const put = async (path: string, content: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
};

const file = (devicePath: string) => ({ libraryPath: `Music/${devicePath}`, devicePath });

const target = (paths: string[], extra: Record<string, unknown> = {}) =>
  h.details.mockResolvedValue({
    rebuildId: ID,
    outputRoot: root,
    deviceFolder: DEVICE,
    deleteFolder: false,
    files: paths.map(file),
    playlists: [],
    ...extra,
  });

const run = (linkFile?: (source: string, to: string) => Promise<void>) =>
  handleMusicDeviceRebuild(
    { data: { rebuildId: ID } } as Job<MusicDeviceRebuildJob>,
    linkFile,
  );

const reported = (linked: number, removed: number, errorKey: string | null) =>
  expect(h.finished).toHaveBeenLastCalledWith(ID, linked, removed, errorKey);

const expectLibraryIntact = () => {
  for (const path of ALL) expect(readFileSync(library(path), 'utf8')).toBe(path);
};

const errno = (code: string) => Object.assign(new Error(code), { code });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'device-rebuild-spec-'));
  device = join(root, DEVICE);
  for (const path of ALL) await put(library(path), path);

  h.details.mockReset();
  h.started.mockReset().mockResolvedValue(true);
  h.finished.mockReset().mockResolvedValue(true);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe('handleMusicDeviceRebuild', () => {
  it('hardlinks every covered file in the library tree and creates the marker', async () => {
    target(ALL);
    await run();

    for (const path of ALL) expect(inode(copy(path))).toBe(inode(library(path)));
    expect(lstatSync(join(device, '.stfolder')).isDirectory()).toBe(true);
    reported(3, 0, null);
    expectLibraryIntact();
  });

  it('changes nothing on a second run', async () => {
    const playlists = [{ fileName: 'Mix.m3u8', entries: [ONE] }];
    target(ALL, { playlists });
    await run();
    const written = inode(copy('Mix.m3u8'));

    await run();

    reported(0, 0, null);
    expect(inode(copy('Mix.m3u8'))).toBe(written);
  });

  it('relinks a library file replaced under the same path', async () => {
    target([ONE]);
    await run();
    await put(library('new.tmp'), ONE);
    await rename(library('new.tmp'), library(ONE));

    await run();

    expect(inode(copy(ONE))).toBe(inode(library(ONE)));
    expect(readdirSync(dirname(copy(ONE)))).toEqual(['01 Ghost in the Moon.opus']);
    reported(1, 0, null);
  });

  it('relinks a file whose name is as long as the filesystem allows', async () => {
    const long = `Artist/${'a'.repeat(250)}.opus`;
    await put(library(long), 'old');
    target([long]);
    await run();
    await put(library('new.tmp'), 'new');
    await rename(library('new.tmp'), library(long));

    await run();

    expect(inode(copy(long))).toBe(inode(library(long)));
    reported(1, 0, null);
  });

  it('removes what is no longer covered and the directories it emptied', async () => {
    target(ALL);
    await run();
    target([ONE]);

    await run();

    expect(tree(device)).toEqual(['.stfolder', 'Avantasia', 'Avantasia/Moonglow', ONE]);
    reported(0, 2, null);
    expectLibraryIntact();
  });

  it('empties the folder on an empty target and keeps every library file', async () => {
    target(ALL, { playlists: [{ fileName: 'Mix.m3u8', entries: ALL }] });
    await run();
    target([]);

    await run();

    expect(tree(device)).toEqual(['.stfolder']);
    reported(0, 4, null);
    expectLibraryIntact();
  });

  it('removes the folder of a removed device, also when it is already gone', async () => {
    target(ALL);
    await run();
    target([], { deleteFolder: true });

    await run();

    expect(existsSync(device)).toBe(false);
    expect(existsSync(join(root, 'Devices'))).toBe(true);
    reported(0, 3, null);
    expectLibraryIntact();

    await run();

    expect(existsSync(device)).toBe(false);
    reported(0, 0, null);
  });

  it('keeps the folder and marker of a removed device that holds something foreign', async () => {
    target([ONE]);
    await run();
    await put(join(device, '.stversions/old.opus'), 'old');
    target([], { deleteFolder: true });

    await run();

    expect(tree(device)).toEqual(['.stfolder', '.stversions', '.stversions/old.opus']);
    reported(0, 1, REFUSED);
  });

  it.each([
    ['a library folder', 'Music'],
    ['one album', 'Music/Avantasia/Moonglow'],
  ])('refuses whole a device folder that is %s', async (_, deviceFolder) => {
    const before = tree(root);
    target([], { deviceFolder, deleteFolder: true });

    await run();

    expect(tree(root)).toEqual(before);
    reported(0, 0, REFUSED);
    expectLibraryIntact();
  });

  it('never removes or follows a planted link, and applies the rest', async () => {
    target([ONE]);
    await run();
    await symlink(library(TWO), copy('stray.opus'));
    await symlink(dirname(library(OTHER)), copy('Linked'));
    target([TWO]);

    await run();

    expect(lstatSync(copy('stray.opus')).isSymbolicLink()).toBe(true);
    expect(lstatSync(copy('Linked')).isSymbolicLink()).toBe(true);
    expect(inode(copy(TWO))).toBe(inode(library(TWO)));
    expect(existsSync(copy(ONE))).toBe(false);
    reported(1, 1, REFUSED);
    expectLibraryIntact();
  });

  it('keeps the folder of a removed device that holds a planted link', async () => {
    target([]);
    await run();
    await symlink(library(ONE), copy('stray.opus'));
    target([], { deleteFolder: true });

    await run();

    expect(tree(device)).toEqual(['.stfolder', 'stray.opus']);
    reported(0, 0, REFUSED);
    expectLibraryIntact();
  });

  it('does not write through a linked directory', async () => {
    target([]);
    await run();
    await mkdir(join(root, 'elsewhere'));
    await symlink(join(root, 'elsewhere'), copy('Avantasia'));
    target([ONE]);

    await run();

    expect(readdirSync(join(root, 'elsewhere'))).toEqual([]);
    reported(0, 0, REFUSED);
  });

  it.each(['EXDEV', 'EPERM', 'EACCES'])(
    'stops linking on %s, copies nothing and still applies the removals',
    async (code) => {
      target([OTHER]);
      await run();
      target([ONE, TWO]);
      const linkFile = vi.fn().mockRejectedValue(errno(code));

      await run(linkFile);

      expect(linkFile).toHaveBeenCalledTimes(1);
      expect(tree(device)).toEqual(['.stfolder', 'Avantasia', 'Avantasia/Moonglow']);
      reported(0, 1, FAILED);
      expectLibraryIntact();
    },
  );

  it('keeps the old link when the replacement cannot be linked', async () => {
    target([ONE]);
    await run();
    const old = inode(copy(ONE));
    await put(library('new.tmp'), ONE);
    await rename(library('new.tmp'), library(ONE));

    await run(vi.fn().mockRejectedValue(errno('EXDEV')));

    expect(inode(copy(ONE))).toBe(old);
    reported(0, 0, FAILED);
  });

  it('counts the links made before the failure', async () => {
    target([ONE, TWO]);
    const linkFile = vi
      .fn()
      .mockImplementationOnce((source: string, to: string) => link(source, to))
      .mockRejectedValue(errno('EXDEV'));

    await run(linkFile);

    reported(1, 0, FAILED);
  });

  it('writes the playlist in order, without uncovered entries or scratch files', async () => {
    const gone = 'Avantasia/Moonglow/04 Gone.opus';
    target([...ALL, gone], {
      playlists: [{ fileName: 'Mix.m3u8', entries: [OTHER, gone, ONE, TWO, ONE] }],
    });

    await run();

    expect(readFileSync(copy('Mix.m3u8'), 'utf8')).toBe(
      `#EXTM3U\n${OTHER}\n${ONE}\n${TWO}\n${ONE}\n`,
    );
    expect(tree(device).filter((path) => path.includes('perceptor'))).toEqual([]);
    reported(3, 0, null);
  });

  it('replaces a playlist without writing into what it was linked to', async () => {
    target([]);
    await run();
    await link(library(ONE), copy('Mix.m3u8'));
    target([TWO], { playlists: [{ fileName: 'Mix.m3u8', entries: [TWO] }] });

    await run();

    expect(readFileSync(copy('Mix.m3u8'), 'utf8')).toBe(`#EXTM3U\n${TWO}\n`);
    expectLibraryIntact();
  });

  it.each([
    ['a playlist outside the folder', { playlists: [{ fileName: '../x.m3u8', entries: [] }] }],
    ['a target outside the folder', { files: [{ ...file(ONE), devicePath: '../x.opus' }] }],
    ['a source outside the root', { files: [{ libraryPath: '../x', devicePath: 'x.opus' }] }],
  ])('refuses %s', async (_, extra) => {
    target([], extra);

    await run();

    expect(readdirSync(join(root, 'Devices'))).toEqual(['3']);
    expect(tree(device)).toEqual(['.stfolder']);
    reported(0, 0, REFUSED);
  });

  it.each(['error.musicSync.device_gone', 'error.musicSync.unavailable'])(
    'touches and reports nothing when the claim answers %s',
    async (key) => {
      h.details.mockRejectedValue(new KeyedError(key, key));

      await run();

      expect(existsSync(join(root, 'Devices'))).toBe(false);
      expect(h.finished).not.toHaveBeenCalled();
    },
  );

  it('touches nothing when the start is refused', async () => {
    target(ALL);
    h.started.mockRejectedValue(new KeyedError('error.musicSync.device_gone', 'gone'));

    await run();

    expect(existsSync(join(root, 'Devices'))).toBe(false);
    expect(h.finished).not.toHaveBeenCalled();
  });

  it('discards a malformed payload', async () => {
    await handleMusicDeviceRebuild({ data: {} } as Job<MusicDeviceRebuildJob>);

    expect(h.details).not.toHaveBeenCalled();
  });
});
