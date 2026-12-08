import type { CueTrack } from '../music/cue-sheet';
import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

export interface MusicTorrentScanDetails {
  mediaSourceId: number;
  inputDir: string;
  files: string[];
}

export interface MusicScannedFile {
  relativePath: string;
  readable: boolean;
  durationMs: number | null;
  codec: string | null;
  discTag: number | null;
  trackTag: number | null;
  titleTag: string | null;
  cueTrackCount: number | null;
  cueTracks: CueTrack[] | null;
}

// Spec 131, REQ-7 NFR-4
export function musicTorrentScanDetails(mediaSourceId: number): Promise<MusicTorrentScanDetails> {
  return deliverReport(`musicTorrentScanDetails(${mediaSourceId})`, async () => {
    const data = await fetchGraphQL<{ musicTorrentScanDetails: MusicTorrentScanDetails }>(
      `query ($mediaSourceId: Int!) {
        musicTorrentScanDetails(mediaSourceId: $mediaSourceId) {
          mediaSourceId
          inputDir
          files
        }
      }`,
      { mediaSourceId },
    );
    return data.musicTorrentScanDetails;
  });
}

// Spec 131, NFR-3 NFR-4
export function musicTorrentScanStarted(mediaSourceId: number): Promise<boolean> {
  return deliverReport(`musicTorrentScanStarted(${mediaSourceId})`, async () => {
    const data = await fetchGraphQL<{ musicTorrentScanStarted: boolean }>(
      `mutation ($mediaSourceId: Int!) { musicTorrentScanStarted(mediaSourceId: $mediaSourceId) }`,
      { mediaSourceId },
    );
    return data.musicTorrentScanStarted;
  });
}

// Spec 131, REQ-7 NFR-4
export function musicTorrentScanned(mediaSourceId: number, files: MusicScannedFile[]): Promise<boolean> {
  const payload = files.map((file) => ({
    relativePath: file.relativePath,
    readable: file.readable,
    durationMs: file.durationMs,
    codec: file.codec,
    discTag: file.discTag,
    trackTag: file.trackTag,
    titleTag: file.titleTag,
    cueTrackCount: file.cueTrackCount,
    cueTracks:
      file.cueTracks?.map((track) => ({
        number: track.number,
        title: track.title,
        discNumber: track.discNumber,
        startFrame: track.startFrame,
        endFrame: track.endFrame,
        durationMs: track.durationMs,
      })) ?? null,
  }));
  return deliverReport(`musicTorrentScanned(${mediaSourceId})`, async () => {
    const data = await fetchGraphQL<{ musicTorrentScanned: boolean }>(
      `mutation ($mediaSourceId: Int!, $files: [MusicScannedFileInput!]!) {
        musicTorrentScanned(mediaSourceId: $mediaSourceId, files: $files)
      }`,
      { mediaSourceId, files: payload },
    );
    return data.musicTorrentScanned;
  });
}

// Spec 131, NFR-4
export function musicTorrentScanFailed(mediaSourceId: number, errorKey: string): Promise<boolean> {
  return deliverReport(`musicTorrentScanFailed(${mediaSourceId})`, async () => {
    const data = await fetchGraphQL<{ musicTorrentScanFailed: boolean }>(
      `mutation ($mediaSourceId: Int!, $errorKey: String!) {
        musicTorrentScanFailed(mediaSourceId: $mediaSourceId, errorKey: $errorKey)
      }`,
      { mediaSourceId, errorKey },
    );
    return data.musicTorrentScanFailed;
  });
}
