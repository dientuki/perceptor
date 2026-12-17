// Defends against the silent failures of an album folder rename: a folder copied instead of
// moved, files that change inode, an existing folder overwritten, a refusal reported as success,
// and a report sent for a retag that no longer exists. Runs on a real temp tree; only `rename`
// can be made to fail, to simulate a cross-device move.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  details: vi.fn(),
  finished: vi.fn(),
  failRename: null as NodeJS.ErrnoException | null,
  renameCalls: 0,
}));

vi.mock('../api/music-album-rename-reports', () => ({
  musicAlbumRename: (...a: unknown[]) => h.details(...a),
  musicAlbumRenamed: (...a: unknown[]) => h.finished(...a),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    rename: async (...args: Parameters<typeof real.rename>) => {
      h.renameCalls += 1;
      if (h.failRename) throw h.failRename;
      return real.rename(...args);
    },
  };
});

import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Job } from 'bullmq';
import { handleMusicAlbumRename } from './music-album-rename.job';
import type { MusicAlbumRenameJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';

const ID = 5;
const FROM = 'Avantasia/Moonglow';
const TO = 'Avantasia/Moonglow (Deluxe)';
const FILES = ['01 Ghost.opus', 'Disc 2/01 Raven.opus', 'cover.jpg'];

let base: string;
let root: string;

const job = (data: unknown) => ({ data }) as Job<MusicAlbumRenameJob>;
const inodes = (dir: string) => FILES.map((f) => statSync(join(root, dir, f)).ino);

beforeEach(async () => {
  h.details.mockReset();
  h.finished.mockReset().mockResolvedValue(true);
  h.failRename = null;
  h.renameCalls = 0;
  base = await realpath(await mkdtemp(join(tmpdir(), 'album-rename-')));
  root = join(base, 'Music');
  await mkdir(join(root, FROM, 'Disc 2'), { recursive: true });
  for (const f of FILES) await writeFile(join(root, FROM, f), f);
  h.details.mockResolvedValue({ retagId: ID, outputRoot: root, fromRelative: FROM, toRelative: TO });
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('handleMusicAlbumRename', () => {
  it('moves the directory with every file keeping its inode, and reports RENAMED', async () => {
    const before = inodes(FROM);
    await handleMusicAlbumRename(job({ retagId: ID }));

    expect(existsSync(join(root, FROM))).toBe(false);
    expect(readdirSync(join(root, TO)).sort()).toEqual(['01 Ghost.opus', 'Disc 2', 'cover.jpg']);
    expect(inodes(TO)).toEqual(before);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'RENAMED', null);
  });

  it('leaves both paths untouched and reports FAILED when the target exists', async () => {
    await mkdir(join(root, TO));
    await handleMusicAlbumRename(job({ retagId: ID }));

    expect(h.renameCalls).toBe(0);
    expect(readdirSync(join(root, TO))).toEqual([]);
    expect(readdirSync(join(root, FROM)).sort()).toEqual(['01 Ghost.opus', 'Disc 2', 'cover.jpg']);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'FAILED', 'error.music.rename_refused');
  });

  it('refuses a target outside the root without renaming', async () => {
    await mkdir(join(base, 'Outside'));
    h.details.mockResolvedValue({
      retagId: ID,
      outputRoot: root,
      fromRelative: FROM,
      toRelative: '../Outside/Moonglow',
    });
    await handleMusicAlbumRename(job({ retagId: ID }));

    expect(h.renameCalls).toBe(0);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'FAILED', 'error.music.rename_refused');
  });

  it('reports RENAMED when the source is gone and the target is already there', async () => {
    await handleMusicAlbumRename(job({ retagId: ID }));
    h.finished.mockClear();
    await handleMusicAlbumRename(job({ retagId: ID }));

    expect(h.renameCalls).toBe(1);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'RENAMED', null);
  });

  it('reports rename_failed on EXDEV and copies nothing', async () => {
    h.failRename = Object.assign(new Error('cross-device'), { code: 'EXDEV' });
    await handleMusicAlbumRename(job({ retagId: ID }));

    expect(h.renameCalls).toBe(1);
    expect(existsSync(join(root, TO))).toBe(false);
    expect(readdirSync(join(root, FROM)).sort()).toEqual(['01 Ghost.opus', 'Disc 2', 'cover.jpg']);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'FAILED', 'error.music.rename_failed');
  });

  it('reports nothing when the claim answers download_gone', async () => {
    h.details.mockRejectedValue(new KeyedError('error.music.download_gone', 'gone'));
    await handleMusicAlbumRename(job({ retagId: ID }));

    expect(h.renameCalls).toBe(0);
    expect(h.finished).not.toHaveBeenCalled();
    expect(existsSync(join(root, FROM))).toBe(true);
  });

  it('discards a malformed payload without calling api', async () => {
    await handleMusicAlbumRename(job({ retagId: 'x' }));
    expect(h.details).not.toHaveBeenCalled();
  });
});

// Spec 171, AC-11 REQ-4 REQ-5
describe('handleMusicAlbumRename in move mode', () => {
  const A = 'Music/Recopilaciones/Mixtape';
  const B = 'Music/Artist/Mixtape';
  let lib: string;

  beforeEach(async () => {
    lib = base;
    await rm(join(root, FROM), { recursive: true });
    await mkdir(join(lib, A, 'Disc 2'), { recursive: true });
    for (const f of FILES) await writeFile(join(lib, A, f), f);
    h.details.mockResolvedValue({
      retagId: ID,
      outputRoot: lib,
      fromRelative: A,
      toRelative: B,
      musicRelative: 'Music',
      moveParent: true,
    });
  });

  it('creates the missing parent, renames once, keeps inodes and the emptied parent', async () => {
    const before = FILES.map((f) => statSync(join(lib, A, f)).ino);
    await handleMusicAlbumRename(job({ retagId: ID }));

    expect(h.renameCalls).toBe(1);
    expect(existsSync(join(lib, A))).toBe(false);
    expect(FILES.map((f) => statSync(join(lib, B, f)).ino)).toEqual(before);
    expect(existsSync(join(lib, 'Music/Recopilaciones'))).toBe(true);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'RENAMED', null);
  });

  it('moves into an existing parent', async () => {
    await mkdir(join(lib, 'Music/Artist'));
    await handleMusicAlbumRename(job({ retagId: ID }));
    expect(existsSync(join(lib, B, 'cover.jpg'))).toBe(true);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'RENAMED', null);
  });

  it('refuses an occupied target without creating or renaming anything', async () => {
    await mkdir(join(lib, B), { recursive: true });
    await handleMusicAlbumRename(job({ retagId: ID }));
    expect(h.renameCalls).toBe(0);
    expect(existsSync(join(lib, A, 'cover.jpg'))).toBe(true);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'FAILED', 'error.music.rename_refused');
  });

  it('refuses a planted symbolic link parent and creates nothing outside', async () => {
    await mkdir(join(base, 'Elsewhere'));
    await symlink(join(base, 'Elsewhere'), join(lib, 'Music/Artist'));
    await handleMusicAlbumRename(job({ retagId: ID }));
    expect(h.renameCalls).toBe(0);
    expect(readdirSync(join(base, 'Elsewhere'))).toEqual([]);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'FAILED', 'error.music.rename_refused');
  });

  it('keeps the created parent and reports rename_failed when the rename fails', async () => {
    h.failRename = Object.assign(new Error('cross-device'), { code: 'EXDEV' });
    await handleMusicAlbumRename(job({ retagId: ID }));

    expect(existsSync(join(lib, 'Music/Artist'))).toBe(true);
    expect(existsSync(join(lib, A, 'cover.jpg'))).toBe(true);
    expect(existsSync(join(lib, B))).toBe(false);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'FAILED', 'error.music.rename_failed');
  });

  it('reports RENAMED on replay when the source is gone and the target is there', async () => {
    await handleMusicAlbumRename(job({ retagId: ID }));
    h.finished.mockClear();
    await handleMusicAlbumRename(job({ retagId: ID }));
    expect(h.renameCalls).toBe(1);
    expect(h.finished).toHaveBeenCalledExactlyOnceWith(ID, 'RENAMED', null);
  });
});
