import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

export interface MusicAlbumRenameDetails {
  retagId: number;
  outputRoot: string;
  fromRelative: string;
  toRelative: string;
  musicRelative: string;
  moveParent: boolean;
}

// The worker never sends UNCHANGED: api settles a same-name rename itself.
export type MusicAlbumRenameOutcome = 'RENAMED' | 'FAILED';

// Spec 144, REQ-19 NFR-8
export function musicAlbumRename(retagId: number): Promise<MusicAlbumRenameDetails> {
  return deliverReport(`musicAlbumRename(${retagId})`, async () => {
    const data = await fetchGraphQL<{ musicAlbumRename: MusicAlbumRenameDetails }>(
      `query ($retagId: Int!) {
        musicAlbumRename(retagId: $retagId) {
          retagId
          outputRoot
          fromRelative
          toRelative
          musicRelative
          moveParent
        }
      }`,
      { retagId },
    );
    return data.musicAlbumRename;
  });
}

// Spec 144, REQ-19 NFR-8
export function musicAlbumRenamed(
  retagId: number,
  outcome: MusicAlbumRenameOutcome,
  reasonKey: string | null,
): Promise<boolean> {
  return deliverReport(`musicAlbumRenamed(${retagId})`, async () => {
    const data = await fetchGraphQL<{ musicAlbumRenamed: boolean }>(
      `mutation ($retagId: Int!, $outcome: MusicAlbumRenameOutcome!, $reasonKey: String) {
        musicAlbumRenamed(retagId: $retagId, outcome: $outcome, reasonKey: $reasonKey)
      }`,
      { retagId, outcome, reasonKey },
    );
    return data.musicAlbumRenamed;
  });
}
