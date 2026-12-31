import type { Job } from 'bullmq';
import { constants } from 'node:fs';
import { access, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { MusicRetagJob } from '../queue/types';
import {
  musicRetagItem,
  musicRetagItemFinished,
  musicRetagItemStarted,
  stageMusicRetagCover,
} from '../api/music-retag-reports';
import type { MusicRetagItemDetails, MusicRetagOutcome } from '../api/music-retag-reports';
import type { MusicFileCover } from '../api/music-file-cover';
import { isInsideRoot } from '../paths/is-inside-root';
import { renameTrackFile } from '../music/track-rename';
import { audioPacketMd5 } from '../music/audio-packet-md5';
import { musicTagContainer, writeMusicTags } from '../music/write-tags';
import {
  extractEmbeddedCover,
  musicCoverQuality,
  musicCoverSize,
  prepareMusicCover,
  readCoverFingerprint,
  releaseMusicCover,
} from '../music/cover';
import type { EmbeddedCover, PreparedCover } from '../music/cover';
import { sendOrStop } from './send-or-stop';
import {
  ERROR_MUSIC_RETAG_AUDIO_CHANGED,
  ERROR_MUSIC_RETAG_FAILED,
  ERROR_MUSIC_RETAG_UNWRITABLE,
} from '../i18n/error-keys';

const LOG = '[music-retag]';

interface RetagResult {
  outcome: MusicRetagOutcome;
  reasonKey: string | null;
  renamedTo?: string;
  cover?: MusicFileCover | null;
}

const failed = (reasonKey: string): RetagResult => ({ outcome: 'FAILED', reasonKey });

type CoverChoice =
  | { kind: 'cover'; cover: PreparedCover }
  | { kind: 'stop'; result: RetagResult | null };

interface CoverSources {
  outputRoot: string;
  copyFrom: string | null;
  candidates: unknown;
}

// Spec 153, REQ-14 NFR-2
async function extractFromLibrary(
  id: number,
  outputRoot: string,
  path: string,
  signal: AbortSignal,
): Promise<EmbeddedCover | null> {
  if (!isInsideRoot(outputRoot, path) || resolve(path) === resolve(outputRoot)) {
    throw new Error(`${path} is outside ${outputRoot}`);
  }
  if (!(await lstat(path)).isFile()) throw new Error(`${path} is not a regular file`);
  return extractEmbeddedCover(id, path, signal);
}

// Spec 153, REQ-14
async function copiedCover(
  id: number,
  { outputRoot, copyFrom }: CoverSources,
  signal: AbortSignal,
): Promise<EmbeddedCover | null> {
  if (copyFrom === null) return null;
  const path = join(outputRoot, copyFrom);
  try {
    const cover = await extractFromLibrary(id, outputRoot, path, signal);
    if (!cover) console.warn(`${LOG} ${id}: no picture to copy in ${path}`);
    return cover;
  } catch (err) {
    console.warn(`${LOG} ${id}: cannot copy the picture of ${path}:`, err);
    return null;
  }
}

const shorterSide = (cover: EmbeddedCover) => Math.min(cover.width, cover.height);

// Spec 153, REQ-14
async function largestCover(
  id: number,
  finalPath: string,
  { outputRoot, candidates }: CoverSources,
  signal: AbortSignal,
): Promise<EmbeddedCover | null> {
  let best: EmbeddedCover | null = null;
  let read = 0;

  const consider = async (path: string) => {
    let found: EmbeddedCover | null;
    try {
      found = await extractFromLibrary(id, outputRoot, path, signal);
    } catch (err) {
      if (resolve(path) === resolve(finalPath)) throw err;
      console.warn(`${LOG} ${id}: skipping the cover candidate ${path}:`, err);
      return;
    }
    read += 1;
    if (!found) return;
    const wins = best === null || shorterSide(found) > shorterSide(best);
    const loser = wins ? best : found;
    if (wins) best = found;
    await releaseMusicCover(loser);
  };

  try {
    if (!Array.isArray(candidates)) {
      console.warn(`${LOG} ${id}: unrecognised coverCandidates ${JSON.stringify(candidates)}`);
    } else {
      for (const candidate of candidates as unknown[]) {
        if (typeof candidate === 'string' && candidate !== '') await consider(join(outputRoot, candidate));
        else console.warn(`${LOG} ${id}: unrecognised cover candidate ${JSON.stringify(candidate)}`);
      }
    }
    if (read === 0) {
      console.warn(`${LOG} ${id}: no usable cover candidate, reading ${finalPath} alone`);
      await consider(finalPath);
    }
  } catch (err) {
    await releaseMusicCover(best);
    throw err;
  }
  return best;
}

// Spec 153, REQ-7 REQ-14 NFR-4
async function chooseCover(
  id: number,
  finalPath: string,
  size: number,
  quality: number,
  sources: CoverSources,
  signal: AbortSignal,
): Promise<CoverChoice> {
  const copy = await copiedCover(id, sources, signal);
  if (copy) return { kind: 'cover', cover: copy };

  let embedded: EmbeddedCover | null;
  try {
    embedded = await largestCover(id, finalPath, sources, signal);
  } catch (err) {
    console.error(`${LOG} ${id}: reading the embedded picture of ${finalPath} failed:`, err);
    return { kind: 'stop', result: failed(ERROR_MUSIC_RETAG_FAILED) };
  }

  try {
    const prepare = (path: string) => prepareMusicCover(id, path, size, quality, signal);
    const largeEnough = embedded !== null && Math.min(embedded.width, embedded.height) >= size;
    if (embedded && largeEnough) {
      const cover = await prepare(embedded.path);
      if (cover) return { kind: 'cover', cover };
    }

    let staged: string | null = null;
    const claimed = await sendOrStop(LOG, id, async () => {
      staged = await stageMusicRetagCover(id);
    });
    if (!claimed) return { kind: 'stop', result: null };
    if (staged) {
      const cover = await prepare(staged);
      if (cover) return { kind: 'cover', cover };
    }

    if (embedded && !largeEnough) {
      const cover = await prepare(embedded.path);
      if (cover) return { kind: 'cover', cover };
    }

    if (embedded || staged) {
      console.error(`${LOG} ${id}: no picture found for ${finalPath} could be prepared`);
      return { kind: 'stop', result: failed(ERROR_MUSIC_RETAG_FAILED) };
    }
    return { kind: 'stop', result: { outcome: 'NO_COVER', reasonKey: null } };
  } finally {
    await releaseMusicCover(embedded);
  }
}

// Spec 182, REQ-3 NFR-3
async function writtenCover(
  id: number,
  path: string,
  signal: AbortSignal,
): Promise<MusicFileCover | null> {
  try {
    return await readCoverFingerprint(path, signal);
  } catch (err) {
    console.warn(`${LOG} ${id}: could not read the cover of ${path}, reporting it as not read:`, err);
    return null;
  }
}

// Spec 144, REQ-6 REQ-7 REQ-10 NFR-2
async function retag(id: number, details: MusicRetagItemDetails): Promise<RetagResult | null> {
  const { outputRoot, coverPath, coverSize, coverQuality, coverOnly, tags } = details;
  let relativePath = details.relativePath;
  let renameTo: string | null = null;
  if (typeof details.renameTo === 'string' && details.renameTo !== '') renameTo = details.renameTo;
  else if (details.renameTo != null) {
    console.warn(`${LOG} ${id}: unrecognised renameTo ${JSON.stringify(details.renameTo)}, ignoring it`);
  }
  if (coverOnly === true) renameTo = null;

  // Spec 173, REQ-11
  if (renameTo) {
    const sourceGone = await lstat(join(outputRoot, relativePath)).then(
      () => false,
      (err: NodeJS.ErrnoException) => err.code === 'ENOENT',
    );
    if (sourceGone) {
      const done = await lstat(join(outputRoot, renameTo)).then(
        (stat) => stat.isFile(),
        () => false,
      );
      if (done) relativePath = renameTo;
    }
  }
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

  const size = musicCoverSize(coverSize);
  const quality = musicCoverQuality(coverQuality);
  if (typeof coverOnly !== 'boolean') {
    console.warn(`${LOG} ${id}: unrecognised coverOnly ${JSON.stringify(coverOnly)}, treating it as false`);
  }

  let cover: PreparedCover | null = null;
  try {
    // Spec 153, REQ-6 REQ-7
    if (coverOnly === true) {
      // Spec 153, REQ-14
      let copyFrom: string | null = null;
      if (typeof details.coverCopyFrom === 'string' && details.coverCopyFrom !== '') {
        copyFrom = details.coverCopyFrom;
      } else if (details.coverCopyFrom != null) {
        console.warn(
          `${LOG} ${id}: unrecognised coverCopyFrom ${JSON.stringify(details.coverCopyFrom)}, ignoring it`,
        );
      }
      const sources = { outputRoot, copyFrom, candidates: details.coverCandidates };
      const choice = await chooseCover(id, finalPath, size, quality, sources, signal);
      if (choice.kind === 'stop') return choice.result;
      cover = choice.cover;
    } else {
      try {
        cover = await prepareMusicCover(id, coverPath ?? null, size, quality, signal);
      } catch (err) {
        console.warn(`${LOG} ${id}: cover unavailable, keeping the embedded picture:`, err);
      }
    }

    try {
      await writeMusicTags(
        coverOnly === true
          ? { path: finalPath, tags, coverPath: cover?.path ?? null, coverOnly: true }
          : {
              path: finalPath,
              tags,
              coverPath: cover?.path ?? null,
              keepProvenance: true,
              keepCoverWhenNone: true,
              // Spec 178, REQ-11
              keepLoudness: true,
            },
        signal,
      );
    } catch (err) {
      console.error(`${LOG} ${id}: writing the tags of ${finalPath} failed:`, err);
      return { ...failed(ERROR_MUSIC_RETAG_FAILED), cover: await writtenCover(id, finalPath, signal) };
    }

    // Spec 144, NFR-2
    try {
      const after = await audioPacketMd5(finalPath, signal);
      if (after !== before) throw new Error(`audio hash ${before} -> ${after}`);
    } catch (err) {
      console.error(`${LOG} ${id}: audio of ${finalPath} changed or cannot be verified:`, err);
      return { ...failed(ERROR_MUSIC_RETAG_AUDIO_CHANGED), cover: await writtenCover(id, finalPath, signal) };
    }

    // Spec 173, REQ-11 NFR-2b
    if (renameTo) {
      const kept = await renameTrackFile(outputRoot, relativePath, renameTo);
      if (kept !== details.relativePath) {
        const embedded = await writtenCover(id, join(outputRoot, kept), signal);
        return { outcome: 'RETAGGED', reasonKey: null, renamedTo: kept, cover: embedded };
      }
    }
    return { outcome: 'RETAGGED', reasonKey: null, cover: await writtenCover(id, finalPath, signal) };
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
  const claimed = await sendOrStop(LOG, id, async () => {
    details = await musicRetagItem(id);
    await musicRetagItemStarted(id);
  });
  if (!claimed || !details) return;

  const result = await retag(id, details);
  if (!result) return;
  const { outcome, reasonKey, renamedTo = null, cover = null } = result;
  const report = () => musicRetagItemFinished(id, outcome, reasonKey, renamedTo, cover);
  if (await sendOrStop(LOG, id, report)) {
    console.log(`${LOG} ${id}: ${outcome} ${details.relativePath}`);
  }
}
