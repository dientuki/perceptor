import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isInsideRoot } from '../paths/is-inside-root';

export type RenameTarget =
  | { status: 'ok'; from: string; to: string; createParent?: string }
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

export interface MoveMode {
  musicRelative: string;
}

const isRealDirectory = (stat: Awaited<ReturnType<typeof lstatOrNull>>): boolean =>
  !!stat && stat.isDirectory() && !stat.isSymbolicLink();

// Spec 171, NFR-2 REQ-4 REQ-5
async function checkMove(
  outputRoot: string,
  fromAbs: string,
  toAbs: string,
  musicRelative: string,
): Promise<RenameTarget> {
  if (!musicRelative || isAbsolute(musicRelative)) return refused;
  const musicAbs = resolve(outputRoot, musicRelative);
  if (!isStrictlyInside(outputRoot, musicAbs)) return refused;

  const fromParent = dirname(fromAbs);
  const toParent = dirname(toAbs);
  if (dirname(fromParent) !== musicAbs || dirname(toParent) !== musicAbs) return refused;
  if (fromParent === toParent) return refused;
  const name = basename(fromAbs);
  if (basename(toAbs) !== name) return refused;

  try {
    const realRoot = await realpath(outputRoot);
    const realMusic = await realpath(musicAbs);
    if (realMusic !== join(realRoot, relative(outputRoot, musicAbs))) return refused;
    if (!isRealDirectory(await lstatOrNull(realMusic))) return refused;

    const fromSegment = basename(fromParent);
    const toSegment = basename(toParent);
    const realFromParent = join(realMusic, fromSegment);
    const realToParent = join(realMusic, toSegment);

    const fromParentStat = await lstatOrNull(realFromParent);
    const source = isRealDirectory(fromParentStat)
      ? await lstatOrNull(join(realFromParent, name))
      : null;
    if (fromParentStat && !isRealDirectory(fromParentStat)) return refused;
    if (fromParentStat && (await realpath(realFromParent)) !== realFromParent) return refused;

    const toParentStat = await lstatOrNull(realToParent);
    if (toParentStat) {
      if (!isRealDirectory(toParentStat)) return refused;
      if ((await realpath(realToParent)) !== realToParent) return refused;
    }
    const target = toParentStat ? await lstatOrNull(join(realToParent, name)) : null;

    if (!source) {
      return isRealDirectory(target) ? { status: 'done' } : refused;
    }
    if (source.isSymbolicLink() || !source.isDirectory()) return refused;
    if (target) return refused;

    return {
      status: 'ok',
      from: join(realFromParent, name),
      to: join(realToParent, name),
      ...(toParentStat ? {} : { createParent: realToParent }),
    };
  } catch {
    return refused;
  }
}

// Spec 144, REQ-19 NFR-8
export async function checkRenameTarget(
  outputRoot: string,
  fromRelative: string,
  toRelative: string,
  move?: MoveMode,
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
  if (move) return checkMove(outputRoot, fromAbs, toAbs, move.musicRelative);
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
