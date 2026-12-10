import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isInsideRoot } from '../paths/is-inside-root';
import type { DeviceListing } from './device-plan';

export type DeviceSource =
  | { status: 'ok'; path: string; dev: bigint; ino: bigint }
  | { status: 'missing' }
  | { status: 'refused' };

export type DeviceRemoval =
  | { status: 'ok'; path: string }
  | { status: 'missing' }
  | { status: 'refused' };

export const DEVICE_MARKER = '.stfolder';

const SYNCTHING_ROOT_DIRS = new Set([DEVICE_MARKER, '.stversions']);
const SYNCTHING_PREFIX = '.syncthing.';

const isStrictlyInside = (root: string, candidate: string): boolean =>
  resolve(root) !== resolve(candidate) && isInsideRoot(root, candidate);

const errorCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException).code;

const isGone = (err: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(errorCode(err) ?? '');

function segmentsInside(root: string, relativePath: string): string[] | null {
  if (!relativePath || isAbsolute(relativePath)) return null;

  const path = resolve(root, relativePath);
  return isStrictlyInside(root, path) ? relative(root, path).split(sep) : null;
}

// Creates one component at a time: a recursive mkdir would write through a linked component
// before anything could check it.
async function ensureDirectories(base: string, segments: string[]): Promise<string | null> {
  let current = base;
  for (const segment of segments) {
    current = join(current, segment);
    try {
      await mkdir(current);
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') throw err;
    }
    if (!(await lstat(current)).isDirectory()) return null;
  }
  return current;
}

// Spec 156, NFR-1
async function markAsDeviceFolder(deviceDir: string): Promise<string | null> {
  const names = await readdir(deviceDir);
  if (names.length > 0 && !names.includes(DEVICE_MARKER)) return null;

  return (await ensureDirectories(deviceDir, [DEVICE_MARKER])) ? deviceDir : null;
}

/**
 * Returns the real path of one device folder, creating it and its marker, or null when it is not a
 * plain directory chain strictly inside the output root, or already holds entries without the
 * marker, in which case nothing in it is touched. Filesystem errors while creating it throw.
 */
// Spec 156, NFR-1
export async function openDeviceFolder(
  outputRoot: string,
  deviceFolder: string,
): Promise<string | null> {
  if (!isAbsolute(outputRoot)) return null;
  const segments = segmentsInside(resolve(outputRoot), deviceFolder);
  if (!segments) return null;

  let realRoot: string;
  try {
    realRoot = await realpath(outputRoot);
  } catch {
    return null;
  }
  const deviceDir = await ensureDirectories(realRoot, segments);
  return deviceDir ? markAsDeviceFolder(deviceDir) : null;
}

/**
 * A link source must be a regular file inside the output root and outside the device folder.
 * `deviceDir` is the value `openDeviceFolder` returned.
 */
// Spec 156, REQ-6 NFR-1
export async function checkDeviceSource(
  outputRoot: string,
  deviceDir: string,
  libraryPath: string,
): Promise<DeviceSource> {
  if (!isAbsolute(outputRoot) || !segmentsInside(resolve(outputRoot), libraryPath)) {
    return { status: 'refused' };
  }
  const file = resolve(outputRoot, libraryPath);

  let realRoot: string;
  try {
    realRoot = await realpath(outputRoot);
  } catch {
    return { status: 'refused' };
  }

  try {
    const realParent = await realpath(dirname(file));
    if (!isInsideRoot(realRoot, realParent) || isInsideRoot(deviceDir, realParent)) {
      return { status: 'refused' };
    }

    const path = join(realParent, basename(file));
    const stats = await lstat(path, { bigint: true });
    return stats.isFile()
      ? { status: 'ok', path, dev: stats.dev, ino: stats.ino }
      : { status: 'refused' };
  } catch (err) {
    return { status: isGone(err) ? 'missing' : 'refused' };
  }
}

/**
 * Returns the absolute path to write at, creating its parent directories, or null when the path
 * leaves the device folder, crosses a link, or is occupied by anything but a regular file.
 * Filesystem errors while creating a parent throw.
 */
// Spec 156, NFR-1
export async function checkDeviceTarget(
  deviceDir: string,
  relativePath: string,
): Promise<string | null> {
  const segments = segmentsInside(deviceDir, relativePath);
  if (!segments) return null;

  const parent = await ensureDirectories(deviceDir, segments.slice(0, -1));
  if (!parent) return null;

  const target = join(parent, segments[segments.length - 1]);
  try {
    return (await lstat(target)).isFile() ? target : null;
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return target;
    throw err;
  }
}

/**
 * The only way to obtain a path to unlink or rmdir: it stays inside the device folder, crosses no
 * link, and the entry itself is exactly the kind asked for.
 */
// Spec 156, NFR-1 AC-13
export async function checkDeviceRemoval(
  deviceDir: string,
  relativePath: string,
  kind: 'file' | 'directory',
): Promise<DeviceRemoval> {
  const segments = segmentsInside(deviceDir, relativePath);
  if (!segments) return { status: 'refused' };

  try {
    let current = deviceDir;
    for (const segment of segments.slice(0, -1)) {
      current = join(current, segment);
      if (!(await lstat(current)).isDirectory()) return { status: 'refused' };
    }

    const path = join(current, segments[segments.length - 1]);
    const stats = await lstat(path);
    const matches = kind === 'file' ? stats.isFile() : stats.isDirectory();
    return matches ? { status: 'ok', path } : { status: 'refused' };
  } catch (err) {
    return { status: isGone(err) ? 'missing' : 'refused' };
  }
}

// Spec 156, REQ-7
export async function listDeviceFolder(deviceDir: string): Promise<DeviceListing> {
  const listing: DeviceListing = { files: [], directories: [] };

  const walk = async (prefix: string): Promise<void> => {
    for (const name of await readdir(join(deviceDir, prefix))) {
      if (name.startsWith(SYNCTHING_PREFIX) || (!prefix && SYNCTHING_ROOT_DIRS.has(name))) {
        continue;
      }

      const path = prefix ? `${prefix}/${name}` : name;
      const stats = await lstat(join(deviceDir, path), { bigint: true });
      if (stats.isDirectory()) {
        listing.directories.push(path);
        await walk(path);
      } else {
        listing.files.push({
          path,
          dev: stats.dev,
          ino: stats.ino,
          isFile: stats.isFile(),
          isSymlink: stats.isSymbolicLink(),
        });
      }
    }
  };

  await walk('');
  return listing;
}
