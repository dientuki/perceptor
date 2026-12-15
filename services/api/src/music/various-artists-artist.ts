import { MusicCatalogSource } from '@prisma/client';
import { isVariousArtists } from '@/music-acquisition/library-path';
import { normalizeArtistName } from './catalog/album-match';

const VARIOUS_ARTISTS_NAME = normalizeArtistName('Various Artists');

export function isVariousArtistsArtist(artist: {
  name: string;
  mbid: string | null;
  catalogLinks: { source: MusicCatalogSource; sourceId: string }[];
}): boolean {
  return (
    isVariousArtists(artist.mbid) ||
    normalizeArtistName(artist.name) === VARIOUS_ARTISTS_NAME ||
    artist.catalogLinks.some(
      (link) =>
        link.source === MusicCatalogSource.MUSICBRAINZ &&
        isVariousArtists(link.sourceId),
    )
  );
}
