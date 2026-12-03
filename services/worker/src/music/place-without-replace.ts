import { link, lstat, rename, rm } from 'node:fs/promises';

export type PlaceResult = 'placed' | 'exists';

export interface PlaceFs {
  link: (existingPath: string, newPath: string) => Promise<void>;
  lstat: (path: string) => Promise<unknown>;
  rename: (oldPath: string, newPath: string) => Promise<void>;
  rm: (path: string, options: { force: true }) => Promise<void>;
}

const NODE_FS: PlaceFs = { link, lstat, rename, rm };

const NO_HARD_LINK_CODES: ReadonlySet<string> = new Set(['EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP']);

let fallbackLogged = false;

function codeOf(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | null)?.code;
}

async function exists(fs: PlaceFs, path: string): Promise<boolean> {
  try {
    await fs.lstat(path);
    return true;
  } catch (err) {
    if (codeOf(err) === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

async function placeWithFallback(fs: PlaceFs, partPath: string, finalPath: string): Promise<PlaceResult> {
  if (!fallbackLogged) {
    fallbackLogged = true;
    console.warn('[music-file] hard links refused by this filesystem, placing with lstat + rename');
  }
  if (await exists(fs, finalPath)) {
    return 'exists';
  }
  await fs.rename(partPath, finalPath);
  return 'placed';
}

// Spec 128, REQ-10 NFR-2
export async function placeWithoutReplace(
  partPath: string,
  finalPath: string,
  fs: PlaceFs = NODE_FS,
): Promise<PlaceResult> {
  try {
    let result: PlaceResult;
    try {
      await fs.link(partPath, finalPath);
      result = 'placed';
    } catch (err) {
      const code = codeOf(err);
      if (code === 'EEXIST') {
        result = 'exists';
      } else if (code !== undefined && NO_HARD_LINK_CODES.has(code)) {
        result = await placeWithFallback(fs, partPath, finalPath);
      } else {
        throw err;
      }
    }
    return result;
  } finally {
    await fs.rm(partPath, { force: true });
  }
}
