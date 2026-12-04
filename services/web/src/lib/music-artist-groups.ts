import type { MusicAlbumSummary } from "@/types/music";

export const ALBUM_GROUPS = ["album", "ep", "single", "other"] as const;
export type AlbumGroup = (typeof ALBUM_GROUPS)[number];

// Spec 125, REQ-12 REQ-13
export function isDownloadedAlbum(album: MusicAlbumSummary): boolean {
  return album.inLibrary && album.status === "COMPLETED";
}

export function groupOf(primaryType: string | null): AlbumGroup {
  switch (primaryType?.toLowerCase()) {
    case "album":
      return "album";
    case "ep":
      return "ep";
    case "single":
      return "single";
    default:
      return "other";
  }
}

export function groupAlbums(
  albums: MusicAlbumSummary[],
): [AlbumGroup, MusicAlbumSummary[]][] {
  return ALBUM_GROUPS.map((group): [AlbumGroup, MusicAlbumSummary[]] => [
    group,
    albums
      .filter((album) => groupOf(album.primaryType) === group)
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0)),
  ]).filter(([, list]) => list.length > 0);
}
