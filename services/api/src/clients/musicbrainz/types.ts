import type { CatalogTrackArtist } from '@/music/catalog/types';

// https://musicbrainz.org/doc/MusicBrainz_API

export interface MbRawGenre {
  name: string;
  count?: number;
}

export interface MbRawUrlRelations {
  relations?: { url?: { resource?: string } }[];
}

export interface MbRawArtist {
  id: string;
  name: string;
  'sort-name'?: string;
  disambiguation?: string;
  type?: string | null;
  country?: string | null;
  genres?: MbRawGenre[];
  aliases?: { name: string; locale?: string | null; primary?: boolean | null }[];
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
  disambiguation?: string;
  isrcs?: string[];
  'artist-credit'?: MbRawArtistCredit[];
}

export interface MbRawRecordingRelease {
  id: string;
  status?: string | null;
  date?: string;
  'release-group'?: {
    id: string;
    'primary-type'?: string | null;
    'secondary-types'?: string[];
    'first-release-date'?: string;
  };
}

export interface MbRawSearchRecording extends MbRawRecording {
  releases?: MbRawRecordingRelease[];
}

export interface MbRawRecordingSearch {
  recordings: MbRawSearchRecording[];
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
  'artist-credit'?: MbRawArtistCredit[];
}

export interface MbRawReleaseSearch {
  releases?: MbRawRelease[];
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
  firstArtistName?: string | null;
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
  // Spec 142, REQ-8
  barcode?: string | null;
}

// Spec 142, REQ-26
export interface MbReleaseSearchHit extends MbEdition {
  releaseGroupMbid: string;
  artistMbid: string | null;
  artistName: string;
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
  // Spec 154, REQ-10
  artists: CatalogTrackArtist[];
  // Spec 139, REQ-5
  recordingDisambiguation: string | null;
}

// Spec 129, REQ-4
export interface MbRecordingRelease {
  mbid: string;
  status: string | null;
  date: string | null;
  releaseGroupMbid: string;
  primaryType: string | null;
  secondaryTypes: string[];
  firstReleaseDate: string | null;
}

export interface MbRecording {
  mbid: string;
  title: string;
  disambiguation: string | null;
  durationMs: number | null;
  artistCredit: string;
  firstArtistName: string | null;
  releases: MbRecordingRelease[];
}

export interface MbReleaseDetail {
  mbid: string;
  title: string;
  releaseGroupMbid: string | null;
  barcode: string | null;
  tracks: MbTrack[];
}
