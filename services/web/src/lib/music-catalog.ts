import type {
  MusicAlbumSearchResult,
  MusicCatalogReference,
} from "@/types/music";

// Spec 140, REQ-7
export function musicCatalogKey({
  source,
  sourceId,
}: MusicCatalogReference): string {
  return `${source}:${sourceId}`;
}

// Spec 140, REQ-7
export function referenceOf({
  source,
  sourceId,
}: MusicCatalogReference): MusicCatalogReference {
  return { source, sourceId };
}

// Spec 140, REQ-5
export function musicBrainzAlbums(
  albums: MusicAlbumSearchResult[],
): MusicAlbumSearchResult[] {
  return albums.filter((album) => album.mbid !== null);
}
