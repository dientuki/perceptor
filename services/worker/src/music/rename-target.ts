import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { isInsideRoot } from '../paths/is-inside-root';

export type RenameTarget =
  | { status: 'ok'; from: string; to: string }
  | { status: 'done' }
  | { status: 'refused' };

const refused: RenameTarget = { status: 'refused' };

const isStrictlyInside = (root: string, candidate: string): boolean =>
  resolve(root) !== resolve(candidate) && isInsideRoot(root, candidate);

const lstatOrNull = async (path: string) => {
  try {
    return await lstat(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
};

// Spec 144, REQ-19 NFR-8
export async function checkRenameTarget(
  outputRoot: string,
  fromRelative: string,
  toRelative: string,
): Promise<RenameTarget> {
  if (!isAbsolute(outputRoot)) return refused;
  if (!fromRelative || !toRelative || isAbsolute(fromRelative) || isAbsolute(toRelative)) {
    return refused;
  }

  const fromAbs = resolve(outputRoot, fromRelative);
  const toAbs = resolve(outputRoot, toRelative);
  if (!isStrictlyInside(outputRoot, fromAbs) || !isStrictlyInside(outputRoot, toAbs)) {
    return refused;
  }
  if (dirname(fromAbs) !== dirname(toAbs)) return refused;

  try {
    const realRoot = await realpath(outputRoot);
    const realParent = await realpath(dirname(fromAbs));
    if (!isInsideRoot(realRoot, realParent)) return refused;

    const from = join(realParent, basename(fromAbs));
    const to = join(realParent, basename(toAbs));

    const source = await lstatOrNull(from);
    const target = await lstatOrNull(to);

    if (!source) {
      return target && target.isDirectory() && !target.isSymbolicLink()
        ? { status: 'done' }
        : refused;
    }
    if (source.isSymbolicLink() || !source.isDirectory()) return refused;

    if (target && !(target.dev === source.dev && target.ino === source.ino)) return refused;
    return { status: 'ok', from, to };
  } catch {
    return refused;
  }
}
