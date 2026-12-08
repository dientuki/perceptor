import type { MusicFileTags } from '../music/write-tags';
import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

export interface MusicRetagItemDetails {
  id: number;
  outputRoot: string;
  relativePath: string;
  coverPath: string | null;
  coverSize: number;
  tags: MusicFileTags;
}

export type MusicRetagOutcome = 'RETAGGED' | 'MISSING' | 'FAILED';

// Spec 144, REQ-6 REQ-7
export function musicRetagItem(id: number): Promise<MusicRetagItemDetails> {
  return deliverReport(`musicRetagItem(${id})`, async () => {
    const data = await fetchGraphQL<{ musicRetagItem: MusicRetagItemDetails }>(
      `query ($id: Int!) {
        musicRetagItem(id: $id) {
          id
          outputRoot
          relativePath
          coverPath
          coverSize
          tags {
            title
            artist
            albumArtist
            album
            trackNumber
            trackTotal
            discNumber
            discTotal
            year
            genres
            isrc
            compilation
            recordingMbid
            releaseMbid
            releaseGroupMbid
            artistMbids
            albumArtistMbid
            provenanceProvider
            provenanceSource
            provenanceEncodedAt
            provenanceSourceQuality
          }
        }
      }`,
      { id },
    );
    return data.musicRetagItem;
  });
}

// Spec 144, REQ-9 NFR-4
export function musicRetagItemStarted(id: number): Promise<boolean> {
  return deliverReport(`musicRetagItemStarted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicRetagItemStarted: boolean }>(
      `mutation ($id: Int!) { musicRetagItemStarted(id: $id) }`,
      { id },
    );
    return data.musicRetagItemStarted;
  });
}

// Spec 144, REQ-9 REQ-10
export function musicRetagItemFinished(
  id: number,
  outcome: MusicRetagOutcome,
  reasonKey: string | null,
): Promise<boolean> {
  return deliverReport(`musicRetagItemFinished(${id})`, async () => {
    const data = await fetchGraphQL<{ musicRetagItemFinished: boolean }>(
      `mutation ($id: Int!, $outcome: MusicRetagOutcome!, $reasonKey: String) {
        musicRetagItemFinished(id: $id, outcome: $outcome, reasonKey: $reasonKey)
      }`,
      { id, outcome, reasonKey },
    );
    return data.musicRetagItemFinished;
  });
}
