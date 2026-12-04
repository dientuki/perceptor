import type { MusicProbe } from './decide-conversion';

export interface SourceFacts {
  sourceCodec: string | null;
  sourceBitrateKbps: number | null;
  sourceBitDepth: number | null;
  sourceSampleRateHz: number | null;
}

function positiveInt(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

// Spec 136, REQ-1
export function sourceFacts(metadata: MusicProbe): SourceFacts {
  const audio = (metadata.streams ?? []).find((s) => s.codec_type === 'audio');
  if (!audio) {
    return { sourceCodec: null, sourceBitrateKbps: null, sourceBitDepth: null, sourceSampleRateHz: null };
  }

  const codec = typeof audio.codec_name === 'string' ? audio.codec_name.trim().toLowerCase() : '';
  const streamBitrate = positiveInt(audio.bit_rate);
  const bitrate = streamBitrate ?? positiveInt(metadata.format?.bit_rate);

  return {
    sourceCodec: codec === '' ? null : codec,
    sourceBitrateKbps: bitrate === null ? null : positiveInt(bitrate / 1000),
    sourceBitDepth: positiveInt(audio.bits_per_raw_sample) ?? positiveInt(audio.bits_per_sample),
    sourceSampleRateHz: positiveInt(audio.sample_rate),
  };
}
