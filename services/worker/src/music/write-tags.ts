import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { EncodeCancelledError } from '../encode/cancellation';
import { cleanTagValue } from '../tags/perceptor-tags';
import { perceptorVersion } from '../version';

// Spec 128, REQ-7
export interface MusicFileTags {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  trackNumber: number;
  trackTotal: number;
  discNumber: number;
  discTotal: number;
  year: number | null;
  genres: string[];
  isrc: string | null;
  compilation: boolean;
  recordingMbid: string | null;
  releaseMbid: string | null;
  releaseGroupMbid: string | null;
  artistMbids: string[];
  albumArtistMbid: string | null;
  provenanceProvider: string | null;
  provenanceSource: string | null;
  provenanceEncodedAt: string | null;
  provenanceSourceQuality: string | null;
}

export interface ProvenanceRequest {
  provider: string | null;
  source: string | null;
  encodedAt: string | null;
  sourceQuality: string | null;
  version: string;
}

export type MusicTagContainer = 'mp3' | 'ogg' | 'flac' | 'mp4';

export interface WriteMusicTagsInput {
  path: string;
  tags: MusicFileTags;
  coverPath: string | null;
  // Spec 144, REQ-6 REQ-7
  keepProvenance?: boolean;
  keepCoverWhenNone?: boolean;
}

export interface WriteMusicTagsOptions {
  scriptPath?: string;
  timeoutMs?: number;
}

export function capitalizeGenre(genre: string): string {
  return genre.charAt(0).toLocaleUpperCase() + genre.slice(1);
}

export const MUSIC_TAG_IMAGE_SCRIPT = '/opt/perceptor/python/music_tag.py';
export const MUSIC_TAG_CHECKOUT_SCRIPT = resolve(__dirname, '../../python/music_tag.py');
export const MUSIC_TAG_TIMEOUT_MS = 60_000;
const STDERR_TAIL_CHARS = 2000;
const KILL_GRACE_MS = 5_000;

const CONTAINER_BY_EXTENSION: Record<string, MusicTagContainer> = {
  '.mp3': 'mp3',
  '.opus': 'ogg',
  '.ogg': 'ogg',
  '.flac': 'flac',
  '.m4a': 'mp4',
};

// Spec 128, T014
export function musicTagContainer(path: string): MusicTagContainer {
  const container = CONTAINER_BY_EXTENSION[extname(path).toLowerCase()];
  if (!container) {
    throw new Error(`music tags: unsupported extension for ${path}`);
  }
  return container;
}

// Spec 128, T014
export function resolveMusicTagScript(): string {
  return existsSync(MUSIC_TAG_CHECKOUT_SCRIPT) ? MUSIC_TAG_CHECKOUT_SCRIPT : MUSIC_TAG_IMAGE_SCRIPT;
}

// Spec 136, REQ-5
function cleanValue(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const clean = cleanTagValue(value);
  return clean === '' ? null : clean;
}

function isoSeconds(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.toISOString().slice(0, 19)}Z`;
}

// Spec 136, REQ-3 REQ-5
export function buildProvenance(tags: MusicFileTags): ProvenanceRequest {
  return {
    provider: cleanValue(tags.provenanceProvider),
    source: cleanValue(tags.provenanceSource),
    encodedAt: isoSeconds(tags.provenanceEncodedAt),
    sourceQuality: cleanValue(tags.provenanceSourceQuality),
    version: cleanValue(perceptorVersion()) ?? 'dev',
  };
}

// Spec 128, REQ-7 REQ-8 REQ-9
export function writeMusicTags(
  input: WriteMusicTagsInput,
  signal: AbortSignal,
  options: WriteMusicTagsOptions = {},
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    if (signal.aborted) {
      reject(new EncodeCancelledError());
      return;
    }

    let container: MusicTagContainer;
    try {
      container = musicTagContainer(input.path);
    } catch (error) {
      reject(error);
      return;
    }

    const scriptPath = options.scriptPath ?? resolveMusicTagScript();
    const timeoutMs = options.timeoutMs ?? MUSIC_TAG_TIMEOUT_MS;
    const child = spawn('python3', [scriptPath], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    let cancelled = false;
    let timedOut = false;
    let settled = false;
    let killTimer: NodeJS.Timeout | null = null;

    const kill = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, KILL_GRACE_MS);
    };
    const onAbort = () => {
      cancelled = true;
      kill();
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const finish = (error: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (killTimer) clearTimeout(killTimer);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolvePromise();
    };
    signal.addEventListener('abort', onAbort);

    child.stderr.on('data', (data: Buffer) => {
      stderr = (stderr + data.toString('utf8')).slice(-STDERR_TAIL_CHARS);
    });
    child.stdin.on('error', () => {});
    child.on('error', (error) => finish(new Error(`music tags: could not start python3: ${error.message}`)));
    child.on('close', (code, closeSignal) => {
      if (cancelled) {
        finish(new EncodeCancelledError());
      } else if (timedOut) {
        finish(new Error(`music tags: timed out after ${timeoutMs} ms on ${input.path}: ${stderr.trim()}`));
      } else if (code !== 0) {
        finish(new Error(`music tags: exit ${code ?? closeSignal} on ${input.path}: ${stderr.trim()}`));
      } else {
        finish(null);
      }
    });

    child.stdin.end(JSON.stringify({
      path: input.path,
      container,
      tags: { ...input.tags, genres: input.tags.genres.map(capitalizeGenre) },
      coverPath: input.coverPath,
      provenance: buildProvenance(input.tags),
      keepProvenance: input.keepProvenance === true,
      keepCoverWhenNone: input.keepCoverWhenNone === true,
    }));
  });
}
