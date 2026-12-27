import { MusicCatalogSource } from '@prisma/client';

// Spec 140, REQ-8
export interface CatalogGenre {
  name: string;
  votes: number;
}

export interface CatalogArtist {
  source: MusicCatalogSource;
  sourceId: string;
  sourceUrl: string | null;
  mbid: string | null;
  name: string;
  sortName: string;
  disambiguation: string | null;
  artistType: string | null;
  country: string | null;
  genres: CatalogGenre[];
}

// Spec 154, REQ-10
export interface CatalogTrackArtist {
  name: string;
  mbid: string | null;
  source: MusicCatalogSource;
  sourceId: string | null;
  // Spec 180, REQ-4 NFR-2
  mainName?: string;
}

export interface CatalogTrack {
  recordingMbid: string | null;
  discNumber: number;
  position: number;
  title: string;
  durationMs: number | null;
  artistCredit: string | null;
  artistMbids: string[];
  // Spec 154, REQ-10
  artists: CatalogTrackArtist[];
  // Spec 139, REQ-5
  recordingDisambiguation: string | null;
  // Spec 142, REQ-7 REQ-12
  sourceTrackId?: string | null;
}

export interface CatalogAlbum {
  source: MusicCatalogSource;
  sourceId: string;
  sourceUrl: string | null;
  mbid: string | null;
  editionMbid: string | null;
  title: string;
  primaryType: string | null;
  secondaryTypes: string[];
  firstReleaseDate: string | null;
  barcode: string | null;
  coverUrl: string | null;
  coverOriginalUrl: string | null;
  genres: CatalogGenre[];
  tracks: CatalogTrack[];
  // Spec 154, REQ-2
  compilation: boolean;
  // Spec 142, REQ-5 REQ-6
  storefront?: string;
  trackCount?: number;
}

// Spec 140, REQ-4 REQ-12
export type CatalogAlbumSummary = Omit<
  CatalogAlbum,
  'tracks' | 'editionMbid' | 'compilation'
> & {
  compilation?: boolean;
  artistName: string;
  artistSourceId: string | null;
  artistMbid: string | null;
  year: number | null;
};

// Spec 140, REQ-8 REQ-10
export type CatalogAlbumDetail = CatalogAlbum & {
  artistName: string;
  artistSourceId: string;
};

// Spec 142, REQ-11
export type ExternalCatalogSource = Exclude<
  MusicCatalogSource,
  'MUSICBRAINZ' | 'SPOTIFY'
>;

export function isExternalCatalogSource(
  source: MusicCatalogSource,
): source is ExternalCatalogSource {
  return (
    source === MusicCatalogSource.DISCOGS ||
    source === MusicCatalogSource.ITUNES
  );
}

// Spec 142, REQ-5
export const DEFAULT_STOREFRONT = 'US';

// Spec 142, REQ-12
export interface CatalogSong {
  collectionId: string;
  sourceTrackId: string;
  title: string;
  collectionTitle: string;
  artistName: string;
  artistSourceId: string | null;
  discNumber: number;
  position: number;
  durationMs: number | null;
  compilation?: boolean;
}

// Spec 142, REQ-1
export const CATALOG_SOURCE_PRIORITY: readonly MusicCatalogSource[] = [
  MusicCatalogSource.ITUNES,
  MusicCatalogSource.MUSICBRAINZ,
  MusicCatalogSource.DISCOGS,
];

export const CATALOG_SOURCE_NAMES: Record<MusicCatalogSource, string> = {
  MUSICBRAINZ: 'MusicBrainz',
  DISCOGS: 'Discogs',
  ITUNES: 'Apple Music',
  SPOTIFY: 'Spotify',
};

export interface CatalogSourceFailure {
  source: MusicCatalogSource;
  reason: 'unavailable' | 'unauthorized' | 'not_found';
}

// Spec 140, REQ-8
export function rankedGenres(names: readonly string[]): CatalogGenre[] {
  const unique = [
    ...new Set(names.map((name) => name.trim()).filter((name) => name !== '')),
  ];
  return unique.map((name, index) => ({ name, votes: unique.length - index }));
}
