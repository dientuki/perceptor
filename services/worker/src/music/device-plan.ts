import { posix } from 'node:path';

export interface DeviceEntry {
  path: string;
  dev: bigint;
  ino: bigint;
  isFile: boolean;
  isSymlink: boolean;
}

export interface DeviceListing {
  files: DeviceEntry[];
  directories: string[];
}

export interface DesiredFile {
  devicePath: string;
  source: string;
  dev: bigint;
  ino: bigint;
}

export interface DevicePlaylist {
  fileName: string;
  entries: string[];
}

export interface DeviceLink {
  devicePath: string;
  source: string;
}

export interface DevicePlan {
  link: DeviceLink[];
  relink: DeviceLink[];
  keep: string[];
  remove: string[];
  refuse: string[];
  rmdir: string[];
  writePlaylists: DevicePlaylist[];
}

const depth = (path: string): number => path.split('/').length;

function ancestorsOf(paths: Iterable<string>): Set<string> {
  const ancestors = new Set<string>();
  for (const path of paths) {
    for (let dir = posix.dirname(path); dir !== '.' && dir !== '/'; dir = posix.dirname(dir)) {
      ancestors.add(dir);
    }
  }
  return ancestors;
}

// Spec 156, REQ-6 REQ-7 NFR-1 AC-13
export function planDeviceFolder(
  files: DesiredFile[],
  playlists: DevicePlaylist[],
  listing: DeviceListing,
): DevicePlan {
  const desired = new Map(files.map((file) => [posix.normalize(file.devicePath), file]));
  const wanted = new Map(playlists.map((list) => [posix.normalize(list.fileName), list]));
  const present = new Map(listing.files.map((entry) => [entry.path, entry]));
  const directories = new Set(listing.directories);

  const refused = new Set(
    listing.files.filter((entry) => entry.isSymlink || !entry.isFile).map((entry) => entry.path),
  );
  for (const path of [...desired.keys(), ...wanted.keys()]) {
    if (directories.has(path)) refused.add(path);
  }

  const link: DeviceLink[] = [];
  const relink: DeviceLink[] = [];
  const keep: string[] = [];
  for (const [devicePath, { source, dev, ino }] of desired) {
    if (refused.has(devicePath)) continue;

    const entry = present.get(devicePath);
    if (!entry) link.push({ devicePath, source });
    else if (entry.dev === dev && entry.ino === ino) keep.push(devicePath);
    else relink.push({ devicePath, source });
  }

  const remove = [...present.keys()].filter(
    (path) => !refused.has(path) && !desired.has(path) && !wanted.has(path),
  );

  const occupied = ancestorsOf([...desired.keys(), ...refused]);
  const rmdir = listing.directories
    .filter((path) => !occupied.has(path))
    .sort((a, b) => depth(b) - depth(a));

  const writePlaylists = [...wanted]
    .filter(([path]) => !refused.has(path))
    .map(([, list]) => list);

  return { link, relink, keep, remove, refuse: [...refused], rmdir, writePlaylists };
}
