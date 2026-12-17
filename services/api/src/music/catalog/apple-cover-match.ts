import { artworkAtSide } from '@/clients/itunes/mappers';
import { normalizeAlbumTitle, normalizeArtistName } from './album-match';

export interface AppleCoverAlbum {
  catalogTitle: string;
  artistName: string;
  trackCount: number;
}

export interface AppleCoverCandidate {
  title: string;
  artistName: string;
  trackCount?: number;
  coverOriginalUrl: string | null;
}

const NORMALIZED_SIDE = 100;

// Spec 174, REQ-3
export function matchAppleCover(
  album: AppleCoverAlbum,
  results: AppleCoverCandidate[],
): AppleCoverCandidate | null {
  const artist = normalizeArtistName(album.artistName);
  const title = normalizeAlbumTitle(album.catalogTitle);
  const passing = results.filter(
    (result) =>
      result.coverOriginalUrl !== null &&
      normalizeArtistName(result.artistName) === artist &&
      normalizeAlbumTitle(result.title) === title &&
      result.trackCount === album.trackCount,
  );
  if (passing.length === 0) return null;
  const images = new Set(
    passing.map((result) =>
      artworkAtSide(result.coverOriginalUrl as string, NORMALIZED_SIDE),
    ),
  );
  return images.size === 1 ? passing[0] : null;
}
