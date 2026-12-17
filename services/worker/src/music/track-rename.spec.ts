// Defends against the silent failures of renaming a filed track: moving a link or a file from
// another folder, overwriting a file that already holds the target name, changing the extension,
// escaping the library root, and losing a rename that finished just before a crash.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renameTrackFile } from './track-rename';

const OLD = 'Music/Beckett/Album/01 Old.flac';
const NEW = 'Music/Beckett/Album/01 New.flac';

let dir: string;
let root: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'track-rename-spec-'));
  root = join(dir, 'library');
  await mkdir(join(root, 'Music/Beckett/Album'), { recursive: true });
  await mkdir(join(root, 'Music/Beckett/Other'), { recursive: true });
  await writeFile(join(root, OLD), 'old bytes');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('renameTrackFile', () => {
  it('renames inside the folder and keeps the bytes', async () => {
    expect(await renameTrackFile(root, OLD, NEW)).toBe(NEW);
    expect(existsSync(join(root, OLD))).toBe(false);
    expect(await readFile(join(root, NEW), 'utf8')).toBe('old bytes');
  });

  it('refuses a symlink source', async () => {
    await rm(join(root, OLD));
    await writeFile(join(dir, 'real.flac'), 'x');
    await symlink(join(dir, 'real.flac'), join(root, OLD));
    expect(await renameTrackFile(root, OLD, NEW)).toBe(OLD);
    expect(existsSync(join(root, NEW))).toBe(false);
  });

  it('refuses a target in another folder', async () => {
    const other = 'Music/Beckett/Other/01 Old.flac';
    expect(await renameTrackFile(root, OLD, other)).toBe(OLD);
    expect(existsSync(join(root, OLD))).toBe(true);
    expect(existsSync(join(root, other))).toBe(false);
  });

  it('refuses a different extension', async () => {
    expect(await renameTrackFile(root, OLD, 'Music/Beckett/Album/01 New.mp3')).toBe(OLD);
    expect(existsSync(join(root, OLD))).toBe(true);
  });

  it('refuses a target that already exists and leaves both files alone', async () => {
    await writeFile(join(root, NEW), 'other bytes');
    expect(await renameTrackFile(root, OLD, NEW)).toBe(OLD);
    expect(await readFile(join(root, NEW), 'utf8')).toBe('other bytes');
    expect(await readFile(join(root, OLD), 'utf8')).toBe('old bytes');
  });

  it.each(['../outside.flac', '/etc/outside.flac', ''])('refuses the target %j', async (target) => {
    expect(await renameTrackFile(root, OLD, target)).toBe(OLD);
    expect(existsSync(join(root, OLD))).toBe(true);
  });

  it('refuses a source outside the root', async () => {
    await writeFile(join(dir, 'outside.flac'), 'x');
    expect(await renameTrackFile(root, '../outside.flac', '../moved.flac')).toBe('../outside.flac');
    expect(existsSync(join(dir, 'outside.flac'))).toBe(true);
  });

  it('refuses a folder that is a link leaving the root', async () => {
    await mkdir(join(dir, 'elsewhere'));
    await writeFile(join(dir, 'elsewhere/01 Old.flac'), 'x');
    await symlink(join(dir, 'elsewhere'), join(root, 'Music/Beckett/Linked'));
    const from = 'Music/Beckett/Linked/01 Old.flac';
    expect(await renameTrackFile(root, from, 'Music/Beckett/Linked/01 New.flac')).toBe(from);
    expect(existsSync(join(dir, 'elsewhere/01 Old.flac'))).toBe(true);
  });

  it('returns the target when the source is gone and the target exists (rename done before a crash)', async () => {
    await rm(join(root, OLD));
    await writeFile(join(root, NEW), 'old bytes');
    expect(await renameTrackFile(root, OLD, NEW)).toBe(NEW);
  });

  it('keeps the old path when both files are gone', async () => {
    await rm(join(root, OLD));
    expect(await renameTrackFile(root, OLD, NEW)).toBe(OLD);
  });
});
