import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findHeldFile } from './held-file';

// Defends Spec 128, REQ-10 NFR-8: deciding whether the destination folder
// already holds a track. A missed match silently files a duplicate beside a
// hand-kept file; a false match silently skips a track and marks it COMPLETED
// pointing at someone else's file. Both look like success everywhere. Runs
// against a real temporary directory.

describe('findHeldFile', () => {
  let root: string;
  let album: string;
  let final: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'held-file-'));
    album = join(root, 'Music', 'Metallica', 'S&M');
    await mkdir(album, { recursive: true });
    final = join(album, '2-09 Enter Sandman.opus');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('matches a file whose name starts with the prefix, case-insensitively, whatever the format', async () => {
    await writeFile(join(album, '2-09 enter sandman.MP3'), 'x');
    await expect(findHeldFile(root, final, ['2-09 '])).resolves.toBe(
      join('Music', 'Metallica', 'S&M', '2-09 enter sandman.MP3'),
    );
  });

  it('does not match a longer number that merely contains the prefix', async () => {
    await writeFile(join(album, '12-09 Enter Sandman.mp3'), 'x');
    await writeFile(join(album, '2-091 Something.mp3'), 'x');
    await expect(findHeldFile(root, final, ['2-09 '])).resolves.toBeNull();
  });

  it('matches whatever title follows the prefix', async () => {
    await writeFile(join(album, '09 - A Different Title.flac'), 'x');
    await expect(findHeldFile(root, final, ['09 - '])).resolves.toBe(
      join('Music', 'Metallica', 'S&M', '09 - A Different Title.flac'),
    );
  });

  it('accepts any of the given prefixes', async () => {
    await writeFile(join(album, '2-09 Enter Sandman.m4a'), 'x');
    await expect(findHeldFile(root, final, ['09 ', '2-09 '])).resolves.toBe(
      join('Music', 'Metallica', 'S&M', '2-09 Enter Sandman.m4a'),
    );
  });

  it('compares NFC and NFD spellings as equal', async () => {
    const prefix = '01 Canción';
    await writeFile(join(album, '01 Canción de amor.ogg'), 'x');
    await expect(findHeldFile(root, final, [prefix])).resolves.not.toBeNull();
  });

  it('ignores files that are not audio', async () => {
    await writeFile(join(album, '2-09 Enter Sandman.jpg'), 'x');
    await writeFile(join(album, '2-09 Enter Sandman.part.opus.tmp'), 'x');
    await writeFile(join(album, '2-09 Enter Sandman.lrc'), 'x');
    await expect(findHeldFile(root, final, ['2-09 '])).resolves.toBeNull();
  });

  it('never reads a leftover .part file from an interrupted filing as held', async () => {
    await writeFile(join(album, '2-09 Enter Sandman.part.opus'), 'half written');
    await expect(findHeldFile(root, final, ['2-09 '])).resolves.toBeNull();
  });

  it('ignores directories, including ones named like audio files', async () => {
    await mkdir(join(album, '2-09 Enter Sandman.mp3'));
    await expect(findHeldFile(root, final, ['2-09 '])).resolves.toBeNull();
  });

  it('ignores a symlink to a directory', async () => {
    const elsewhere = join(root, 'elsewhere');
    await mkdir(elsewhere);
    await symlink(elsewhere, join(album, '2-09 Enter Sandman.mp3'));
    await expect(findHeldFile(root, final, ['2-09 '])).resolves.toBeNull();
  });

  it('accepts a symlink to a regular audio file', async () => {
    const target = join(root, 'target.mp3');
    await writeFile(target, 'x');
    await symlink(target, join(album, '2-09 Enter Sandman.mp3'));
    await expect(findHeldFile(root, final, ['2-09 '])).resolves.toBe(
      join('Music', 'Metallica', 'S&M', '2-09 Enter Sandman.mp3'),
    );
  });

  it('reads a missing folder as not held', async () => {
    const missingFinal = join(root, 'Music', 'Daft Punk', 'Discovery', '01 One More Time.opus');
    await expect(findHeldFile(root, missingFinal, ['01 '])).resolves.toBeNull();
  });

  it('reads an empty prefix list, or only empty prefixes, as not held', async () => {
    await writeFile(join(album, '2-09 Enter Sandman.mp3'), 'x');
    await expect(findHeldFile(root, final, [])).resolves.toBeNull();
    await expect(findHeldFile(root, final, [''])).resolves.toBeNull();
  });
});
