import type { MusicFileTags } from '../music/write-tags';
import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';
import type { MusicFileCover } from './music-file-cover';

export interface MusicFileDetails {
  id: number;
  inputPath: string;
  outputRoot: string;
  relativeStem: string;
  heldPrefixes: string[];
  coverPath: string | null;
  coverSize: number;
  coverQuality: number;
  tags: MusicFileTags;
}

// Spec 128, NFR-1 NFR-5; Spec 138, NFR-3; Spec 153, REQ-2
export function musicFileDetails(id: number): Promise<MusicFileDetails> {
  return deliverReport(`musicFileDetails(${id})`, async () => {
    const data = await fetchGraphQL<{ musicFileDetails: MusicFileDetails }>(
      `query ($id: Int!) {
        musicFileDetails(id: $id) {
          id
          inputPath
          outputRoot
          relativeStem
          heldPrefixes
          coverPath
          coverSize
          coverQuality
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
    return data.musicFileDetails;
  });
}

// Spec 128, NFR-4 NFR-5
export function musicFileStarted(id: number): Promise<boolean> {
  return deliverReport(`musicFileStarted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicFileStarted: boolean }>(
      `mutation ($id: Int!) { musicFileStarted(id: $id) }`,
      { id },
    );
    return data.musicFileStarted;
  });
}

export type MusicLoudnessOutcome = 'WRITTEN' | 'SILENT' | 'FAILED';

// Spec 128, REQ-2 REQ-10 NFR-5; Spec 178, REQ-6; Spec 182, REQ-3
export function musicTrackFiled(
  id: number,
  relativePath: string,
  adopted: boolean,
  loudness: MusicLoudnessOutcome | null,
  cover: MusicFileCover | null,
): Promise<boolean> {
  return deliverReport(`musicTrackFiled(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackFiled: boolean }>(
      `mutation ($id: Int!, $relativePath: String!, $adopted: Boolean!, $loudness: MusicLoudnessOutcome, $cover: MusicFileCoverInput) {
        musicTrackFiled(id: $id, relativePath: $relativePath, adopted: $adopted, loudness: $loudness, cover: $cover)
      }`,
      { id, relativePath, adopted, loudness, cover },
    );
    return data.musicTrackFiled;
  });
}

// Spec 128, REQ-2 NFR-5
export function musicFileFailed(id: number, errorKey: string, retryable: boolean): Promise<boolean> {
  return deliverReport(`musicFileFailed(${id})`, async () => {
    const data = await fetchGraphQL<{ musicFileFailed: boolean }>(
      `mutation ($id: Int!, $errorKey: String!, $retryable: Boolean!) {
        musicFileFailed(id: $id, errorKey: $errorKey, retryable: $retryable)
      }`,
      { id, errorKey, retryable },
    );
    return data.musicFileFailed;
  });
}
