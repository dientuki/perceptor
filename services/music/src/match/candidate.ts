export type CandidateKind = 'SONG' | 'VIDEO' | 'UPLOAD';

export type SearchCandidate = {
  videoId: string;
  title: string;
  channel: string | null;
  durationMs: number | null;
  kind: CandidateKind;
  thumbnailUrl: string | null;
};

export type TrackQuery = {
  artistName: string;
  trackTitle: string;
  albumTitle: string;
  durationMs: number | null;
};
