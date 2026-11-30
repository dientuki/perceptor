import type { ConversionDecision } from './decide-conversion';

// Spec 127, plan.md Contract Freeze
export const CONVERT_TEMP_SUFFIX = '.convert.part';

export function convertTempPath(inputPath: string): string {
  return `${inputPath}${CONVERT_TEMP_SUFFIX}`;
}

const MP3_MAX_SAMPLE_RATE = 48000;

export type WritingDecision = Extract<ConversionDecision, { outcome: 'REMUXED' | 'CONVERTED' }>;

// Spec 127, REQ-4 REQ-6
export function buildMusicConvertArgs(
  inputPath: string,
  decision: WritingDecision,
  sourceSampleRate: number | string | null | undefined,
): string[] {
  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i', inputPath,
    '-map', '0:a:0',
    '-vn', '-sn', '-dn',
    '-map_metadata', '-1',
    '-threads', '1',
  ];

  if (decision.outcome === 'REMUXED') {
    args.push('-c:a', 'copy', '-f', decision.ffmpegFormat);
  } else if (decision.target === 'flac') {
    args.push('-c:a', 'flac', '-compression_level', '8', '-f', 'flac');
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

  args.push(convertTempPath(inputPath));
  return args;
}
