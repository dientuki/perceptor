// Defends against a device folder that silently stops matching the library: a link left on a
// replaced file keeps the phone on the old copy and the disk space taken, and a symbolic link
// treated as an ordinary entry gets removed or followed. Built from real trees and hardlinks.

import {
  link,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkDeviceSource, listDeviceFolder, openDeviceFolder } from './device-folder';
import { planDeviceFolder } from './device-plan';
import type { DesiredFile, DevicePlaylist } from './device-plan';

const ONE = 'Artist/Album/01 One.opus';
const TWO = 'Artist/Album/02 Two.opus';

describe('planDeviceFolder', () => {
  let root: string;
  let device: string;

  const put = async (path: string, content = 'audio') => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    return path;
  };

  const library = (path: string) => join(root, 'Music', path);

  const onDevice = async (path: string) => {
    await mkdir(dirname(join(device, path)), { recursive: true });
    await link(library(path), join(device, path));
  };

  const plan = async (paths: string[], playlists: DevicePlaylist[] = []) => {
    const files: DesiredFile[] = [];
    for (const devicePath of paths) {
      const source = await checkDeviceSource(root, device, `Music/${devicePath}`);
      if (source.status !== 'ok') continue;
      files.push({ devicePath, source: source.path, dev: source.dev, ino: source.ino });
    }
    return planDeviceFolder(files, playlists, await listDeviceFolder(device));
  };

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'device-plan-')));
    device = (await openDeviceFolder(root, 'Devices/1'))!;
    await put(library(ONE));
    await put(library(TWO));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('links what is absent', async () => {
    const result = await plan([ONE, TWO]);

    expect(result.link).toEqual([
      { devicePath: ONE, source: library(ONE) },
      { devicePath: TWO, source: library(TWO) },
    ]);
    expect([result.relink, result.keep, result.remove, result.rmdir]).toEqual([[], [], [], []]);
  });

  it('keeps a link to the same inode', async () => {
    await onDevice(ONE);
    const result = await plan([ONE]);

    expect(result.keep).toEqual([ONE]);
    expect([result.link, result.relink, result.remove, result.rmdir]).toEqual([[], [], [], []]);
  });

  it('relinks when the library file was replaced under the same path', async () => {
    await onDevice(ONE);
    await rename(await put(library('new.tmp'), 'audio'), library(ONE));

    const result = await plan([ONE]);

    expect(result.relink).toEqual([{ devicePath: ONE, source: library(ONE) }]);
    expect(result.keep).toEqual([]);
  });

  it('relinks a copy with the same content', async () => {
    await put(join(device, ONE));
    expect((await plan([ONE])).relink).toHaveLength(1);
  });

  it('removes what is no longer covered and keeps the directory still in use', async () => {
    await onDevice(ONE);
    await onDevice(TWO);

    const result = await plan([ONE]);

    expect(result.remove).toEqual([TWO]);
    expect(result.rmdir).toEqual([]);
  });

  it('removes a file whose library source vanished', async () => {
    await onDevice(ONE);
    await rm(library(ONE));

    expect((await plan([ONE])).remove).toEqual([ONE]);
  });

  it('removes scratch files left by an interrupted rebuild', async () => {
    await put(join(device, `${ONE}.perceptor-link`));
    await put(join(device, 'Mix.m3u8.perceptor-part'));

    const result = await plan([], [{ fileName: 'Mix.m3u8', entries: [] }]);

    expect(result.remove.sort()).toEqual([`${ONE}.perceptor-link`, 'Mix.m3u8.perceptor-part']);
  });

  it('keeps a desired playlist, writes it, and removes the others', async () => {
    await put(join(device, 'Mix.m3u8'));
    await put(join(device, 'Old.m3u8'));
    const mix = { fileName: 'Mix.m3u8', entries: [TWO, ONE] };

    const result = await plan([ONE, TWO], [mix]);

    expect(result.writePlaylists).toEqual([mix]);
    expect(result.remove).toEqual(['Old.m3u8']);
  });

  it('refuses a link to a library file and never removes or replaces it', async () => {
    await mkdir(join(device, 'Artist/Album'), { recursive: true });
    await symlink(library(ONE), join(device, ONE));
    await symlink(library(TWO), join(device, 'stray.opus'));
    await symlink(library(TWO), join(device, 'Mix.m3u8'));

    const result = await plan([ONE], [{ fileName: 'Mix.m3u8', entries: [ONE] }]);

    expect(result.refuse.sort()).toEqual([ONE, 'Mix.m3u8', 'stray.opus']);
    expect([result.link, result.relink, result.remove, result.writePlaylists]).toEqual([
      [],
      [],
      [],
      [],
    ]);
    expect(result.rmdir).toEqual([]);
  });

  it('refuses an entry that is neither a file nor a directory', () => {
    const result = planDeviceFolder([], [], {
      files: [{ path: 'pipe', dev: 1n, ino: 1n, isFile: false, isSymlink: false }],
      directories: [],
    });

    expect(result.refuse).toEqual(['pipe']);
    expect(result.remove).toEqual([]);
  });

  it('empties the folder deepest first, never naming the root or the marker', async () => {
    await onDevice(ONE);
    await mkdir(join(device, 'Compilations/Best/Disc 2'), { recursive: true });

    const result = await plan([]);

    expect(result.remove).toEqual([ONE]);
    expect(result.rmdir).toHaveLength(5);
    expect(result.rmdir.slice(0, 1)).toEqual(['Compilations/Best/Disc 2']);
    expect(result.rmdir.slice(1, 3).sort()).toEqual(['Artist/Album', 'Compilations/Best']);
    expect(result.rmdir.slice(3).sort()).toEqual(['Artist', 'Compilations']);
  });
});
