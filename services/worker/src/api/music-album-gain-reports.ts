import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

export interface MusicAlbumGainFile {
  trackId: number;
  relativePath: string;
  silent: boolean;
}

export interface MusicAlbumGainDetails {
  id: number;
  outputRoot: string;
  files: MusicAlbumGainFile[];
}

export type MusicAlbumGainOutcome = 'WRITTEN' | 'FAILED';

// Spec 178, REQ-6
export function musicAlbumGain(id: number): Promise<MusicAlbumGainDetails> {
  return deliverReport(`musicAlbumGain(${id})`, async () => {
    const data = await fetchGraphQL<{ musicAlbumGain: MusicAlbumGainDetails }>(
      `query ($id: Int!) {
        musicAlbumGain(id: $id) {
          id
          outputRoot
          files {
            trackId
            relativePath
            silent
          }
        }
      }`,
      { id },
    );
    return data.musicAlbumGain;
  });
}

// Spec 178, REQ-10 NFR-5
export function musicAlbumGainStarted(id: number): Promise<boolean> {
  return deliverReport(`musicAlbumGainStarted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicAlbumGainStarted: boolean }>(
      `mutation ($id: Int!) { musicAlbumGainStarted(id: $id) }`,
      { id },
    );
    return data.musicAlbumGainStarted;
  });
}

// Spec 178, REQ-13 NFR-6
export function musicAlbumGainFinished(
  id: number,
  outcome: MusicAlbumGainOutcome,
  written: number,
  reasonKey: string | null,
): Promise<boolean> {
  return deliverReport(`musicAlbumGainFinished(${id})`, async () => {
    const data = await fetchGraphQL<{ musicAlbumGainFinished: boolean }>(
      `mutation ($id: Int!, $outcome: MusicAlbumGainOutcome!, $written: Int!, $reasonKey: String) {
        musicAlbumGainFinished(id: $id, outcome: $outcome, written: $written, reasonKey: $reasonKey)
      }`,
      { id, outcome, written, reasonKey },
    );
    return data.musicAlbumGainFinished;
  });
}
