// https://musicbrainz.org/doc/MusicBrainz_API

export interface MbRawGenre {
  name: string;
  count?: number;
}

export interface MbRawArtist {
  id: string;
  name: string;
  'sort-name'?: string;
  disambiguation?: string;
  type?: string | null;
  country?: string | null;
  genres?: MbRawGenre[];
}

export interface MbRawArtistCredit {
  name: string;
  joinphrase?: string;
  artist: { id: string; name: string };
}

export interface MbRawReleaseGroup {
  id: string;
  title: string;
  'primary-type'?: string | null;
  'secondary-types'?: string[];
  'first-release-date'?: string;
  'artist-credit'?: MbRawArtistCredit[];
  genres?: MbRawGenre[];
}

export interface MbRawRecording {
  id: string;
  title: string;
  length?: number | null;
  isrcs?: string[];
  'artist-credit'?: MbRawArtistCredit[];
}

export interface MbRawTrack {
  position: number;
  title: string;
  length?: number | null;
  'artist-credit'?: MbRawArtistCredit[];
  recording: MbRawRecording;
}

export interface MbRawMedium {
  position?: number;
  format?: string | null;
  'track-count': number;
  tracks?: MbRawTrack[];
}

export interface MbRawRelease {
  id: string;
  title: string;
  status?: string | null;
  date?: string;
  country?: string | null;
  disambiguation?: string;
  barcode?: string | null;
  media?: MbRawMedium[];
  'release-group'?: { id: string };
}

export interface MbRawArtistSearch {
  artists: MbRawArtist[];
}

export interface MbRawReleaseGroupSearch {
  'release-groups': MbRawReleaseGroup[];
}

export interface MbRawReleaseGroupBrowse {
  'release-group-count': number;
  'release-group-offset': number;
  'release-groups': MbRawReleaseGroup[];
}

export interface MbRawReleaseBrowse {
  'release-count': number;
  'release-offset': number;
  releases: MbRawRelease[];
}

export interface MbGenre {
  name: string;
  votes: number;
}

export interface MbArtist {
  mbid: string;
  name: string;
  sortName: string;
  disambiguation: string | null;
  artistType: string | null;
  country: string | null;
  genres: MbGenre[];
}

export interface MbReleaseGroup {
  mbid: string;
  title: string;
  primaryType: string | null;
  secondaryTypes: string[];
  firstReleaseDate: string | null;
  year: number | null;
  artistMbid: string | null;
  artistName: string;
  genres: MbGenre[];
}

export interface MbEdition {
  mbid: string;
  title: string;
  status: string | null;
  date: string | null;
  country: string | null;
  format: string | null;
  trackCount: number;
  disambiguation: string | null;
}

export interface MbTrack {
  recordingMbid: string;
  discNumber: number;
  position: number;
  title: string;
  durationMs: number | null;
  isrcs: string[];
  artistCredit: string | null;
  artistMbids: string[];
}

export interface MbReleaseDetail {
  mbid: string;
  title: string;
  releaseGroupMbid: string | null;
  barcode: string | null;
  tracks: MbTrack[];
}
