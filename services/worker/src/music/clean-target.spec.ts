// Defends against deleting a file Perceptor never filed: a `..` segment or a symbolic link in
// the library turns an unlink of one track into the removal of somebody else's file, with no
// error anywhere and no way to undo it. Runs on a real temp tree, since links are the point.

import { existsSync, lstatSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCleanTarget } from './clean-target';

const ALBUM = 'Artist/Album';
const TRACK = 'Artist/Album/01 Song.opus';

describe('checkCleanTarget', () => {
  let base: string;
  let root: string;
  let outside: string;

  const put = async (path: string) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, 'audio');
    return path;
  };

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'clean-target-')));
    root = join(base, 'library');
    outside = join(base, 'outside');
    await mkdir(join(root, ALBUM), { recursive: true });
    await mkdir(outside);
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it('accepts a filed file', async () => {
    const file = await put(join(root, TRACK));
    expect(await checkCleanTarget(root, ALBUM, TRACK)).toEqual({ status: 'ok', path: file });
  });

  it('accepts a file in a disc sub-folder', async () => {
    const relative = `${ALBUM}/Disc 2/01 Song.opus`;
    const file = await put(join(root, relative));
    expect(await checkCleanTarget(root, ALBUM, relative)).toEqual({ status: 'ok', path: file });
  });

  it('refuses a `..` that reaches a sibling album', async () => {
    const sibling = await put(join(root, 'Artist/Other/01 Song.opus'));
    const result = await checkCleanTarget(root, ALBUM, `${ALBUM}/../Other/01 Song.opus`);
    expect(result).toEqual({ status: 'refused' });
    expect(existsSync(sibling)).toBe(true);
  });

  it.each([
    ['outside the library', () => join(outside, 'keep.opus')],
    ['inside the album', () => join(root, ALBUM, 'keep.opus')],
  ])('refuses a file that is a link to a file %s', async (_, targetPath) => {
    const target = await put(targetPath());
    const link = join(root, TRACK);
    await symlink(target, link);

    expect(await checkCleanTarget(root, ALBUM, TRACK)).toEqual({ status: 'refused' });
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(existsSync(target)).toBe(true);
  });

  it('refuses when a parent of the album folder links outside the library', async () => {
    const target = await put(join(outside, 'Album/01 Song.opus'));
    await symlink(outside, join(root, 'Linked'));

    const result = await checkCleanTarget(root, 'Linked/Album', 'Linked/Album/01 Song.opus');
    expect(result).toEqual({ status: 'refused' });
    expect(existsSync(target)).toBe(true);
  });

  it('refuses a linked disc sub-folder that leaves the album', async () => {
    const target = await put(join(outside, '01 Song.opus'));
    await symlink(outside, join(root, ALBUM, 'Disc 2'));

    const result = await checkCleanTarget(root, ALBUM, `${ALBUM}/Disc 2/01 Song.opus`);
    expect(result).toEqual({ status: 'refused' });
    expect(existsSync(target)).toBe(true);
  });

  it.each([
    ['outside the library', () => join(outside, 'Elsewhere')],
    ['elsewhere in the library', () => join(root, 'Artist/Other')],
  ])('refuses an album folder that is a link to a folder %s', async (_, targetDir) => {
    const target = await put(join(targetDir(), '01 Song.opus'));
    const link = join(root, 'Artist/Link');
    await symlink(targetDir(), link);

    for (const albumFolder of ['Artist/Link', 'Artist/Link/']) {
      const result = await checkCleanTarget(root, albumFolder, 'Artist/Link/01 Song.opus');
      expect(result).toEqual({ status: 'refused' });
    }
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(existsSync(target)).toBe(true);
  });

  it('refuses a directory', async () => {
    await mkdir(join(root, TRACK));
    expect(await checkCleanTarget(root, ALBUM, TRACK)).toEqual({ status: 'refused' });
    expect(lstatSync(join(root, TRACK)).isDirectory()).toBe(true);
  });

  it('reports a missing file', async () => {
    expect(await checkCleanTarget(root, ALBUM, TRACK)).toEqual({ status: 'missing' });
  });

  it('reports a missing disc sub-folder inside an existing album folder', async () => {
    const result = await checkCleanTarget(root, ALBUM, `${ALBUM}/Disc 2/01 Song.opus`);
    expect(result).toEqual({ status: 'missing' });
  });

  it('refuses a missing album folder', async () => {
    const result = await checkCleanTarget(root, 'Artist/Gone', 'Artist/Gone/01 Song.opus');
    expect(result).toEqual({ status: 'refused' });
  });

  it('refuses an empty library root, as an unmounted mount point looks', async () => {
    await rm(join(root, 'Artist'), { recursive: true });
    expect(await checkCleanTarget(root, ALBUM, TRACK)).toEqual({ status: 'refused' });
  });

  it('refuses an album folder that is a file', async () => {
    await put(join(root, 'Artist/File'));
    const result = await checkCleanTarget(root, 'Artist/File', 'Artist/File/01 Song.opus');
    expect(result).toEqual({ status: 'refused' });
  });

  // An unmounted library must not read as "already deleted": api would mark the track MISSING.
  it.each([
    ['does not exist', () => join(base, 'unmounted')],
    ['is a dangling link', () => join(base, 'dangling')],
    ['is not a directory', () => join(outside, 'file')],
  ])('refuses, never reports missing, when the output root %s', async (_, outputRoot) => {
    await symlink(join(base, 'nowhere'), join(base, 'dangling'));
    await put(join(outside, 'file'));
    expect(await checkCleanTarget(outputRoot(), ALBUM, TRACK)).toEqual({ status: 'refused' });
  });

  it('refuses a relative path equal to the album folder', async () => {
    expect(await checkCleanTarget(root, ALBUM, ALBUM)).toEqual({ status: 'refused' });
    expect(existsSync(join(root, ALBUM))).toBe(true);
  });

  it.each([
    ['a relative output root', 'library', ALBUM, TRACK],
    ['an empty album folder', null, '', TRACK],
    ['an empty relative path', null, ALBUM, ''],
    ['an album folder that is the root', null, '.', TRACK],
    ['an album folder above the root', null, '..', TRACK],
    ['an absolute relative path', null, ALBUM, '/etc/hostname'],
    ['an absolute album folder', null, '/etc', 'etc/hostname'],
  ])('refuses %s', async (_, outputRoot, albumFolder, relativePath) => {
    await put(join(root, TRACK));
    const result = await checkCleanTarget(outputRoot ?? root, albumFolder, relativePath);
    expect(result).toEqual({ status: 'refused' });
  });
});
