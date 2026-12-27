import { extname, resolve } from 'node:path';
import { EncodeCancelledError } from '../encode/cancellation';
import { cleanTagValue } from '../tags/perceptor-tags';
import { perceptorVersion } from '../version';
import { PYTHON_CHECKOUT_DIR, PYTHON_IMAGE_DIR, resolvePythonScript, runPythonScript } from './run-python';

// Spec 128, REQ-7
export interface MusicFileTags {
  title: string;
  artist: string;
  // Spec 154, REQ-15 NFR-2
  artists: string[];
  albumArtist: string;
  album: string;
  trackNumber: number;
  trackTotal: number;
  discNumber: number;
  discTotal: number;
  year: number | null;
  genres: string[];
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
  // Spec 153, REQ-6
  coverOnly?: boolean;
  // Spec 178, REQ-1 REQ-11
  loudness?: LoudnessValue | null;
  keepLoudness?: boolean;
}

export interface LoudnessValue {
  lufs: number;
  peak: number;
}

export interface WriteMusicTagsOptions {
  scriptPath?: string;
  timeoutMs?: number;
}

export function capitalizeGenre(genre: string): string {
  return genre.charAt(0).toLocaleUpperCase() + genre.slice(1);
}

export const MUSIC_TAG_IMAGE_SCRIPT = `${PYTHON_IMAGE_DIR}/music_tag.py`;
export const MUSIC_TAG_CHECKOUT_SCRIPT = resolve(PYTHON_CHECKOUT_DIR, 'music_tag.py');
export const MUSIC_TAG_TIMEOUT_MS = 60_000;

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
  return resolvePythonScript('music_tag.py');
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
export async function writeMusicTags(
  input: WriteMusicTagsInput,
  signal: AbortSignal,
  options: WriteMusicTagsOptions = {},
): Promise<void> {
  if (signal.aborted) throw new EncodeCancelledError();
  const container = musicTagContainer(input.path);

  await runPythonScript(
    {
      scriptPath: options.scriptPath ?? resolveMusicTagScript(),
      request: {
        path: input.path,
        container,
        tags: { ...input.tags, genres: input.tags.genres.map(capitalizeGenre) },
        coverPath: input.coverPath,
        provenance: buildProvenance(input.tags),
        keepProvenance: input.keepProvenance === true,
        keepCoverWhenNone: input.keepCoverWhenNone === true,
        coverOnly: input.coverOnly === true,
        loudness: input.loudness ? { lufs: input.loudness.lufs, peak: input.loudness.peak } : null,
        keepLoudness: input.keepLoudness === true,
      },
      label: 'music tags',
      target: input.path,
      timeoutMs: options.timeoutMs ?? MUSIC_TAG_TIMEOUT_MS,
    },
    signal,
  );
}

// Spec 178, REQ-6 NFR-3
export async function writeAlbumGain(
  input: { path: string } & LoudnessValue,
  signal: AbortSignal,
  options: WriteMusicTagsOptions = {},
): Promise<void> {
  if (signal.aborted) throw new EncodeCancelledError();
  const { path, lufs, peak } = input;

  await runPythonScript(
    {
      scriptPath: options.scriptPath ?? resolveMusicTagScript(),
      request: { path, container: musicTagContainer(path), albumGainOnly: true, loudness: { lufs, peak } },
      label: 'music album gain',
      target: path,
      timeoutMs: options.timeoutMs ?? MUSIC_TAG_TIMEOUT_MS,
    },
    signal,
  );
}
