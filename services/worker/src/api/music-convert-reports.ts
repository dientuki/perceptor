import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

export interface MusicConvertDetails {
  id: number;
  inputPath: string;
  targetFormat: string;
  conversionEnabled: boolean;
}

export type MusicConversion = 'CONVERTED' | 'REMUXED' | 'KEPT';

export interface MusicConvertedFacts {
  relativePath: string;
  conversion: MusicConversion;
  container: string;
  codec: string;
  bitrateKbps: number | null;
  durationMs: number | null;
}

// Spec 127, REQ-8 NFR-3
export function musicConvertDetails(id: number): Promise<MusicConvertDetails> {
  return deliverReport(`musicConvertDetails(${id})`, async () => {
    const data = await fetchGraphQL<{ musicConvertDetails: MusicConvertDetails }>(
      `query ($id: Int!) {
        musicConvertDetails(id: $id) {
          id
          inputPath
          targetFormat
          conversionEnabled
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

// Spec 127, REQ-9 NFR-3
export function musicTrackConverted(id: number, facts: MusicConvertedFacts): Promise<boolean> {
  return deliverReport(`musicTrackConverted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackConverted: boolean }>(
      `mutation ($id: Int!, $relativePath: String!, $conversion: String!, $container: String!, $codec: String!, $bitrateKbps: Int, $durationMs: Int) {
        musicTrackConverted(id: $id, relativePath: $relativePath, conversion: $conversion, container: $container, codec: $codec, bitrateKbps: $bitrateKbps, durationMs: $durationMs)
      }`,
      {
        id,
        relativePath: facts.relativePath,
        conversion: facts.conversion,
        container: facts.container,
        codec: facts.codec,
        bitrateKbps: facts.bitrateKbps,
        durationMs: facts.durationMs,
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
