export type SourceQualityFacts = {
  codec: string | null;
  bitrateKbps: number | null;
  bitrateMode: string | null;
  bitDepth: number | null;
  sampleRateHz: number | null;
};

const DISPLAY: Record<string, string> = {
  mp3: 'MP3',
  aac: 'AAC',
  opus: 'Opus',
  vorbis: 'Vorbis',
  flac: 'FLAC',
  alac: 'ALAC',
};
const LOSSLESS = new Set(['flac', 'alac', 'wavpack', 'ape', 'tta', 'tak']);
const DEFAULT_MODE: Record<string, 'CBR' | 'VBR'> = {
  opus: 'VBR',
  vorbis: 'VBR',
  aac: 'CBR',
  mp3: 'CBR',
};

// Spec 136, REQ-3
export function normalizeBitrateMode(
  mode: string | null | undefined,
): 'CBR' | 'VBR' | null {
  const upper = mode?.trim().toUpperCase();
  return upper === 'CBR' || upper === 'VBR' ? upper : null;
}

function positive(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value > 0 ? value : null;
}

function kiloHertz(hz: number): string {
  return String(Number((hz / 1000).toFixed(3)));
}

// Spec 136, REQ-3 REQ-5
export function formatSourceQuality(facts: SourceQualityFacts): string | null {
  const codec = facts.codec?.trim().toLowerCase() ?? '';
  if (codec === '') return null;

  const isPcm = codec.startsWith('pcm_');
  const name = isPcm ? 'WAV' : (DISPLAY[codec] ?? codec.toUpperCase());
  const parts: string[] = [name];

  if (isPcm || LOSSLESS.has(codec)) {
    const depth = positive(facts.bitDepth);
    const rate = positive(facts.sampleRateHz);
    if (depth !== null) parts.push(`${depth}-bit`);
    if (rate !== null) parts.push(`${kiloHertz(rate)} kHz`);
    return parts.join(' ');
  }

  const kbps = positive(facts.bitrateKbps);
  const mode =
    normalizeBitrateMode(facts.bitrateMode) ?? DEFAULT_MODE[codec] ?? null;
  if (mode === 'VBR') parts.push('VBR');
  if (kbps !== null) parts.push(`${kbps} kbps`);
  if (mode === 'CBR' && kbps !== null) parts.push('CBR');
  return parts.join(' ');
}
