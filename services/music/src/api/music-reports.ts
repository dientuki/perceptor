import type { CandidateKind } from '../match/candidate';
import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

export type MusicTrackDownloadDetails = {
  id: number;
  artistName: string;
  trackArtistName: string | null;
  albumTitle: string;
  compilation: boolean;
  trackTitle: string;
  durationMs: number | null;
  isrcs: string[];
  youtubeVideoId: string | null;
  outputDir: string;
  youtubeCookies: string | null;
  matchOnly: boolean;
  recordingDisambiguation: string | null;
};

export type MusicCandidateInput = {
  videoId: string;
  title: string;
  channel: string | null;
  durationMs: number | null;
  kind: CandidateKind;
  score: number;
  passed: boolean;
  thumbnailUrl: string | null;
};

export type MusicDownloadedInput = {
  relativePath: string;
  container: string;
  codec: string;
  bitrateKbps: number | null;
  durationMs: number;
};

// Spec 126, REQ-12 NFR-3 NFR-5
export async function musicServiceStarted(ytDlpVersion: string): Promise<number> {
  return deliverReport('musicServiceStarted', async () => {
    const data = await fetchGraphQL<{ musicServiceStarted: number }>(
      `mutation ($ytDlpVersion: String!) { musicServiceStarted(ytDlpVersion: $ytDlpVersion) }`,
      { ytDlpVersion },
    );
    return data.musicServiceStarted;
  });
}

// Spec 126, REQ-12 REQ-14
export async function musicTrackDownloadDetails(id: number): Promise<MusicTrackDownloadDetails> {
  return deliverReport(`musicTrackDownloadDetails(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackDownloadDetails: MusicTrackDownloadDetails }>(
      `query ($id: Int!) {
        musicTrackDownloadDetails(id: $id) {
          id
          artistName
          trackArtistName
          albumTitle
          compilation
          trackTitle
          durationMs
          isrcs
          youtubeVideoId
          outputDir
          youtubeCookies
          matchOnly
          recordingDisambiguation
        }
      }`,
      { id },
    );
    return data.musicTrackDownloadDetails;
  });
}

// Spec 126, REQ-3 REQ-4
export async function musicTrackMatched(
  id: number,
  candidates: MusicCandidateInput[],
  chosenVideoId: string | null,
): Promise<boolean> {
  return deliverReport(`musicTrackMatched(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackMatched: boolean }>(
      `mutation ($id: Int!, $candidates: [MusicCandidateInput!]!, $chosenVideoId: String) {
        musicTrackMatched(id: $id, candidates: $candidates, chosenVideoId: $chosenVideoId)
      }`,
      { id, candidates, chosenVideoId },
    );
    return data.musicTrackMatched;
  });
}

// Spec 126, REQ-12
export async function musicTrackDownloadStarted(id: number): Promise<boolean> {
  return deliverReport(`musicTrackDownloadStarted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackDownloadStarted: boolean }>(
      `mutation ($id: Int!) { musicTrackDownloadStarted(id: $id) }`,
      { id },
    );
    return data.musicTrackDownloadStarted;
  });
}

// Spec 126, REQ-7
export async function musicTrackDownloadProgress(id: number, progress: number): Promise<boolean> {
  return deliverReport(`musicTrackDownloadProgress(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackDownloadProgress: boolean }>(
      `mutation ($id: Int!, $progress: Float!) { musicTrackDownloadProgress(id: $id, progress: $progress) }`,
      { id, progress },
    );
    return data.musicTrackDownloadProgress;
  });
}

// Spec 126, REQ-5
export async function musicTrackDownloaded(id: number, input: MusicDownloadedInput): Promise<boolean> {
  return deliverReport(`musicTrackDownloaded(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackDownloaded: boolean }>(
      `mutation ($id: Int!, $relativePath: String!, $container: String!, $codec: String!, $bitrateKbps: Int, $durationMs: Int!) {
        musicTrackDownloaded(id: $id, relativePath: $relativePath, container: $container, codec: $codec, bitrateKbps: $bitrateKbps, durationMs: $durationMs)
      }`,
      { id, ...input },
    );
    return data.musicTrackDownloaded;
  });
}

// Spec 126, REQ-4 REQ-8
export async function musicTrackDownloadFailed(
  id: number,
  errorKey: string,
  retryable: boolean,
): Promise<boolean> {
  return deliverReport(`musicTrackDownloadFailed(${id})`, async () => {
    const data = await fetchGraphQL<{ musicTrackDownloadFailed: boolean }>(
      `mutation ($id: Int!, $errorKey: String!, $retryable: Boolean!) {
        musicTrackDownloadFailed(id: $id, errorKey: $errorKey, retryable: $retryable)
      }`,
      { id, errorKey, retryable },
    );
    return data.musicTrackDownloadFailed;
  });
}

// Spec 126, REQ-13
export async function musicServiceBlocked(id: number, errorKey: string): Promise<boolean> {
  return deliverReport(`musicServiceBlocked(${id})`, async () => {
    const data = await fetchGraphQL<{ musicServiceBlocked: boolean }>(
      `mutation ($id: Int!, $errorKey: String!) { musicServiceBlocked(id: $id, errorKey: $errorKey) }`,
      { id, errorKey },
    );
    return data.musicServiceBlocked;
  });
}

export type YoutubePlaylistReadDetails = {
  id: number;
  youtubeReference: string;
  kind: 'PLAYLIST' | 'ALBUM' | 'DISC' | 'DISC_VIDEO';
  maxEntries: number;
};

export type YoutubePlaylistEntryInput = {
  position: number;
  videoId: string;
  title: string;
  artistLine: string;
  artistIsMusicArtist: boolean;
  durationMs: number | null;
};

export type YoutubePlaylistReadInput = {
  youtubePlaylistId: string;
  title: string;
  ownerName: string | null;
  coverUrl: string | null;
  albumTitle?: string;
  albumArtist?: string;
  entries: YoutubePlaylistEntryInput[];
  truncated: boolean;
};

// Spec 161, REQ-3
export async function youtubePlaylistReadDetails(id: number): Promise<YoutubePlaylistReadDetails> {
  return deliverReport(`youtubePlaylistReadDetails(${id})`, async () => {
    const data = await fetchGraphQL<{ youtubePlaylistReadDetails: YoutubePlaylistReadDetails }>(
      `query ($id: Int!) {
        youtubePlaylistReadDetails(id: $id) { id youtubeReference kind maxEntries }
      }`,
      { id },
    );
    return data.youtubePlaylistReadDetails;
  });
}

// Spec 161, REQ-3
export async function youtubePlaylistRead(id: number, playlist: YoutubePlaylistReadInput): Promise<boolean> {
  return deliverReport(`youtubePlaylistRead(${id})`, async () => {
    const data = await fetchGraphQL<{ youtubePlaylistRead: boolean }>(
      `mutation ($id: Int!, $playlist: YoutubePlaylistReadInput!) { youtubePlaylistRead(id: $id, playlist: $playlist) }`,
      { id, playlist },
    );
    return data.youtubePlaylistRead;
  });
}

// Spec 161, REQ-14
export async function youtubePlaylistReadFailed(id: number, errorKey: string, retryable: boolean): Promise<boolean> {
  return deliverReport(`youtubePlaylistReadFailed(${id})`, async () => {
    const data = await fetchGraphQL<{ youtubePlaylistReadFailed: boolean }>(
      `mutation ($id: Int!, $errorKey: String!, $retryable: Boolean!) {
        youtubePlaylistReadFailed(id: $id, errorKey: $errorKey, retryable: $retryable)
      }`,
      { id, errorKey, retryable },
    );
    return data.youtubePlaylistReadFailed;
  });
}

export type MusicDiscVideoDownloadDetails = {
  id: number;
  youtubeVideoId: string;
  outputDir: string;
  youtubeCookies: string | null;
};

export type MusicDiscVideoDownloadedInput = {
  relativePath: string;
  container: string;
  codec: string;
  bitrateKbps: number | null;
  durationMs: number | null;
};

// Spec 162, REQ-9
export async function musicDiscVideoDownloadDetails(id: number): Promise<MusicDiscVideoDownloadDetails> {
  return deliverReport(`musicDiscVideoDownloadDetails(${id})`, async () => {
    const data = await fetchGraphQL<{ musicDiscVideoDownloadDetails: MusicDiscVideoDownloadDetails }>(
      `query ($id: Int!) {
        musicDiscVideoDownloadDetails(id: $id) { id youtubeVideoId outputDir youtubeCookies }
      }`,
      { id },
    );
    return data.musicDiscVideoDownloadDetails;
  });
}

// Spec 162, REQ-9
export async function musicDiscVideoDownloadStarted(id: number): Promise<boolean> {
  return deliverReport(`musicDiscVideoDownloadStarted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicDiscVideoDownloadStarted: boolean }>(
      `mutation ($id: Int!) { musicDiscVideoDownloadStarted(id: $id) }`,
      { id },
    );
    return data.musicDiscVideoDownloadStarted;
  });
}

// Spec 162, REQ-9
export async function musicDiscVideoDownloadProgress(id: number, progress: number): Promise<boolean> {
  return deliverReport(`musicDiscVideoDownloadProgress(${id})`, async () => {
    const data = await fetchGraphQL<{ musicDiscVideoDownloadProgress: boolean }>(
      `mutation ($id: Int!, $progress: Float!) { musicDiscVideoDownloadProgress(id: $id, progress: $progress) }`,
      { id, progress },
    );
    return data.musicDiscVideoDownloadProgress;
  });
}

// Spec 162, REQ-9
export async function musicDiscVideoDownloaded(id: number, input: MusicDiscVideoDownloadedInput): Promise<boolean> {
  return deliverReport(`musicDiscVideoDownloaded(${id})`, async () => {
    const data = await fetchGraphQL<{ musicDiscVideoDownloaded: boolean }>(
      `mutation ($id: Int!, $relativePath: String!, $container: String!, $codec: String!, $bitrateKbps: Int, $durationMs: Int) {
        musicDiscVideoDownloaded(id: $id, relativePath: $relativePath, container: $container, codec: $codec, bitrateKbps: $bitrateKbps, durationMs: $durationMs)
      }`,
      { id, ...input },
    );
    return data.musicDiscVideoDownloaded;
  });
}

// Spec 162, REQ-9
export async function musicDiscVideoDownloadFailed(id: number, errorKey: string, retryable: boolean): Promise<boolean> {
  return deliverReport(`musicDiscVideoDownloadFailed(${id})`, async () => {
    const data = await fetchGraphQL<{ musicDiscVideoDownloadFailed: boolean }>(
      `mutation ($id: Int!, $errorKey: String!, $retryable: Boolean!) {
        musicDiscVideoDownloadFailed(id: $id, errorKey: $errorKey, retryable: $retryable)
      }`,
      { id, errorKey, retryable },
    );
    return data.musicDiscVideoDownloadFailed;
  });
}

export type YoutubeVideoChapterInput = { title: string; startMs: number };

export type YoutubeVideoReadInput = {
  youtubeVideoId: string;
  title: string;
  channelName: string | null;
  durationMs: number;
  isLive: boolean;
  chapters: YoutubeVideoChapterInput[];
  description: string;
};

// Spec 162, REQ-2
export async function youtubeVideoRead(id: number, video: YoutubeVideoReadInput): Promise<boolean> {
  return deliverReport(`youtubeVideoRead(${id})`, async () => {
    const data = await fetchGraphQL<{ youtubeVideoRead: boolean }>(
      `mutation ($id: Int!, $video: YoutubeVideoReadInput!) { youtubeVideoRead(id: $id, video: $video) }`,
      { id, video },
    );
    return data.youtubeVideoRead;
  });
}
