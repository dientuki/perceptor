import type { Job } from 'bullmq';
import { link, readFile, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, posix } from 'node:path';
import type { MusicDeviceRebuildJob } from '../queue/types';
import {
  musicDeviceRebuild,
  musicDeviceRebuildFinished,
  musicDeviceRebuildStarted,
} from '../api/music-device-rebuild-reports';
import type { MusicDeviceRebuildDetails } from '../api/music-device-rebuild-reports';
import {
  DEVICE_MARKER,
  checkDeviceRemoval,
  checkDeviceSource,
  checkDeviceTarget,
  listDeviceFolder,
  openDeviceFolder,
} from '../music/device-folder';
import { planDeviceFolder } from '../music/device-plan';
import type { DesiredFile, DeviceLink, DevicePlaylist } from '../music/device-plan';
import { sendOrStop } from './send-or-stop';
import {
  ERROR_MUSIC_SYNC_LINK_FAILED,
  ERROR_MUSIC_SYNC_REBUILD_REFUSED,
} from '../i18n/error-keys';

const LOG = '[music-device-rebuild]';

// Spec 156, NFR-8
const LINK_SCRATCH = '.perceptor-link';
const PLAYLIST_SCRATCH = '.perceptor-part';

type LinkFile = (source: string, target: string) => Promise<void>;

class Tally {
  linked = 0;
  removed = 0;
  refused = false;
  failed = false;

  constructor(private readonly id: number) {}

  refuse(path: string): void {
    this.refused = true;
    console.error(`${LOG} ${this.id}: refusing ${path}`);
  }

  fail(path: string, err: unknown): void {
    this.failed = true;
    console.error(`${LOG} ${this.id}: ${path}: ${err instanceof Error ? err.message : err}`);
  }

  // Spec 156, NFR-1 NFR-3
  get errorKey(): string | null {
    if (this.failed) return ERROR_MUSIC_SYNC_LINK_FAILED;
    return this.refused ? ERROR_MUSIC_SYNC_REBUILD_REFUSED : null;
  }
}

const errorCode = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? '';

// Spec 156, NFR-1
async function remove(
  deviceDir: string,
  path: string,
  kind: 'file' | 'directory',
  tally: Tally,
): Promise<boolean> {
  const target = await checkDeviceRemoval(deviceDir, path, kind);
  if (target.status === 'missing') return true;
  if (target.status === 'refused') {
    tally.refuse(path);
    return false;
  }

  try {
    if (kind === 'directory') {
      await rmdir(target.path);
    } else {
      await unlink(target.path);
      tally.removed += 1;
    }
    return true;
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return true;
    if (kind === 'directory' && errorCode(err) === 'ENOTEMPTY') return false;
    tally.fail(path, err);
    return false;
  }
}

// Spec 156, REQ-7 NFR-3
async function place(
  deviceDir: string,
  { devicePath, source }: DeviceLink,
  replace: boolean,
  linkFile: LinkFile,
  tally: Tally,
): Promise<boolean> {
  try {
    const target = await checkDeviceTarget(deviceDir, devicePath);
    const written =
      target && replace
        ? await checkDeviceTarget(deviceDir, posix.join(posix.dirname(devicePath), LINK_SCRATCH))
        : target;
    if (!target || !written) {
      tally.refuse(devicePath);
      return true;
    }

    await linkFile(source, written);
    if (replace) await rename(written, target);
    tally.linked += 1;
    return true;
  } catch (err) {
    tally.fail(devicePath, err);
    return false;
  }
}

const readIfPresent = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, 'utf8');
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return null;
    throw err;
  }
};

// Spec 156, REQ-8 NFR-8
async function writePlaylist(
  deviceDir: string,
  { fileName, entries }: DevicePlaylist,
  tally: Tally,
): Promise<void> {
  const target = fileName.includes('/') ? null : await checkDeviceTarget(deviceDir, fileName);
  if (!target) return tally.refuse(fileName);

  const content = ['#EXTM3U', ...entries].map((line) => `${line}\n`).join('');
  if ((await readIfPresent(target)) === content) return;

  const scratch = await checkDeviceTarget(deviceDir, PLAYLIST_SCRATCH);
  if (!scratch) return tally.refuse(PLAYLIST_SCRATCH);

  await writeFile(scratch, content, { flag: 'wx' });
  await rename(scratch, target);
}

// Spec 156, REQ-9
async function removeDeviceFolder(deviceDir: string, tally: Tally): Promise<void> {
  if (tally.errorKey) return;

  const leftOver = (await readdir(deviceDir)).filter((name) => name !== DEVICE_MARKER);
  if (leftOver.length > 0) return tally.refuse(leftOver.join(', '));

  const gone =
    (await remove(deviceDir, DEVICE_MARKER, 'directory', tally)) &&
    (await remove(dirname(deviceDir), basename(deviceDir), 'directory', tally));
  if (!gone && !tally.errorKey) tally.refuse(deviceDir);
}

// Spec 156, REQ-6 REQ-7 REQ-8 NFR-1
async function rebuild(
  details: MusicDeviceRebuildDetails,
  linkFile: LinkFile,
  tally: Tally,
): Promise<void> {
  const { outputRoot, deviceFolder } = details;
  const deviceDir = await openDeviceFolder(outputRoot, deviceFolder);
  if (!deviceDir) return tally.refuse(`${deviceFolder} (outputRoot ${outputRoot})`);

  const files: DesiredFile[] = [];
  for (const { libraryPath, devicePath } of details.files) {
    const source = await checkDeviceSource(outputRoot, deviceDir, libraryPath);
    if (source.status === 'ok') {
      const { path, dev, ino } = source;
      files.push({ devicePath: posix.normalize(devicePath), source: path, dev, ino });
    } else if (source.status === 'refused') {
      tally.refuse(libraryPath);
    }
  }

  const covered = new Set(files.map((file) => file.devicePath));
  const playlists = details.playlists.map(({ fileName, entries }) => ({
    fileName,
    entries: entries.filter((entry) => covered.has(posix.normalize(entry))),
  }));

  const plan = planDeviceFolder(files, playlists, await listDeviceFolder(deviceDir));
  plan.refuse.forEach((path) => tally.refuse(path));

  for (const path of plan.remove) await remove(deviceDir, path, 'file', tally);
  for (const path of plan.rmdir) await remove(deviceDir, path, 'directory', tally);

  const links = [
    ...plan.link.map((item) => ({ item, replace: false })),
    ...plan.relink.map((item) => ({ item, replace: true })),
  ];
  for (const { item, replace } of links) {
    if (!(await place(deviceDir, item, replace, linkFile, tally))) break;
  }

  for (const playlist of plan.writePlaylists) await writePlaylist(deviceDir, playlist, tally);

  if (details.deleteFolder) await removeDeviceFolder(deviceDir, tally);
}

// Spec 156, REQ-7 REQ-9 NFR-3 NFR-8
export async function handleMusicDeviceRebuild(
  job: Job<MusicDeviceRebuildJob>,
  linkFile: LinkFile = link,
): Promise<void> {
  const id = job.data?.rebuildId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let details: MusicDeviceRebuildDetails | undefined;
  const claimed = await sendOrStop(LOG, id, async () => {
    details = await musicDeviceRebuild(id);
    await musicDeviceRebuildStarted(id);
  });
  if (!claimed || !details) return;

  const tally = new Tally(id);
  try {
    await rebuild(details, linkFile, tally);
  } catch (err) {
    tally.fail(details.deviceFolder, err);
  }

  const { linked, removed, errorKey } = tally;
  const report = () => musicDeviceRebuildFinished(id, linked, removed, errorKey);
  if (await sendOrStop(LOG, id, report)) {
    console.log(
      `${LOG} ${id}: linked ${linked}, removed ${removed}${errorKey ? `, ${errorKey}` : ''}`,
    );
  }
}
