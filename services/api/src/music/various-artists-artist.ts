import { MusicCatalogSource } from '@prisma/client';
import { isVariousArtists } from '@/music-acquisition/library-path';
import { normalizeArtistName } from './catalog/album-match';

const VARIOUS_ARTISTS_NAME = normalizeArtistName('Various Artists');
// Spec 171, REQ-14
const DISCOGS_VARIOUS_ID = '194';
const DISCOGS_VARIOUS_NAME = normalizeArtistName('Various');

// Spec 171, REQ-14
export function isVariousArtistsArtist(artist: {
  name: string;
  mbid: string | null;
  source?: MusicCatalogSource;
  sourceId?: string | null;
  catalogLinks: { source: MusicCatalogSource; sourceId: string }[];
}): boolean {
  return (
    isVariousArtists(artist.mbid) ||
    normalizeArtistName(artist.name) === VARIOUS_ARTISTS_NAME ||
    (artist.source === MusicCatalogSource.DISCOGS &&
      (artist.sourceId === DISCOGS_VARIOUS_ID ||
        normalizeArtistName(artist.name) === DISCOGS_VARIOUS_NAME)) ||
    artist.catalogLinks.some(
      (link) =>
        (link.source === MusicCatalogSource.MUSICBRAINZ &&
          isVariousArtists(link.sourceId)) ||
        (link.source === MusicCatalogSource.DISCOGS &&
          link.sourceId === DISCOGS_VARIOUS_ID),
    )
  );
}
