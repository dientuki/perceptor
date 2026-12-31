import { randomUUID } from 'node:crypto';
import { rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EncodeCancelledError } from '../encode/cancellation';
import { resolvePythonScript, runPythonScript } from './run-python';
import { musicTagContainer } from './write-tags';

const LOG = '[music-file]';
const DEFAULT_COVER_SIZE = 500;
const MIN_COVER_SIZE = 100;
const MAX_COVER_SIZE = 3000;
const DEFAULT_COVER_QUALITY = 75;
const COVER_TIMEOUT_MS = 60_000;

export interface PreparedCover {
  path: string;
  temporary: boolean;
}

export interface EmbeddedCover extends PreparedCover {
  width: number;
  height: number;
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function temporaryPath(kind: string, id: number): string {
  return join(tmpdir(), `perceptor-music-${kind}-${id}-${randomUUID()}.jpg`);
}

function runCoverScript(
  request: Record<string, unknown>,
  target: string,
  signal: AbortSignal,
): Promise<string> {
  return runPythonScript(
    {
      scriptPath: resolvePythonScript('music_cover.py'),
      request,
      label: 'music cover',
      target,
      timeoutMs: COVER_TIMEOUT_MS,
    },
    signal,
  );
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

// Spec 153, NFR-6
export function musicCoverQuality(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 100) {
    return raw;
  }

  console.warn(`${LOG} unrecognised coverQuality ${JSON.stringify(raw)}, defaulting to ${DEFAULT_COVER_QUALITY}`);
  return DEFAULT_COVER_QUALITY;
}

// Spec 128, REQ-9 NFR-3; Spec 153, REQ-2 REQ-3
export async function prepareMusicCover(
  id: number,
  coverPath: string | null,
  side: number,
  quality: number,
  signal: AbortSignal,
): Promise<PreparedCover | null> {
  if (coverPath === null || coverPath === '') return null;
  if (!(await isRegularFile(coverPath))) {
    console.warn(`${LOG} ${id}: staged cover ${coverPath} is missing, filing without a cover`);
    return null;
  }

  const out = temporaryPath('cover', id);
  try {
    await runCoverScript({ op: 'prepare', src: coverPath, out, side, quality }, coverPath, signal);
    return { path: out, temporary: true };
  } catch (err) {
    await rm(out, { force: true }).catch(() => undefined);
    if (err instanceof EncodeCancelledError) throw err;
    console.warn(`${LOG} ${id}: could not prepare the cover ${coverPath}, filing without a cover:`, err);
    return null;
  }
}

// Spec 153, REQ-7
export async function extractEmbeddedCover(
  id: number,
  path: string,
  signal: AbortSignal,
): Promise<EmbeddedCover | null> {
  const container = musicTagContainer(path);
  const out = temporaryPath('embedded', id);
  let kept = false;
  try {
    const answer = JSON.parse(
      await runCoverScript({ op: 'extract', path, container, out }, path, signal),
    ) as { found?: boolean; width?: number; height?: number };
    if (answer.found !== true || typeof answer.width !== 'number' || typeof answer.height !== 'number') {
      return null;
    }
    kept = true;
    return { path: out, temporary: true, width: answer.width, height: answer.height };
  } finally {
    if (!kept) await rm(out, { force: true }).catch(() => undefined);
  }
}

// Spec 182, REQ-3 NFR-3
export async function readCoverFingerprint(
  path: string,
  signal: AbortSignal,
): Promise<{ sha256: string | null }> {
  const container = musicTagContainer(path);
  const answer = JSON.parse(
    await runCoverScript({ op: 'fingerprint', path, container }, path, signal),
  ) as { sha256?: unknown };
  const { sha256 } = answer;
  if (sha256 === null) return { sha256 };
  if (typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256)) return { sha256 };
  throw new Error(`music cover: unrecognised fingerprint ${JSON.stringify(sha256)} for ${path}`);
}

// Spec 128, REQ-9
export async function releaseMusicCover(cover: PreparedCover | null): Promise<void> {
  if (cover?.temporary) {
    await rm(cover.path, { force: true }).catch((err) => {
      console.error(`${LOG} could not remove the temporary cover ${cover.path}:`, err);
    });
  }
}
