import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type PlaceFs, placeWithoutReplace } from './place-without-replace';

const NEW_BYTES = Buffer.from('new tagged track');
const LIBRARY_BYTES = Buffer.from('hand-kept library file, must survive');

function errno(code: string): NodeJS.ErrnoException {
  const err = new Error(code) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

function refusingLinks(code: string): PlaceFs {
  return {
    link: async () => {
      throw errno(code);
    },
    lstat: nodeFs.lstat,
    rename: nodeFs.rename,
    rm: nodeFs.rm,
  };
}

// Defends Spec 128, REQ-10 NFR-2 NFR-8: placing a tagged track must never
// replace a file already in the library. A rename-over (or a fallback that
// forgets to check) silently overwrites a hand-kept library file with no error
// anywhere, and a `.part` left behind is a stray file in the library. Runs
// against a real temporary directory, not a mocked filesystem.

describe('placeWithoutReplace', () => {
  let dir: string;
  let part: string;
  let final: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'place-without-replace-'));
    part = join(dir, '2-09 Enter Sandman.part.opus');
    final = join(dir, '2-09 Enter Sandman.opus');
    await writeFile(part, NEW_BYTES);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('places the part at the final name and removes the part', async () => {
    await expect(placeWithoutReplace(part, final)).resolves.toBe('placed');
    expect(await readFile(final)).toEqual(NEW_BYTES);
    expect(await readdir(dir)).toEqual(['2-09 Enter Sandman.opus']);
  });

  it('leaves an existing final file byte-identical, returns exists and removes the part', async () => {
    await writeFile(final, LIBRARY_BYTES);
    await expect(placeWithoutReplace(part, final)).resolves.toBe('exists');
    expect(await readFile(final)).toEqual(LIBRARY_BYTES);
    expect(await readdir(dir)).toEqual(['2-09 Enter Sandman.opus']);
  });

  it('treats an existing symlink at the final name as existing and never follows it', async () => {
    const target = join(dir, 'target.opus');
    await writeFile(target, LIBRARY_BYTES);
    await nodeFs.symlink(target, final);
    await expect(placeWithoutReplace(part, final)).resolves.toBe('exists');
    expect(await readFile(target)).toEqual(LIBRARY_BYTES);
    expect((await readdir(dir)).sort()).toEqual(['2-09 Enter Sandman.opus', 'target.opus']);
  });

  for (const code of ['EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP']) {
    it(`falls back to rename when link fails with ${code} and the final name is free`, async () => {
      await expect(placeWithoutReplace(part, final, refusingLinks(code))).resolves.toBe('placed');
      expect(await readFile(final)).toEqual(NEW_BYTES);
      expect(await readdir(dir)).toEqual(['2-09 Enter Sandman.opus']);
    });

    it(`still refuses an existing final file in the ${code} fallback`, async () => {
      await writeFile(final, LIBRARY_BYTES);
      await expect(placeWithoutReplace(part, final, refusingLinks(code))).resolves.toBe('exists');
      expect(await readFile(final)).toEqual(LIBRARY_BYTES);
      expect(await readdir(dir)).toEqual(['2-09 Enter Sandman.opus']);
    });
  }

  it('rethrows any other link error and still removes the part', async () => {
    await expect(placeWithoutReplace(part, final, refusingLinks('EACCES'))).rejects.toMatchObject({
      code: 'EACCES',
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it('rethrows when the destination folder is missing and still removes the part', async () => {
    const missing = join(dir, 'missing', '2-09 Enter Sandman.opus');
    await expect(placeWithoutReplace(part, missing)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readdir(dir)).toEqual([]);
  });
});
