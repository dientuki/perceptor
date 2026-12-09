import { CatalogTrack } from './catalog/types';

export const SPOTIFY_ALBUM_TRACKS = 'SPOTIFY_ALBUM_TRACKS';

// Spec 148, REQ-4
export interface SpotifyAlbumTracks {
  tracksOf(spotifyId: string): Promise<CatalogTrack[]>;
}
