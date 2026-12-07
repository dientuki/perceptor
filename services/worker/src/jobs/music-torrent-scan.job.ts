import { UnrecoverableError, type Job } from 'bullmq';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import type { MusicTorrentScanJob } from '../queue/types';
import {
  musicTorrentScanDetails,
  musicTorrentScanFailed,
  musicTorrentScanned,
  musicTorrentScanStarted,
} from '../api/music-torrent-scan-reports';
import type { MusicScannedFile, MusicTorrentScanDetails } from '../api/music-torrent-scan-reports';
import { getMetadata } from '../ffmpeg/metadata';
import { audioFacts, UNREADABLE_FACTS } from '../music/audio-facts';
import type { AudioFacts } from '../music/audio-facts';
import { cueFiles, cueImageTracks, cueTrackCount, decodeCueBytes } from '../music/cue-sheet';
import { KeyedError } from '../i18n/keyed-error';
import { ERROR_MUSIC_DOWNLOAD_GONE, ERROR_MUSIC_SCAN_FAILED } from '../i18n/error-keys';

const LOG = '[music-torrent-scan]';

class GoneError extends Error {}

class LocalScanError extends Error {}

function isContained(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function isCue(relativePath: string): boolean {
  return extname(relativePath).toLowerCase() === '.cue';
}

// Spec 131, NFR-4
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

// Spec 131, REQ-7 NFR-2
async function resolveInside(realInputDir: string, inputDir: string, relativePath: string): Promise<string | null> {
  const lexical = resolve(inputDir, relativePath);
  if (!isContained(resolve(inputDir), lexical)) {
    return null;
  }
  let real: string;
  try {
    real = await realpath(lexical);
  } catch {
    return lexical;
  }
  return isContained(realInputDir, real) ? real : null;
}

async function readCues(
  id: number,
  realInputDir: string,
  inputDir: string,
  cuePaths: string[],
): Promise<{ relativePath: string; text: string }[]> {
  const cues: { relativePath: string; text: string }[] = [];
  for (const relativePath of cuePaths) {
    const path = await resolveInside(realInputDir, inputDir, relativePath);
    if (path === null) {
      console.error(`${LOG} ${id}: ${relativePath} resolves outside ${inputDir}, not read`);
      continue;
    }
    try {
      cues.push({ relativePath, text: decodeCueBytes(await readFile(path)) });
    } catch (err) {
      console.error(`${LOG} ${id}: could not read ${relativePath}:`, err);
    }
  }
  return cues;
}

async function probeFile(
  id: number,
  realInputDir: string,
  inputDir: string,
  relativePath: string,
): Promise<AudioFacts> {
  const path = await resolveInside(realInputDir, inputDir, relativePath);
  if (path === null) {
    console.error(`${LOG} ${id}: ${relativePath} resolves outside ${inputDir}, reported unreadable`);
    return { ...UNREADABLE_FACTS };
  }
  try {
    const { metadata } = await getMetadata(path);
    return audioFacts(metadata);
  } catch (err) {
    console.error(`${LOG} ${id}: could not probe ${relativePath}:`, err instanceof Error ? err.message : err);
    return { ...UNREADABLE_FACTS };
  }
}

// Spec 131, REQ-7 REQ-9 T012; Spec 141, REQ-1
export async function scanFiles(id: number, details: MusicTorrentScanDetails): Promise<MusicScannedFile[]> {
  const { inputDir, files } = details;
  let realInputDir: string;
  try {
    if (!(await stat(inputDir)).isDirectory()) {
      throw new Error(`${inputDir} is not a directory`);
    }
    realInputDir = await realpath(inputDir);
  } catch (err) {
    throw new LocalScanError(
      `input directory unavailable: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const audioPaths = files.filter((f) => !isCue(f));
  const cues = await readCues(id, realInputDir, inputDir, files.filter(isCue));
  const sheets = cueFiles(cues, audioPaths);

  const scanned: MusicScannedFile[] = [];
  for (const relativePath of audioPaths) {
    const facts = await probeFile(id, realInputDir, inputDir, relativePath);
    scanned.push({
      relativePath,
      readable: facts.readable,
      durationMs: facts.durationMs,
      codec: facts.codec,
      discTag: facts.discTag,
      trackTag: facts.trackTag,
      titleTag: facts.titleTag,
      cueTrackCount: cueTrackCount(sheets.get(relativePath)),
      cueTracks: cueImageTracks(relativePath, sheets.get(relativePath), facts.durationMs),
    });
  }
  return scanned;
}

function validDetails(details: unknown): details is MusicTorrentScanDetails {
  const d = details as Partial<MusicTorrentScanDetails> | null | undefined;
  return (
    typeof d?.inputDir === 'string' &&
    d.inputDir !== '' &&
    Array.isArray(d.files) &&
    d.files.every((f) => typeof f === 'string')
  );
}

function refused(id: number, call: string, err: KeyedError): never {
  console.error(`${LOG} ${id}: ${call} was refused with ${err.key}, failing the job`);
  throw new UnrecoverableError(`${call} refused: ${err.key}`);
}

// Spec 131, NFR-4
async function reportFailure(id: number, reason: unknown): Promise<void> {
  console.error(`${LOG} ${id}: scan failed:`, reason);
  try {
    await reportOrGone(() => musicTorrentScanFailed(id, ERROR_MUSIC_SCAN_FAILED));
    console.log(`${LOG} ${id}: musicTorrentScanFailed acknowledged`);
  } catch (err) {
    if (err instanceof GoneError) {
      console.log(`${LOG} ${id}: download gone, reporting nothing`);
      return;
    }
    if (err instanceof KeyedError) {
      refused(id, 'musicTorrentScanFailed', err);
    }
    throw err;
  }
}

// Spec 131, REQ-7 REQ-9 NFR-2 NFR-3 NFR-4 T012
export async function handleMusicTorrentScan(job: Job<MusicTorrentScanJob>): Promise<void> {
  const id = job.data?.mediaSourceId;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    console.error(`${LOG} malformed payload, discarding: ${JSON.stringify(job.data)}`);
    return;
  }

  let details: MusicTorrentScanDetails;
  try {
    const received: unknown = await reportOrGone(() => musicTorrentScanDetails(id));
    if (!validDetails(received)) {
      await reportFailure(id, `unreadable details: ${JSON.stringify(received)}`);
      return;
    }
    details = received;
    await reportOrGone(() => musicTorrentScanStarted(id));
  } catch (err) {
    if (err instanceof GoneError) {
      console.log(`${LOG} ${id}: download gone, reporting nothing`);
      return;
    }
    if (err instanceof KeyedError) {
      refused(id, 'musicTorrentScanDetails/Started', err);
    }
    throw err;
  }

  console.log(`${LOG} ${id}: scanning ${details.files.length} files in ${details.inputDir}`);

  let files: MusicScannedFile[];
  try {
    files = await scanFiles(id, details);
  } catch (err) {
    await reportFailure(id, err);
    return;
  }

  for (const file of files) {
    console.log(
      `${LOG} ${id}: ${file.relativePath} readable=${file.readable} duration=${file.durationMs} codec=${file.codec} disc=${file.discTag} track=${file.trackTag} cue=${file.cueTrackCount} cueTracks=${file.cueTracks?.length ?? null}`,
    );
  }

  try {
    await reportOrGone(() => musicTorrentScanned(id, files));
    console.log(`${LOG} ${id}: musicTorrentScanned acknowledged (${files.length} files)`);
  } catch (err) {
    if (err instanceof GoneError) {
      console.log(`${LOG} ${id}: download gone, reporting nothing`);
      return;
    }
    if (err instanceof KeyedError) {
      refused(id, 'musicTorrentScanned', err);
    }
    throw err;
  }
}
