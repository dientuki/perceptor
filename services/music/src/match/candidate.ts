export type CandidateKind = 'SONG' | 'VIDEO' | 'UPLOAD';

export type SearchCandidate = {
  videoId: string;
  title: string;
  channel: string | null;
  durationMs: number | null;
  kind: CandidateKind;
  thumbnailUrl: string | null;
  album?: string | null;
};

export type TrackQuery = {
  artistName: string;
  trackArtistName?: string | null;
  trackTitle: string;
  albumTitle: string;
  durationMs: number | null;
  recordingDisambiguation?: string | null;
  compilation?: boolean;
};
