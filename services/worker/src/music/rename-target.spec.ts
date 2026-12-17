// Defends against a folder rename that lands somewhere it must not: over an existing folder or
// file, through a symbolic link, outside the library root, or across parents. Runs on a real
// temp tree; nothing in fs is mocked.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkRenameTarget } from './rename-target';

const FROM = 'Avantasia/Moonglow';
const TO = 'Avantasia/Moonglow (Deluxe)';

let base: string;
let root: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'rename-target-')));
  root = join(base, 'Music');
  await mkdir(join(root, FROM), { recursive: true });
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('checkRenameTarget', () => {
  it('accepts a plain sibling rename', async () => {
    expect(await checkRenameTarget(root, FROM, TO)).toEqual({
      status: 'ok',
      from: join(root, FROM),
      to: join(root, TO),
    });
  });

  it('refuses an existing target directory', async () => {
    await mkdir(join(root, TO));
    expect((await checkRenameTarget(root, FROM, TO)).status).toBe('refused');
  });

  it('refuses an existing target file', async () => {
    await writeFile(join(root, TO), 'x');
    expect((await checkRenameTarget(root, FROM, TO)).status).toBe('refused');
  });

  it('accepts a target that is the same directory (case-only rename)', async () => {
    const result = await checkRenameTarget(root, FROM, FROM);
    expect(result.status).toBe('ok');
  });

  it('refuses a source that is a link to a directory inside the root', async () => {
    await mkdir(join(root, 'Avantasia/Real'));
    await symlink(join(root, 'Avantasia/Real'), join(root, 'Avantasia/Linked'));
    expect((await checkRenameTarget(root, 'Avantasia/Linked', TO)).status).toBe('refused');
  });

  it('refuses a source that is a link to a directory outside the root', async () => {
    await mkdir(join(base, 'Elsewhere'));
    await symlink(join(base, 'Elsewhere'), join(root, 'Avantasia/Linked'));
    expect((await checkRenameTarget(root, 'Avantasia/Linked', TO)).status).toBe('refused');
  });

  it('refuses a parent that is a link leaving the root', async () => {
    await mkdir(join(base, 'Elsewhere/Moonglow'), { recursive: true });
    await symlink(join(base, 'Elsewhere'), join(root, 'Escape'));
    expect((await checkRenameTarget(root, 'Escape/Moonglow', 'Escape/Other')).status).toBe(
      'refused',
    );
  });

  it('refuses a source that is a regular file', async () => {
    await writeFile(join(root, 'Avantasia/File'), 'x');
    expect((await checkRenameTarget(root, 'Avantasia/File', TO)).status).toBe('refused');
  });

  it('refuses paths that climb out of the root', async () => {
    await mkdir(join(base, 'Outside'));
    expect((await checkRenameTarget(root, '../Outside', '../Renamed')).status).toBe('refused');
    expect((await checkRenameTarget(root, FROM, '../Avantasia2')).status).toBe('refused');
  });

  it('refuses different parents', async () => {
    expect((await checkRenameTarget(root, FROM, 'Other/Moonglow')).status).toBe('refused');
  });

  it('refuses absolute or empty relative paths and a relative root', async () => {
    expect((await checkRenameTarget(root, join(root, FROM), TO)).status).toBe('refused');
    expect((await checkRenameTarget(root, FROM, join(root, TO))).status).toBe('refused');
    expect((await checkRenameTarget(root, '', TO)).status).toBe('refused');
    expect((await checkRenameTarget(root, FROM, '')).status).toBe('refused');
    expect((await checkRenameTarget('Music', FROM, TO)).status).toBe('refused');
  });

  it('refuses the root itself as a path', async () => {
    expect((await checkRenameTarget(root, '.', TO)).status).toBe('refused');
  });

  it('reports done when the source is gone and the target is a directory', async () => {
    await mkdir(join(root, TO));
    await rm(join(root, FROM), { recursive: true });
    expect(await checkRenameTarget(root, FROM, TO)).toEqual({ status: 'done' });
  });

  it('refuses when both are gone', async () => {
    await rm(join(root, FROM), { recursive: true });
    expect((await checkRenameTarget(root, FROM, TO)).status).toBe('refused');
  });

  it('refuses when the source is gone and the target is a link or a file', async () => {
    await rm(join(root, FROM), { recursive: true });
    await writeFile(join(root, TO), 'x');
    expect((await checkRenameTarget(root, FROM, TO)).status).toBe('refused');
    await rm(join(root, TO));
    await mkdir(join(base, 'Elsewhere'));
    await symlink(join(base, 'Elsewhere'), join(root, TO));
    expect((await checkRenameTarget(root, FROM, TO)).status).toBe('refused');
  });
});

// Spec 171, AC-11 NFR-5
describe('checkRenameTarget in move mode', () => {
  const MUSIC = 'Music';
  const A = 'Music/Recopilaciones/Mixtape';
  const B = 'Music/Artist/Mixtape';
  const move = { musicRelative: MUSIC };
  let lib: string;

  beforeEach(async () => {
    lib = base;
    await mkdir(join(lib, A), { recursive: true });
  });

  it('accepts a move into a missing parent and asks for it to be created', async () => {
    const real = join(lib, 'Music');
    expect(await checkRenameTarget(lib, A, B, move)).toEqual({
      status: 'ok',
      from: join(real, 'Recopilaciones/Mixtape'),
      to: join(real, 'Artist/Mixtape'),
      createParent: join(real, 'Artist'),
    });
  });

  it('accepts a move into an existing parent without creating it', async () => {
    await mkdir(join(lib, 'Music/Artist'));
    const result = await checkRenameTarget(lib, A, B, move);
    expect(result).toEqual({
      status: 'ok',
      from: join(lib, A),
      to: join(lib, B),
    });
  });

  it('refuses a parent change without move mode', async () => {
    expect((await checkRenameTarget(lib, A, B)).status).toBe('refused');
  });

  it('refuses an existing target', async () => {
    await mkdir(join(lib, B), { recursive: true });
    expect((await checkRenameTarget(lib, A, B, move)).status).toBe('refused');
  });

  it('refuses a source that is a symbolic link', async () => {
    await mkdir(join(base, 'Elsewhere'));
    await rm(join(lib, A), { recursive: true });
    await symlink(join(base, 'Elsewhere'), join(lib, A));
    expect((await checkRenameTarget(lib, A, B, move)).status).toBe('refused');
  });

  it('refuses a target parent that is a planted symbolic link outside the music folder', async () => {
    await mkdir(join(base, 'Elsewhere'));
    await symlink(join(base, 'Elsewhere'), join(lib, 'Music/Artist'));
    expect((await checkRenameTarget(lib, A, B, move)).status).toBe('refused');
  });

  it('refuses a source parent that is a symbolic link', async () => {
    await mkdir(join(base, 'Elsewhere/Mixtape'), { recursive: true });
    await rm(join(lib, 'Music/Recopilaciones'), { recursive: true });
    await symlink(join(base, 'Elsewhere'), join(lib, 'Music/Recopilaciones'));
    expect((await checkRenameTarget(lib, A, B, move)).status).toBe('refused');
  });

  it('refuses a target parent nested two levels down', async () => {
    expect((await checkRenameTarget(lib, A, 'Music/Artist/Deep/Mixtape', move)).status).toBe(
      'refused',
    );
  });

  it('refuses a source parent nested two levels down', async () => {
    await mkdir(join(lib, 'Music/Recopilaciones/Deep/Mixtape'), { recursive: true });
    expect(
      (await checkRenameTarget(lib, 'Music/Recopilaciones/Deep/Mixtape', B, move)).status,
    ).toBe('refused');
  });

  it('refuses a target directly in the music folder', async () => {
    expect((await checkRenameTarget(lib, A, 'Music/Mixtape', move)).status).toBe('refused');
  });

  it('refuses a changed last segment', async () => {
    expect((await checkRenameTarget(lib, A, 'Music/Artist/Other', move)).status).toBe('refused');
  });

  it('refuses a musicRelative outside outputRoot', async () => {
    expect((await checkRenameTarget(lib, A, B, { musicRelative: '../Music' })).status).toBe(
      'refused',
    );
    expect((await checkRenameTarget(lib, A, B, { musicRelative: join(lib, 'Music') })).status).toBe(
      'refused',
    );
  });

  it('refuses a musicRelative that is a symbolic link', async () => {
    await rename(join(lib, 'Music'), join(lib, 'RealMusic'));
    await symlink(join(lib, 'RealMusic'), join(lib, 'Music'));
    expect((await checkRenameTarget(lib, A, B, move)).status).toBe('refused');
  });

  it('refuses a musicRelative that does not match the paths', async () => {
    expect((await checkRenameTarget(lib, A, B, { musicRelative: 'Other' })).status).toBe('refused');
  });

  it('reports done when the source is gone and the target directory is present', async () => {
    await mkdir(join(lib, B), { recursive: true });
    await rm(join(lib, A), { recursive: true });
    expect(await checkRenameTarget(lib, A, B, move)).toEqual({ status: 'done' });
  });

  it('refuses when the source is gone and the target is absent', async () => {
    await rm(join(lib, A), { recursive: true });
    expect((await checkRenameTarget(lib, A, B, move)).status).toBe('refused');
  });
});
