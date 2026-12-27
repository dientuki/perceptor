import type { Job } from 'bullmq';
import { constants } from 'node:fs';
import { access, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { MusicAlbumGainJob } from '../queue/types';
import {
  musicAlbumGain,
  musicAlbumGainFinished,
  musicAlbumGainStarted,
} from '../api/music-album-gain-reports';
import type { MusicAlbumGainDetails, MusicAlbumGainOutcome } from '../api/music-album-gain-reports';
import { isInsideRoot } from '../paths/is-inside-root';
import { audioPacketMd5 } from '../music/audio-packet-md5';
import { measureLoudness } from '../music/loudness';
import type { Loudness } from '../music/loudness';
import { musicTagContainer, writeAlbumGain } from '../music/write-tags';
import { sendOrStop } from './send-or-stop';
import {
  ERROR_MUSIC_RETAG_AUDIO_CHANGED,
  ERROR_MUSIC_RETAG_FAILED,
  ERROR_MUSIC_RETAG_UNWRITABLE,
} from '../i18n/error-keys';

const LOG = '[music-album-gain]';

interface GainResult {
  outcome: MusicAlbumGainOutcome;
  written: number;
  reasonKey: string | null;
}

const failed = (reasonKey: string, written = 0): GainResult => ({ outcome: 'FAILED', written, reasonKey });

interface CheckedFile {
  path: string;
  silent: boolean;
  before: string;
}

// Spec 178, REQ-6 REQ-8 NFR-4 NFR-6
async function run(id: number, details: MusicAlbumGainDetails): Promise<GainResult> {
  const { outputRoot, files } = details;
  if (files.length === 0) {
    console.error(`${LOG} ${id}: no files to measure`);
    return failed(ERROR_MUSIC_RETAG_UNWRITABLE);
  }
  const signal = new AbortController().signal;

  // Spec 178, NFR-4
  const checked: CheckedFile[] = [];
  for (const file of files) {
    const path = join(outputRoot, file.relativePath);
    try {
      if (!isInsideRoot(outputRoot, path) || resolve(path) === resolve(outputRoot)) {
        throw new Error(`outside ${outputRoot}`);
      }
      if (!(await lstat(path)).isFile()) throw new Error('not a regular file');
      await access(path, constants.R_OK | constants.W_OK);
      musicTagContainer(path);
      checked.push({ path, silent: file.silent, before: await audioPacketMd5(path, signal) });
    } catch (err) {
      console.error(`${LOG} ${id}: cannot write the album gain, ${path} fails its checks:`, err);
      return failed(ERROR_MUSIC_RETAG_UNWRITABLE);
    }
  }

  const folder = dirname(checked[0]!.path);
  let album: Loudness;
  try {
    album = await measureLoudness(checked.map((file) => file.path), signal);
  } catch (err) {
    console.error(`${LOG} ${id}: measuring the album in ${folder} failed:`, err);
    return failed(ERROR_MUSIC_RETAG_UNWRITABLE);
  }

  const targets = checked.filter((file) => !file.silent);
  if (targets.length === 0) return { outcome: 'WRITTEN', written: 0, reasonKey: null };
  if (album.silent) {
    console.error(`${LOG} ${id}: the album in ${folder} reads silent although its tracks do not`);
    return failed(ERROR_MUSIC_RETAG_UNWRITABLE);
  }

  let written = 0;
  for (const file of targets) {
    try {
      await writeAlbumGain({ path: file.path, lufs: album.lufs, peak: album.peak }, signal);
    } catch (err) {
      console.error(`${LOG} ${id}: writing the album gain of ${file.path} failed:`, err);
      return failed(ERROR_MUSIC_RETAG_FAILED, written);
    }
    written += 1;
    try {
      const after = await audioPacketMd5(file.path, signal);
      if (after !== file.before) throw new Error(`audio hash ${file.before} -> ${after}`);
    } catch (err) {
      console.error(`${LOG} ${id}: audio of ${file.path} changed or cannot be verified:`, err);
      return failed(ERROR_MUSIC_RETAG_AUDIO_CHANGED, written);
    }
  }
  return { outcome: 'WRITTEN', written, reasonKey: null };
}

// Spec 178, REQ-6 REQ-10 NFR-4 NFR-5
export async function handleMusicAlbumGain(job: Job<MusicAlbumGainJob>): Promise<void> {
  const id = job.data?.albumGainId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let details: MusicAlbumGainDetails | undefined;
  const claimed = await sendOrStop(LOG, id, async () => {
    details = await musicAlbumGain(id);
    await musicAlbumGainStarted(id);
  });
  if (!claimed || !details) return;

  const { outcome, written, reasonKey } = await run(id, details);
  if (await sendOrStop(LOG, id, () => musicAlbumGainFinished(id, outcome, written, reasonKey))) {
    console.log(`${LOG} ${id}: ${outcome}, ${written} file(s) written`);
  }
}
