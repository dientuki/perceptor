import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

// Spec 162, REQ-6
export interface MusicConvertSegment {
  startFrame?: number | null;
  endFrame?: number | null;
  startMs?: number | null;
  endMs?: number | null;
  trackNumber: number;
}

export interface MusicConvertDetails {
  id: number;
  inputPath: string;
  targetFormat: string;
  conversionEnabled: boolean;
  segment: MusicConvertSegment | null;
}

export type MusicConversion = 'CONVERTED' | 'REMUXED' | 'KEPT';

export interface MusicConvertedFacts {
  relativePath: string;
  conversion: MusicConversion;
  container: string;
  codec: string;
  bitrateKbps: number | null;
  durationMs: number | null;
  sourceCodec: string | null;
  sourceBitrateKbps: number | null;
  sourceBitrateMode: 'CBR' | 'VBR' | null;
  sourceBitDepth: number | null;
  sourceSampleRateHz: number | null;
}

// Spec 127, REQ-8 NFR-3; Spec 141, REQ-6
export function musicConvertDetails(id: number): Promise<MusicConvertDetails> {
  return deliverReport(`musicConvertDetails(${id})`, async () => {
    const data = await fetchGraphQL<{ musicConvertDetails: MusicConvertDetails }>(
      `query ($id: Int!) {
        musicConvertDetails(id: $id) {
          id
          inputPath
          targetFormat
          conversionEnabled
          segment {
            startFrame
            endFrame
            startMs
            endMs
            trackNumber
          }
        }
      }`,
      { id },
    );
    return data.musicConvertDetails;
  });
}

// Spec 127, NFR-2 NFR-3
export function musicConvertStarted(id: number): Promise<boolean> {
  return deliverReport(`musicConvertStarted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicConvertStarted: boolean }>(
      `mutation ($id: Int!) { musicConvertStarted(id: $id) }`,
      { id },
    );
    return data.musicConvertStarted;
  });
}

// Spec 127, REQ-9 NFR-3; Spec 136, REQ-1
export function musicTrackConverted(id: number, facts: MusicConvertedFacts): Promise<boolean> {
  return deliverReport(`musicTrackConverted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackConverted: boolean }>(
      `mutation ($id: Int!, $relativePath: String!, $conversion: String!, $container: String!, $codec: String!, $bitrateKbps: Int, $durationMs: Int, $sourceCodec: String, $sourceBitrateKbps: Int, $sourceBitrateMode: String, $sourceBitDepth: Int, $sourceSampleRateHz: Int) {
        musicTrackConverted(id: $id, relativePath: $relativePath, conversion: $conversion, container: $container, codec: $codec, bitrateKbps: $bitrateKbps, durationMs: $durationMs, sourceCodec: $sourceCodec, sourceBitrateKbps: $sourceBitrateKbps, sourceBitrateMode: $sourceBitrateMode, sourceBitDepth: $sourceBitDepth, sourceSampleRateHz: $sourceSampleRateHz)
      }`,
      {
        id,
        relativePath: facts.relativePath,
        conversion: facts.conversion,
        container: facts.container,
        codec: facts.codec,
        bitrateKbps: facts.bitrateKbps,
        durationMs: facts.durationMs,
        sourceCodec: facts.sourceCodec,
        sourceBitrateKbps: facts.sourceBitrateKbps,
        sourceBitrateMode: facts.sourceBitrateMode,
        sourceBitDepth: facts.sourceBitDepth,
        sourceSampleRateHz: facts.sourceSampleRateHz,
      },
    );
    return data.musicTrackConverted;
  });
}

// Spec 127, REQ-10 NFR-3
export function musicConvertFailed(id: number, errorKey: string, retryable: boolean): Promise<boolean> {
  return deliverReport(`musicConvertFailed(${id})`, async () => {
    const data = await fetchGraphQL<{ musicConvertFailed: boolean }>(
      `mutation ($id: Int!, $errorKey: String!, $retryable: Boolean!) {
        musicConvertFailed(id: $id, errorKey: $errorKey, retryable: $retryable)
      }`,
      { id, errorKey, retryable },
    );
    return data.musicConvertFailed;
  });
}
