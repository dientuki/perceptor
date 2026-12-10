// Defends against a device rebuild reaching outside its own folder: a `..` segment or a symbolic
// link turns the removal of a phone's copy into the removal (or overwrite) of a library file, with
// no error anywhere and no way to undo it. Runs on a real temp tree, since links are the point.

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkDeviceRemoval,
  checkDeviceSource,
  checkDeviceTarget,
  listDeviceFolder,
  openDeviceFolder,
} from './device-folder';

const DEVICE = 'Devices/1';
const TRACK = 'Music/Artist/Album/01 Song.opus';
const COPY = 'Artist/Album/01 Song.opus';
const refused = { status: 'refused' };

describe('device folder guard', () => {
  let base: string;
  let root: string;
  let outside: string;
  let device: string;

  const put = async (path: string) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, 'audio');
    return path;
  };

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'device-folder-')));
    root = join(base, 'library');
    outside = join(base, 'outside');
    device = join(root, DEVICE);
    await mkdir(root);
    await mkdir(outside);
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  describe('openDeviceFolder', () => {
    it('creates the folder and returns its real path, also on a second call', async () => {
      expect(await openDeviceFolder(root, DEVICE)).toBe(device);
      expect(await openDeviceFolder(root, DEVICE)).toBe(device);
      expect(lstatSync(device).isDirectory()).toBe(true);
    });

    it.each([
      ['an empty device folder', ''],
      ['the root itself', '.'],
      ['a folder above the root', '..'],
      ['a `..` that leaves the root', 'Devices/../../outside/1'],
      ['an absolute device folder', '/etc'],
    ])('refuses %s', async (_, deviceFolder) => {
      expect(await openDeviceFolder(root, deviceFolder)).toBeNull();
      expect(readdirSync(outside)).toEqual([]);
    });

    it('creates the marker with the folder, and accepts an existing empty folder', async () => {
      await mkdir(device, { recursive: true });

      expect(await openDeviceFolder(root, DEVICE)).toBe(device);
      expect(lstatSync(join(device, '.stfolder')).isDirectory()).toBe(true);
    });

    it('refuses a non-empty folder with no marker and touches nothing in it', async () => {
      const file = await put(join(root, TRACK));

      expect(await openDeviceFolder(root, 'Music')).toBeNull();
      expect(readdirSync(join(root, 'Music'))).toEqual(['Artist']);
      expect(readFileSync(file, 'utf8')).toBe('audio');
    });

    it('refuses a marker that is a link', async () => {
      await mkdir(device, { recursive: true });
      await symlink(outside, join(device, '.stfolder'));

      expect(await openDeviceFolder(root, DEVICE)).toBeNull();
    });

    it('refuses a relative output root', async () => {
      expect(await openDeviceFolder('library', DEVICE)).toBeNull();
    });

    it('refuses, and creates nothing, when the output root does not exist', async () => {
      expect(await openDeviceFolder(join(base, 'unmounted'), DEVICE)).toBeNull();
      expect(existsSync(join(base, 'unmounted'))).toBe(false);
    });

    it.each([
      ['outside the library', () => outside],
      ['elsewhere in the library', () => join(root, 'Music')],
    ])('refuses a device folder that is a link to a folder %s', async (_, target) => {
      await mkdir(target(), { recursive: true });
      await mkdir(join(root, 'Devices'));
      await symlink(target(), device);

      expect(await openDeviceFolder(root, DEVICE)).toBeNull();
      expect(lstatSync(device).isSymbolicLink()).toBe(true);
    });

    it('refuses a linked parent and creates nothing through it', async () => {
      await symlink(outside, join(root, 'Devices'));

      expect(await openDeviceFolder(root, DEVICE)).toBeNull();
      expect(readdirSync(outside)).toEqual([]);
    });
  });

  describe('checkDeviceSource', () => {
    beforeEach(async () => {
      await openDeviceFolder(root, DEVICE);
    });

    it('accepts a library file and reports its inode', async () => {
      const file = await put(join(root, TRACK));
      const { dev, ino } = lstatSync(file, { bigint: true });

      expect(await checkDeviceSource(root, device, TRACK)).toEqual({
        status: 'ok',
        path: file,
        dev,
        ino,
      });
    });

    it.each([
      ['its file', TRACK],
      ['its folder', 'Music/Artist/Gone/01 Song.opus'],
    ])('reports a source missing %s, which is not a refusal', async (_, libraryPath) => {
      await mkdir(join(root, 'Music/Artist/Album'), { recursive: true });
      expect(await checkDeviceSource(root, device, libraryPath)).toEqual({ status: 'missing' });
    });

    it('refuses a source inside the device folder', async () => {
      await put(join(device, COPY));
      expect(await checkDeviceSource(root, device, `${DEVICE}/${COPY}`)).toEqual(refused);
    });

    it('refuses a source that is a link or a directory', async () => {
      const target = await put(join(outside, 'keep.opus'));
      await mkdir(join(root, 'Music'));
      await symlink(target, join(root, 'Music/link.opus'));

      expect(await checkDeviceSource(root, device, 'Music/link.opus')).toEqual(refused);
      expect(await checkDeviceSource(root, device, 'Music')).toEqual(refused);
    });

    it('refuses a source whose parent links outside the library', async () => {
      await put(join(outside, 'song.opus'));
      await symlink(outside, join(root, 'Linked'));

      expect(await checkDeviceSource(root, device, 'Linked/song.opus')).toEqual(refused);
    });

    it.each([
      ['a `..` that leaves the root', '../outside/keep.opus'],
      ['an absolute path', '/etc/hostname'],
      ['an empty path', ''],
    ])('refuses %s', async (_, libraryPath) => {
      await put(join(outside, 'keep.opus'));
      expect(await checkDeviceSource(root, device, libraryPath)).toEqual(refused);
    });
  });

  describe('checkDeviceTarget', () => {
    beforeEach(async () => {
      await openDeviceFolder(root, DEVICE);
    });

    it('returns the path and creates its parents', async () => {
      expect(await checkDeviceTarget(device, COPY)).toBe(join(device, COPY));
      expect(lstatSync(join(device, 'Artist/Album')).isDirectory()).toBe(true);
      expect(existsSync(join(device, COPY))).toBe(false);
    });

    it.each([
      ['a sibling device', '../2/song.opus'],
      ['a library file', '../../Music/song.opus'],
      ['an absolute path', '/etc/hostname'],
      ['the folder itself', '.'],
      ['an empty path', ''],
    ])('refuses %s', async (_, path) => {
      expect(await checkDeviceTarget(device, path)).toBeNull();
      expect(readdirSync(join(root, 'Devices'))).toEqual(['1']);
    });

    it('refuses a linked parent and creates nothing through it', async () => {
      await symlink(outside, join(device, 'Artist'));

      expect(await checkDeviceTarget(device, COPY)).toBeNull();
      expect(readdirSync(outside)).toEqual([]);
    });

    // Writing or renaming onto it would destroy the link or reach the library through it.
    it('refuses a target occupied by a link', async () => {
      const library = await put(join(root, TRACK));
      await symlink(library, join(device, 'list.m3u8'));

      expect(await checkDeviceTarget(device, 'list.m3u8')).toBeNull();
      expect(readFileSync(library, 'utf8')).toBe('audio');
    });
  });

  describe('checkDeviceRemoval', () => {
    let library: string;

    beforeEach(async () => {
      await openDeviceFolder(root, DEVICE);
      library = await put(join(root, TRACK));
    });

    it('accepts a hardlink inside the folder', async () => {
      await mkdir(join(device, 'Artist/Album'), { recursive: true });
      await link(library, join(device, COPY));

      expect(await checkDeviceRemoval(device, COPY, 'file')).toEqual({
        status: 'ok',
        path: join(device, COPY),
      });
      expect(await checkDeviceRemoval(device, 'Artist/Album', 'directory')).toMatchObject({
        status: 'ok',
      });
    });

    it.each([
      ['a library path', `../../${TRACK}`],
      ['a sibling device', '../2/song.opus'],
      ['an absolute path', '/etc/hostname'],
      ['the folder itself', '.'],
    ])('refuses %s', async (_, path) => {
      await put(join(root, 'Devices/2/song.opus'));
      expect(await checkDeviceRemoval(device, path, 'file')).toEqual(refused);
    });

    it('refuses a link to a library file', async () => {
      await symlink(library, join(device, 'song.opus'));
      expect(await checkDeviceRemoval(device, 'song.opus', 'file')).toEqual(refused);
    });

    it('refuses a file reached through a linked directory', async () => {
      await symlink(join(root, 'Music/Artist'), join(device, 'Artist'));

      expect(await checkDeviceRemoval(device, COPY, 'file')).toEqual(refused);
      expect(await checkDeviceRemoval(device, 'Artist', 'directory')).toEqual(refused);
    });

    it('reports a missing entry', async () => {
      expect(await checkDeviceRemoval(device, COPY, 'file')).toEqual({ status: 'missing' });
    });
  });

  describe('listDeviceFolder', () => {
    it('lists files, directories and links without following them', async () => {
      await openDeviceFolder(root, DEVICE);
      const library = await put(join(root, TRACK));
      await mkdir(join(device, 'Artist/Album'), { recursive: true });
      await link(library, join(device, COPY));
      await symlink(join(root, 'Music'), join(device, 'Linked'));
      await put(join(device, '.stfolder/marker'));
      await put(join(device, '.stversions/old.opus'));
      await put(join(device, 'Artist/.syncthing.01 Song.opus.tmp'));

      const { files, directories } = await listDeviceFolder(device);

      expect(directories.sort()).toEqual(['Artist', 'Artist/Album']);
      expect(files.map((entry) => entry.path).sort()).toEqual([COPY, 'Linked']);
      expect(files.find((entry) => entry.path === COPY)).toMatchObject({
        isFile: true,
        isSymlink: false,
        ino: lstatSync(library, { bigint: true }).ino,
      });
      expect(files.find((entry) => entry.path === 'Linked')).toMatchObject({
        isFile: false,
        isSymlink: true,
      });
    });
  });
});
