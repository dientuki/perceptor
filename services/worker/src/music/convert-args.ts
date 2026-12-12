import type { MusicConvertSegment } from '../api/music-convert-reports';
import type { ConversionDecision } from './decide-conversion';

// Spec 127, plan.md Contract Freeze
export const CONVERT_TEMP_SUFFIX = '.convert.part';

// Spec 141, NFR-2
export function segmentSuffix(segment: MusicConvertSegment): string {
  return `.track-${String(segment.trackNumber).padStart(2, '0')}`;
}

export function convertTempPath(inputPath: string, segment: MusicConvertSegment | null = null): string {
  return `${inputPath}${segment === null ? '' : segmentSuffix(segment)}${CONVERT_TEMP_SUFFIX}`;
}

const CD_FRAMES_PER_SECOND = 75;

// Spec 162, REQ-6
export function isMsSegment(segment: MusicConvertSegment): boolean {
  return segment.startMs != null;
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(3);
}

// Spec 141, REQ-3 NFR-1
function trimFilter(segment: MusicConvertSegment, sampleRate: number): string {
  const sample = (frame: number) => Math.round((frame * sampleRate) / CD_FRAMES_PER_SECOND);
  const end = segment.endFrame == null ? '' : `:end_sample=${sample(segment.endFrame)}`;
  return `atrim=start_sample=${sample(segment.startFrame ?? 0)}${end},asetpts=PTS-STARTPTS`;
}

const MP3_MAX_SAMPLE_RATE = 48000;

export type WritingDecision = Extract<ConversionDecision, { outcome: 'REMUXED' | 'CONVERTED' }>;

// Spec 127, REQ-4 REQ-6; Spec 141, REQ-6
export function buildMusicConvertArgs(
  inputPath: string,
  decision: WritingDecision,
  sourceSampleRate: number | string | null | undefined,
  segment: MusicConvertSegment | null = null,
  sourceBitDepth: number | null = null,
): string[] {
  const msSegment = segment !== null && isMsSegment(segment);
  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
  ];

  // Spec 162, REQ-6
  const cutArgs: string[] = [];
  if (msSegment) {
    cutArgs.push('-ss', seconds(segment.startMs as number));
    if (segment.endMs != null) {
      cutArgs.push('-to', seconds(segment.endMs));
    }
  }
  const copying = decision.outcome === 'REMUXED';
  if (!copying) {
    args.push(...cutArgs);
  }

  args.push(
    '-i', inputPath,
    '-map', '0:a:0',
    '-vn', '-sn', '-dn',
    '-map_metadata', '-1',
    '-threads', '1',
  );

  // Spec 162, REQ-6
  if (copying) {
    args.push(...cutArgs);
  }

  if (segment !== null && !msSegment) {
    const rate = Number(sourceSampleRate);
    if (decision.outcome === 'REMUXED' || !Number.isInteger(rate) || rate <= 0) {
      throw new Error('a segment needs an encode and a known source sample rate');
    }
    args.push('-af', trimFilter(segment, rate));
  }

  if (decision.outcome === 'REMUXED') {
    args.push('-c:a', 'copy', '-f', decision.ffmpegFormat);
  } else if (decision.target === 'flac') {
    args.push('-c:a', 'flac', '-compression_level', '8');
    if (segment !== null && !msSegment && sourceBitDepth !== null && sourceBitDepth > 24) {
      args.push('-strict', 'experimental');
    }
    args.push('-f', 'flac');
  } else if (decision.target === 'opus') {
    args.push('-c:a', 'libopus', '-b:a', '192k', '-vbr', 'on', '-ar', '48000', '-f', 'ogg');
  } else {
    args.push('-c:a', 'libmp3lame', '-q:a', '0');
    const rate = Number(sourceSampleRate);
    if (Number.isFinite(rate) && rate > MP3_MAX_SAMPLE_RATE) {
      args.push('-ar', String(MP3_MAX_SAMPLE_RATE));
    }
    args.push('-f', 'mp3');
  }

  args.push(convertTempPath(inputPath, segment));
  return args;
}
