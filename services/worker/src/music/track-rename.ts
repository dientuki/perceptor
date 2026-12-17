import { lstat, realpath, rename } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { isInsideRoot } from '../paths/is-inside-root';

const LOG = '[track-rename]';

const lstatOrNull = async (path: string) => {
  try {
    return await lstat(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
};

const isStrictlyInside = (root: string, candidate: string): boolean =>
  resolve(root) !== resolve(candidate) && isInsideRoot(root, candidate);

// Spec 173, REQ-11 NFR-2b
export async function renameTrackFile(
  outputRoot: string,
  relativePath: string,
  renameTo: string,
): Promise<string> {
  const refuse = (why: string): string => {
    console.warn(`${LOG} keeping ${relativePath}: ${why}`);
    return relativePath;
  };

  if (!isAbsolute(outputRoot)) return refuse('outputRoot is not absolute');
  if (!relativePath || !renameTo || isAbsolute(relativePath) || isAbsolute(renameTo)) {
    return refuse('a path is empty or absolute');
  }
  if (relativePath === renameTo) return relativePath;

  const fromAbs = resolve(outputRoot, relativePath);
  const toAbs = resolve(outputRoot, renameTo);
  if (!isStrictlyInside(outputRoot, fromAbs) || !isStrictlyInside(outputRoot, toAbs)) {
    return refuse('a path is outside the library root');
  }
  if (dirname(fromAbs) !== dirname(toAbs)) return refuse('the target is in another folder');
  if (extname(fromAbs) !== extname(toAbs)) return refuse('the extension differs');

  try {
    const realRoot = await realpath(outputRoot);
    const realParent = await realpath(dirname(fromAbs));
    if (!isInsideRoot(realRoot, realParent)) return refuse('the folder resolves outside the root');

    const from = join(realParent, basename(fromAbs));
    const to = join(realParent, basename(toAbs));
    const source = await lstatOrNull(from);
    const target = await lstatOrNull(to);

    if (!source) {
      if (target && target.isFile() && !target.isSymbolicLink()) return renameTo;
      return refuse('the source file is missing');
    }
    if (source.isSymbolicLink() || !source.isFile()) return refuse('the source is not a regular file');
    if (target) return refuse('the target already exists');

    await rename(from, to);
    return renameTo;
  } catch (err) {
    console.error(`${LOG} rename of ${relativePath} failed, keeping the name:`, err);
    return relativePath;
  }
}
