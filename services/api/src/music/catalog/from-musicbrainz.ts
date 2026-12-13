import { MusicCatalogSource } from '@prisma/client';
import { MbArtist, MbReleaseGroup, MbTrack } from '@/clients/musicbrainz/types';
import { isVariousArtists } from '@/music-acquisition/library-path';
import { coverUrl } from '../cover';
import { CatalogAlbum, CatalogAlbumSummary, CatalogArtist } from './types';

// https://musicbrainz.org/doc/MusicBrainz_Entity
const MUSICBRAINZ_SITE = 'https://musicbrainz.org';

export interface MusicBrainzAlbumContent {
  editionMbid: string;
  barcode: string | null;
  tracks: MbTrack[];
  // Spec 142, REQ-5
  country?: string | null;
}

// Spec 140, REQ-1
export function catalogArtistFromMusicBrainz(artist: MbArtist): CatalogArtist {
  return {
    ...artist,
    source: MusicCatalogSource.MUSICBRAINZ,
    sourceId: artist.mbid,
    sourceUrl: `${MUSICBRAINZ_SITE}/artist/${artist.mbid}`,
  };
}

// Spec 140, REQ-1
export function catalogAlbumFromMusicBrainz(
  group: MbReleaseGroup,
  content: MusicBrainzAlbumContent,
): CatalogAlbum {
  return {
    source: MusicCatalogSource.MUSICBRAINZ,
    sourceId: group.mbid,
    sourceUrl: `${MUSICBRAINZ_SITE}/release-group/${group.mbid}`,
    mbid: group.mbid,
    editionMbid: content.editionMbid,
    title: group.title,
    primaryType: group.primaryType,
    secondaryTypes: group.secondaryTypes,
    firstReleaseDate: group.firstReleaseDate,
    barcode: content.barcode,
    coverUrl: coverUrl(group.mbid),
    coverOriginalUrl: null,
    genres: group.genres,
    tracks: content.tracks,
    // Spec 154, REQ-2
    compilation: isVariousArtists(group.artistMbid),
  };
}

// Spec 140, REQ-4
export function catalogSummaryFromMusicBrainz(
  group: MbReleaseGroup,
): CatalogAlbumSummary {
  const {
    tracks: _tracks,
    editionMbid: _editionMbid,
    ...album
  } = catalogAlbumFromMusicBrainz(group, {
    editionMbid: '',
    barcode: null,
    tracks: [],
  });
  return {
    ...album,
    artistName: group.artistName,
    artistSourceId: group.artistMbid,
    artistMbid: group.artistMbid,
    year: group.year,
  };
}
