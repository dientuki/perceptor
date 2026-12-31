import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';
import type { MusicFileCover } from './music-file-cover';

export interface MusicCoverCheckItemDetails {
  id: number;
  outputRoot: string;
  relativePath: string;
}

export type MusicCoverCheckOutcome = 'READ' | 'MISSING' | 'FAILED';

// Spec 182, REQ-7 NFR-5
export function musicCoverCheckItem(id: number): Promise<MusicCoverCheckItemDetails> {
  return deliverReport(`musicCoverCheckItem(${id})`, async () => {
    const data = await fetchGraphQL<{ musicCoverCheckItem: MusicCoverCheckItemDetails }>(
      `query ($id: Int!) {
        musicCoverCheckItem(id: $id) {
          id
          outputRoot
          relativePath
        }
      }`,
      { id },
    );
    return data.musicCoverCheckItem;
  });
}

// Spec 182, REQ-3 REQ-7
export function musicCoverCheckItemFinished(
  id: number,
  outcome: MusicCoverCheckOutcome,
  cover: MusicFileCover | null,
): Promise<boolean> {
  return deliverReport(`musicCoverCheckItemFinished(${id})`, async () => {
    const data = await fetchGraphQL<{ musicCoverCheckItemFinished: boolean }>(
      `mutation ($id: Int!, $outcome: MusicCoverCheckOutcome!, $cover: MusicFileCoverInput) {
        musicCoverCheckItemFinished(id: $id, outcome: $outcome, cover: $cover)
      }`,
      { id, outcome, cover },
    );
    return data.musicCoverCheckItemFinished;
  });
}
