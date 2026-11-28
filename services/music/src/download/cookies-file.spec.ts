// Defends against the YouTube cookies, a Google account session, outliving the download that needed
// them or being readable by anyone else. A file left behind after a failure, or written with the
// default umask, leaks the session with no error anywhere.

import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearCookiesDir, withCookiesFile } from './cookies-file';

describe('withCookiesFile', () => {
  let root: string;
  let dir: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'music-cookies-'));
    dir = join(root, 'perceptor-music');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('hands over a 0600 file holding the content, then removes it', async () => {
    let seen: string | null = null;
    await withCookiesFile('# Netscape HTTP Cookie File\n', async (path) => {
      seen = path;
      expect((await stat(path!)).mode & 0o777).toBe(0o600);
      expect(await readFile(path!, 'utf8')).toBe('# Netscape HTTP Cookie File\n');
    }, dir);
    expect(seen).not.toBeNull();
    expect(await readdir(dir)).toEqual([]);
  });

  it('removes the file when the download throws', async () => {
    await expect(
      withCookiesFile('cookies', async () => {
        throw new Error('yt-dlp failed');
      }, dir),
    ).rejects.toThrow('yt-dlp failed');
    expect(await readdir(dir)).toEqual([]);
  });

  it('writes nothing when there are no cookies', async () => {
    await withCookiesFile(null, async (path) => expect(path).toBeNull(), dir);
    await withCookiesFile('  ', async (path) => expect(path).toBeNull(), dir);
    await expect(readdir(dir)).rejects.toThrow();
  });

  it('clears whatever a crash left behind', async () => {
    await withCookiesFile('cookies', async () => {
      await clearCookiesDir(dir);
    }, dir);
    await expect(readdir(dir)).rejects.toThrow();
  });
});
