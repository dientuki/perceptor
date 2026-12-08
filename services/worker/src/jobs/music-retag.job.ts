import type { Job } from 'bullmq';
import { constants } from 'node:fs';
import { access, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { MusicRetagJob } from '../queue/types';
import {
  musicRetagItem,
  musicRetagItemFinished,
  musicRetagItemStarted,
} from '../api/music-retag-reports';
import type { MusicRetagItemDetails, MusicRetagOutcome } from '../api/music-retag-reports';
import { isInsideRoot } from '../paths/is-inside-root';
import { audioPacketMd5 } from '../music/audio-packet-md5';
import { musicTagContainer, writeMusicTags } from '../music/write-tags';
import { musicCoverSize, prepareMusicCover, releaseMusicCover } from '../music/cover';
import type { PreparedCover } from '../music/cover';
import { KeyedError } from '../i18n/keyed-error';
import {
  ERROR_MUSIC_DOWNLOAD_GONE,
  ERROR_MUSIC_RETAG_AUDIO_CHANGED,
  ERROR_MUSIC_RETAG_FAILED,
  ERROR_MUSIC_RETAG_UNWRITABLE,
} from '../i18n/error-keys';

const LOG = '[music-retag]';

interface RetagResult {
  outcome: MusicRetagOutcome;
  reasonKey: string | null;
}

const failed = (reasonKey: string): RetagResult => ({ outcome: 'FAILED', reasonKey });

// Spec 144, REQ-13
async function sendOrStop(id: number, send: () => Promise<unknown>): Promise<boolean> {
  try {
    await send();
    return true;
  } catch (err) {
    if (!(err instanceof KeyedError)) throw err;
    if (err.key === ERROR_MUSIC_DOWNLOAD_GONE) {
      console.log(`${LOG} ${id}: album gone, reporting nothing`);
    } else {
      console.error(`${LOG} ${id}: api refused the item with ${err.key}, stopping`);
    }
    return false;
  }
}

// Spec 144, REQ-6 REQ-7 REQ-10 NFR-2
async function retag(id: number, details: MusicRetagItemDetails): Promise<RetagResult> {
  const { outputRoot, relativePath, coverPath, coverSize, tags } = details;
  const finalPath = join(outputRoot, relativePath);

  if (!isInsideRoot(outputRoot, finalPath) || resolve(finalPath) === resolve(outputRoot)) {
    console.error(`${LOG} ${id}: refusing ${finalPath} (outputRoot ${outputRoot})`);
    return failed(ERROR_MUSIC_RETAG_UNWRITABLE);
  }

  // Spec 144, NFR-4
  const signal = new AbortController().signal;
  let before: string;
  try {
    // Spec 144, NFR-2
    if (!(await lstat(finalPath)).isFile()) throw new Error(`${finalPath} is not a regular file`);
    await access(finalPath, constants.R_OK | constants.W_OK);
    musicTagContainer(finalPath);
    before = await audioPacketMd5(finalPath, signal);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      console.warn(`${LOG} ${id}: ${finalPath} is missing`);
      return { outcome: 'MISSING', reasonKey: null };
    }
    console.error(`${LOG} ${id}: cannot retag ${finalPath}:`, err);
    return failed(ERROR_MUSIC_RETAG_UNWRITABLE);
  }

  let cover: PreparedCover | null = null;
  try {
    try {
      cover = await prepareMusicCover(id, coverPath ?? null, musicCoverSize(coverSize), signal);
    } catch (err) {
      console.warn(`${LOG} ${id}: cover unavailable, keeping the embedded picture:`, err);
    }

    try {
      await writeMusicTags(
        {
          path: finalPath,
          tags,
          coverPath: cover?.path ?? null,
          keepProvenance: true,
          keepCoverWhenNone: true,
        },
        signal,
      );
    } catch (err) {
      console.error(`${LOG} ${id}: writing the tags of ${finalPath} failed:`, err);
      return failed(ERROR_MUSIC_RETAG_FAILED);
    }

    // Spec 144, NFR-2
    try {
      const after = await audioPacketMd5(finalPath, signal);
      if (after !== before) throw new Error(`audio hash ${before} -> ${after}`);
    } catch (err) {
      console.error(`${LOG} ${id}: audio of ${finalPath} changed or cannot be verified:`, err);
      return failed(ERROR_MUSIC_RETAG_AUDIO_CHANGED);
    }

    return { outcome: 'RETAGGED', reasonKey: null };
  } finally {
    await releaseMusicCover(cover);
  }
}

// Spec 144, REQ-5 REQ-9 REQ-13
export async function handleMusicRetag(job: Job<MusicRetagJob>): Promise<void> {
  const id = job.data?.retagItemId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let details: MusicRetagItemDetails | undefined;
  const claimed = await sendOrStop(id, async () => {
    details = await musicRetagItem(id);
    await musicRetagItemStarted(id);
  });
  if (!claimed || !details) return;

  const { outcome, reasonKey } = await retag(id, details);
  if (await sendOrStop(id, () => musicRetagItemFinished(id, outcome, reasonKey))) {
    console.log(`${LOG} ${id}: ${outcome} ${details.relativePath}`);
  }
}
