// Defends against a folder rename that lands somewhere it must not: over an existing folder or
// file, through a symbolic link, outside the library root, or across parents. Runs on a real
// temp tree; nothing in fs is mocked.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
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
