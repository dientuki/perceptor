import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { isInsideRoot } from '../paths/is-inside-root';

export type CleanTarget =
  | { status: 'ok'; path: string }
  | { status: 'missing' }
  | { status: 'refused' };

const refused: CleanTarget = { status: 'refused' };

const isStrictlyInside = (root: string, candidate: string): boolean =>
  resolve(root) !== resolve(candidate) && isInsideRoot(root, candidate);

// Spec 146, REQ-3
export async function checkCleanTarget(
  outputRoot: string,
  albumFolder: string,
  relativePath: string,
): Promise<CleanTarget> {
  if (!isAbsolute(outputRoot)) return refused;
  if (!albumFolder || !relativePath || isAbsolute(albumFolder) || isAbsolute(relativePath)) {
    return refused;
  }

  const albumDir = resolve(outputRoot, albumFolder);
  const file = resolve(outputRoot, relativePath);
  if (!isStrictlyInside(outputRoot, albumDir) || !isStrictlyInside(albumDir, file)) return refused;

  // Spec 146, NFR-2
  let realAlbum: string;
  try {
    const realRoot = await realpath(outputRoot);
    const albumStats = await lstat(albumDir);
    if (!albumStats.isDirectory()) return refused;
    realAlbum = await realpath(albumDir);
    if (!isStrictlyInside(realRoot, realAlbum)) return refused;
  } catch {
    return refused;
  }

  try {
    const realParent = await realpath(dirname(file));
    if (!isInsideRoot(realAlbum, realParent)) return refused;

    const target = join(realParent, basename(file));
    return (await lstat(target)).isFile() ? { status: 'ok', path: target } : refused;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? { status: 'missing' } : refused;
  }
}
