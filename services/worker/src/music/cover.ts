import { randomUUID } from 'node:crypto';
import { rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getMetadata } from '../ffmpeg/metadata';
import { runFfmpegCapture } from '../ffmpeg/capture';
import { EncodeCancelledError } from '../encode/cancellation';

const LOG = '[music-file]';
const DEFAULT_COVER_SIZE = 500;
const MIN_COVER_SIZE = 100;
const MAX_COVER_SIZE = 3000;
const STDERR_TAIL = 1_000;

export interface PreparedCover {
  path: string;
  temporary: boolean;
}

export interface ProbedImage {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

// Spec 138, NFR-3
export function musicCoverSize(raw: unknown): number {
  if (
    typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= MIN_COVER_SIZE &&
    raw <= MAX_COVER_SIZE
  ) {
    return raw;
  }

  console.warn(`${LOG} unrecognised coverSize ${JSON.stringify(raw)}, defaulting to ${DEFAULT_COVER_SIZE}`);
  return DEFAULT_COVER_SIZE;
}

// Spec 138, REQ-2 REQ-3
export function usableAsIs(streams: ProbedImage[], side: number): boolean {
  if (streams.length !== 1) return false;
  const [image] = streams;
  return (
    image?.codec_type === 'video' &&
    image.codec_name === 'mjpeg' &&
    typeof image.width === 'number' &&
    typeof image.height === 'number' &&
    image.width > 0 &&
    image.height > 0 &&
    image.width === image.height &&
    image.width <= side
  );
}

// Spec 138, REQ-2 REQ-3
export function coverResizeArgs(coverPath: string, outputPath: string, side: number): string[] {
  return [
    '-v', 'error',
    '-nostdin',
    '-y',
    '-i', coverPath,
    '-vf', `crop='min(iw,ih)':'min(iw,ih)',scale='min(${side},iw)':'min(${side},ih)':flags=lanczos`,
    '-frames:v', '1',
    '-q:v', '3',
    '-f', 'image2',
    '-c:v', 'mjpeg',
    outputPath,
  ];
}

// Spec 128, REQ-9 NFR-3; Spec 138, REQ-3 NFR-4
export async function prepareMusicCover(
  id: number,
  coverPath: string | null,
  side: number,
  signal: AbortSignal,
): Promise<PreparedCover | null> {
  if (coverPath === null || coverPath === '') return null;
  if (!(await isRegularFile(coverPath))) {
    console.warn(`${LOG} ${id}: staged cover ${coverPath} is missing, filing without a cover`);
    return null;
  }

  let streams: ProbedImage[];
  try {
    streams = ((await getMetadata(coverPath)).metadata?.streams ?? []) as ProbedImage[];
  } catch {
    console.warn(`${LOG} ${id}: staged cover ${coverPath} cannot be probed, filing without a cover`);
    return null;
  }
  if (signal.aborted) throw new EncodeCancelledError();

  if (usableAsIs(streams, side)) {
    return { path: coverPath, temporary: false };
  }

  const outputPath = join(tmpdir(), `perceptor-music-cover-${id}-${randomUUID()}.jpg`);
  try {
    const result = await runFfmpegCapture(coverResizeArgs(coverPath, outputPath, side), signal);
    if (result.code !== 0 || !(await isRegularFile(outputPath))) {
      throw new Error(`ffmpeg exited with code ${result.code}: ${result.stderr.slice(-STDERR_TAIL)}`);
    }
    return { path: outputPath, temporary: true };
  } catch (err) {
    await rm(outputPath, { force: true }).catch(() => undefined);
    if (err instanceof EncodeCancelledError) throw err;
    console.warn(`${LOG} ${id}: could not resize the cover ${coverPath}, filing without a cover:`, err);
    return null;
  }
}

// Spec 128, REQ-9
export async function releaseMusicCover(cover: PreparedCover | null): Promise<void> {
  if (cover?.temporary) {
    await rm(cover.path, { force: true }).catch((err) => {
      console.error(`${LOG} could not remove the temporary cover ${cover.path}:`, err);
    });
  }
}
