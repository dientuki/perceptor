import type { Job } from 'bullmq';
import { chmod, copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import type { MusicFileJob } from '../queue/types';
import {
  musicFileDetails,
  musicFileFailed,
  musicFileStarted,
  musicTrackFiled,
} from '../api/music-file-reports';
import type { MusicFileDetails } from '../api/music-file-reports';
import { runFfmpegCapture } from '../ffmpeg/capture';
import { EncodeCancelledError, musicConvertCancellation } from '../encode/cancellation';
import { isInsideRoot } from '../paths/is-inside-root';
import { findHeldFile } from '../music/held-file';
import { placeWithoutReplace } from '../music/place-without-replace';
import { writeMusicTags } from '../music/write-tags';
import { musicCoverSize, prepareMusicCover, releaseMusicCover } from '../music/cover';
import type { PreparedCover } from '../music/cover';
import { KeyedError } from '../i18n/keyed-error';
import {
  ERROR_MUSIC_DOWNLOAD_GONE,
  ERROR_MUSIC_FILE_FAILED,
  ERROR_MUSIC_FILE_INPUT_MISSING,
} from '../i18n/error-keys';

const LOG = '[music-file]';
const STDERR_TAIL = 2_000;

class GoneError extends Error {}

// Spec 128, NFR-2
export function musicFilePartPath(finalPath: string): string {
  return finalPath.replace(/(\.[^./]+)$/, '.part$1');
}

// Spec 128, NFR-5
async function reportOrGone<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (err) {
    if (err instanceof KeyedError && err.key === ERROR_MUSIC_DOWNLOAD_GONE) {
      throw new GoneError();
    }
    throw err;
  }
}

async function reportFailure(id: number, errorKey: string): Promise<void> {
  try {
    await reportOrGone(() => musicFileFailed(id, errorKey, true));
  } catch (err) {
    if (err instanceof GoneError) {
      console.log(`${LOG} ${id}: download gone, reporting nothing`);
      return;
    }
    if (err instanceof KeyedError) {
      console.error(`${LOG} ${id}: musicFileFailed(${errorKey}) was refused with ${err.key}, stopping`);
      return;
    }
    throw err;
  }
}

async function reportFiled(id: number, relativePath: string, adopted: boolean, placed: string | null): Promise<void> {
  try {
    await reportOrGone(() => musicTrackFiled(id, relativePath, adopted));
    console.log(`${LOG} ${id}: ${adopted ? 'adopted' : 'filed'} ${relativePath}`);
  } catch (err) {
    if (err instanceof GoneError) {
      const kept = placed === null ? '' : `, keeping the library file ${placed}`;
      console.log(`${LOG} ${id}: download gone after filing${kept}, reporting nothing`);
      return;
    }
    if (err instanceof KeyedError) {
      console.error(`${LOG} ${id}: musicTrackFiled(${relativePath}) was refused with ${err.key}, stopping`);
      return;
    }
    throw err;
  }
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

// Spec 128, REQ-7 NFR-8
async function audioPacketMd5(path: string, signal: AbortSignal): Promise<string> {
  const result = await runFfmpegCapture(
    ['-v', 'error', '-nostdin', '-i', path, '-map', '0:a', '-c', 'copy', '-f', 'md5', '-'],
    signal,
    { keepStdout: true },
  );
  if (signal.aborted) throw new EncodeCancelledError();
  const digest = (result.stdout ?? '').trim();
  if (result.code !== 0 || !/^MD5=[0-9a-f]{32}$/.test(digest)) {
    throw new Error(`audio hash of ${path} failed (exit ${result.code}): ${result.stderr.slice(-STDERR_TAIL)}`);
  }
  return digest;
}

// Spec 128, REQ-2 REQ-7 REQ-9 REQ-10 NFR-1 NFR-2 NFR-4 NFR-5 T015
export async function handleMusicFile(job: Job<MusicFileJob>): Promise<void> {
  const id = job.data?.trackDownloadId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let details: MusicFileDetails;
  try {
    details = await reportOrGone(() => musicFileDetails(id));
    await reportOrGone(() => musicFileStarted(id));
  } catch (err) {
    if (err instanceof GoneError) {
      console.log(`${LOG} ${id}: download gone, reporting nothing`);
      return;
    }
    if (err instanceof KeyedError) {
      console.error(`${LOG} ${id}: api refused the job with ${err.key}, stopping`);
      return;
    }
    throw err;
  }

  const { inputPath, outputRoot, relativeStem, heldPrefixes, coverPath, coverSize, tags } = details;
  const extension = extname(inputPath);
  const relativePath = `${relativeStem}${extension}`;
  const finalPath = join(outputRoot, relativePath);

  if (extension === '' || !isInsideRoot(outputRoot, finalPath) || finalPath === outputRoot) {
    console.error(`${LOG} ${id}: refusing destination ${finalPath} (outputRoot ${outputRoot}, input ${inputPath})`);
    await reportFailure(id, ERROR_MUSIC_FILE_FAILED);
    return;
  }

  const signal = musicConvertCancellation.register(id);
  const partPath = musicFilePartPath(finalPath);
  let cover: PreparedCover | null = null;

  try {
    let held: string | null;
    try {
      held = await findHeldFile(outputRoot, finalPath, heldPrefixes ?? []);
    } catch (err) {
      console.error(`${LOG} ${id}: could not read the destination folder of ${finalPath}:`, err);
      await reportFailure(id, ERROR_MUSIC_FILE_FAILED);
      return;
    }
    if (held !== null) {
      console.log(`${LOG} ${id}: ${held} already held, adopting without opening it`);
      await reportFiled(id, held, true, null);
      return;
    }

    if (!(await isRegularFile(inputPath))) {
      console.error(`${LOG} ${id}: converted input ${inputPath} is missing`);
      await reportFailure(id, ERROR_MUSIC_FILE_INPUT_MISSING);
      return;
    }

    let placed: 'placed' | 'exists';
    try {
      await mkdir(dirname(finalPath), { recursive: true });
      await rm(partPath, { force: true });
      await copyFile(inputPath, partPath);
      await chmod(partPath, 0o664);
      if (signal.aborted) throw new EncodeCancelledError();

      const before = await audioPacketMd5(inputPath, signal);
      // Spec 138, REQ-3 NFR-3
      cover = await prepareMusicCover(id, coverPath ?? null, musicCoverSize(coverSize), signal);
      await writeMusicTags({ path: partPath, tags, coverPath: cover?.path ?? null }, signal);
      if (signal.aborted) throw new EncodeCancelledError();
      const after = await audioPacketMd5(partPath, signal);
      if (after !== before) {
        throw new Error(`tagging changed the audio of ${partPath}: ${before} -> ${after}`);
      }
      if (signal.aborted) throw new EncodeCancelledError();

      placed = await placeWithoutReplace(partPath, finalPath);
    } catch (err) {
      await rm(partPath, { force: true }).catch((rmErr) => {
        console.error(`${LOG} ${id}: could not remove ${partPath}:`, rmErr);
      });
      if (err instanceof EncodeCancelledError || signal.aborted) {
        console.log(`${LOG} ${id}: cancelled, reporting nothing`);
        return;
      }
      console.error(`${LOG} ${id}: filing ${finalPath} failed:`, err);
      await reportFailure(id, ERROR_MUSIC_FILE_FAILED);
      return;
    }

    if (signal.aborted) {
      console.log(`${LOG} ${id}: cancelled after placement, keeping ${finalPath}, reporting nothing`);
      return;
    }

    if (placed === 'exists') {
      console.log(`${LOG} ${id}: ${finalPath} appeared before placement, adopting it untouched`);
      await reportFiled(id, relativePath, true, null);
      return;
    }
    await reportFiled(id, relativePath, false, finalPath);
  } finally {
    musicConvertCancellation.release(id);
    await releaseMusicCover(cover);
  }
}
