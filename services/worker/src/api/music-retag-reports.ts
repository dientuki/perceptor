import type { MusicFileTags } from '../music/write-tags';
import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';
import type { MusicFileCover } from './music-file-cover';

export interface MusicRetagItemDetails {
  id: number;
  outputRoot: string;
  relativePath: string;
  coverPath: string | null;
  coverSize: number;
  coverQuality: number;
  coverOnly: boolean;
  coverCopyFrom?: string | null;
  coverCandidates?: string[];
  renameTo?: string | null;
  tags: MusicFileTags;
}

export type MusicRetagOutcome = 'RETAGGED' | 'MISSING' | 'FAILED' | 'NO_COVER';

// Spec 144, REQ-6 REQ-7; Spec 153, REQ-2 REQ-6 REQ-14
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
          coverQuality
          coverOnly
          coverCopyFrom
          coverCandidates
          renameTo
          tags {
            title
            artist
            artists
            albumArtist
            album
            trackNumber
            trackTotal
            discNumber
            discTotal
            year
            genres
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

// Spec 153, REQ-7 NFR-4
export function stageMusicRetagCover(id: number): Promise<string | null> {
  return deliverReport(`stageMusicRetagCover(${id})`, async () => {
    const data = await fetchGraphQL<{ stageMusicRetagCover: string | null }>(
      `mutation ($id: Int!) { stageMusicRetagCover(id: $id) }`,
      { id },
    );
    return data.stageMusicRetagCover;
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

// Spec 144, REQ-9 REQ-10; Spec 173, REQ-11; Spec 182, REQ-3
export function musicRetagItemFinished(
  id: number,
  outcome: MusicRetagOutcome,
  reasonKey: string | null,
  renamedTo: string | null = null,
  cover: MusicFileCover | null = null,
): Promise<boolean> {
  return deliverReport(`musicRetagItemFinished(${id})`, async () => {
    const data = await fetchGraphQL<{ musicRetagItemFinished: boolean }>(
      `mutation ($id: Int!, $outcome: MusicRetagOutcome!, $reasonKey: String, $renamedTo: String, $cover: MusicFileCoverInput) {
        musicRetagItemFinished(id: $id, outcome: $outcome, reasonKey: $reasonKey, renamedTo: $renamedTo, cover: $cover)
      }`,
      { id, outcome, reasonKey, renamedTo, cover },
    );
    return data.musicRetagItemFinished;
  });
}
