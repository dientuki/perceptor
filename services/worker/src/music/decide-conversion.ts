import { extname } from 'node:path';

// Spec 127, REQ-1
export type MusicTargetFormat = 'flac' | 'opus' | 'mp3';

export const MUSIC_TARGET_FORMATS: readonly MusicTargetFormat[] = ['flac', 'opus', 'mp3'];

export type MusicConversionOutcome = 'CONVERTED' | 'REMUXED' | 'KEPT';

export interface MusicProbeStream {
  codec_type?: string;
  codec_name?: string;
  sample_rate?: string;
  [key: string]: unknown;
}

export interface MusicProbe {
  streams?: MusicProbeStream[];
  format?: {
    format_name?: string;
    [key: string]: unknown;
  };
}

export type ConversionDecision =
  | { outcome: 'UNREADABLE' }
  | { outcome: 'KEPT'; sourceCodec: string; extension: string }
  | { outcome: 'REMUXED'; sourceCodec: string; extension: string; ffmpegFormat: string }
  | {
      outcome: 'CONVERTED';
      sourceCodec: string;
      target: MusicTargetFormat;
      extension: string;
      ffmpegFormat: string;
    };

export interface DecideConversionInput {
  metadata: MusicProbe;
  inputPath: string;
  targetFormat: string | null | undefined;
  conversionEnabled: boolean;
}

// Spec 127, REQ-2
const RANK_LOSSLESS = 3;
const RANK_EFFICIENT_LOSSY = 2;
const RANK_MP3 = 1;

const LOSSLESS_CODECS = new Set(['flac', 'alac', 'wavpack', 'ape', 'tta']);
const EFFICIENT_LOSSY_CODECS = new Set(['opus', 'vorbis', 'aac']);

const TARGET_RANK: Record<MusicTargetFormat, number> = {
  flac: RANK_LOSSLESS,
  opus: RANK_EFFICIENT_LOSSY,
  mp3: RANK_MP3,
};

function sourceRank(codec: string): number | null {
  if (LOSSLESS_CODECS.has(codec) || codec.startsWith('pcm_')) {
    return RANK_LOSSLESS;
  }
  if (EFFICIENT_LOSSY_CODECS.has(codec)) {
    return RANK_EFFICIENT_LOSSY;
  }
  if (codec === 'mp3') {
    return RANK_MP3;
  }
  return null;
}

// Spec 127, REQ-6
interface StandardContainer {
  extension: string;
  ffmpegFormat: string;
  formatName: string;
}

const STANDARD_CONTAINERS: Record<string, StandardContainer> = {
  opus: { extension: '.opus', ffmpegFormat: 'ogg', formatName: 'ogg' },
  vorbis: { extension: '.ogg', ffmpegFormat: 'ogg', formatName: 'ogg' },
  aac: { extension: '.m4a', ffmpegFormat: 'ipod', formatName: 'm4a' },
  mp3: { extension: '.mp3', ffmpegFormat: 'mp3', formatName: 'mp3' },
  flac: { extension: '.flac', ffmpegFormat: 'flac', formatName: 'flac' },
};

// Spec 162, REQ-6
export function standardContainerFor(codec: string): { extension: string; ffmpegFormat: string } | null {
  const standard = STANDARD_CONTAINERS[codec];
  return standard ? { extension: standard.extension, ffmpegFormat: standard.ffmpegFormat } : null;
}

const TARGET_CONTAINERS: Record<MusicTargetFormat, StandardContainer> = {
  flac: STANDARD_CONTAINERS.flac,
  opus: STANDARD_CONTAINERS.opus,
  mp3: STANDARD_CONTAINERS.mp3,
};

export function normalizeMusicTargetFormat(raw: string | null | undefined): MusicTargetFormat {
  if (raw != null && (MUSIC_TARGET_FORMATS as readonly string[]).includes(raw)) {
    return raw as MusicTargetFormat;
  }

  console.warn(`[music-convert] unrecognised targetFormat ${JSON.stringify(raw)}, defaulting to opus`);
  return 'opus';
}

// Spec 127, REQ-3 REQ-5
function shouldConvert(codec: string, rank: number, target: MusicTargetFormat): boolean {
  if (rank > TARGET_RANK[target]) {
    return true;
  }
  if (codec === 'aac' && target === 'opus') {
    return true;
  }
  return rank === RANK_LOSSLESS && target === 'flac' && codec !== 'flac';
}

export function decideConversion(input: DecideConversionInput): ConversionDecision {
  const target = normalizeMusicTargetFormat(input.targetFormat);
  const audio = (input.metadata.streams ?? []).find((s) => s.codec_type === 'audio');
  if (!audio) {
    return { outcome: 'UNREADABLE' };
  }

  const codec = (audio.codec_name ?? '').toLowerCase();
  const inputExtension = extname(input.inputPath).toLowerCase();
  const rank = sourceRank(codec);

  if (rank === null) {
    console.warn(`[music-convert] unrecognised audio codec ${JSON.stringify(codec)}, keeping the file as it is`);
    return { outcome: 'KEPT', sourceCodec: codec, extension: inputExtension };
  }

  if (input.conversionEnabled && shouldConvert(codec, rank, target)) {
    const container = TARGET_CONTAINERS[target];
    return {
      outcome: 'CONVERTED',
      sourceCodec: codec,
      target,
      extension: container.extension,
      ffmpegFormat: container.ffmpegFormat,
    };
  }

  const standard = STANDARD_CONTAINERS[codec];
  if (!standard) {
    return { outcome: 'KEPT', sourceCodec: codec, extension: inputExtension };
  }

  const formatNames = (input.metadata.format?.format_name ?? '').toLowerCase().split(',');
  if (inputExtension === standard.extension && formatNames.includes(standard.formatName)) {
    return { outcome: 'KEPT', sourceCodec: codec, extension: inputExtension };
  }

  return {
    outcome: 'REMUXED',
    sourceCodec: codec,
    extension: standard.extension,
    ffmpegFormat: standard.ffmpegFormat,
  };
}
