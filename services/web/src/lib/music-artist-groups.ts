import type { MusicAlbumSummary, MusicArtistAlbum } from "@/types/music";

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

type Sortable = Pick<
  MusicArtistAlbum,
  "firstReleaseDate" | "year" | "title" | "id"
>;

function releaseKey(album: Sortable): string | null {
  const date = album.firstReleaseDate;
  if (date) {
    if (/^\d{4}$/.test(date)) return `${date}-01-01`;
    if (/^\d{4}-\d{2}$/.test(date)) return `${date}-01`;
    if (/^\d{4}-\d{2}-\d{2}/.test(date)) return date.slice(0, 10);
  }
  return album.year === null
    ? null
    : `${String(album.year).padStart(4, "0")}-01-01`;
}

// Spec 125, REQ-13
export function compareNewestFirst(a: Sortable, b: Sortable): number {
  const keyA = releaseKey(a);
  const keyB = releaseKey(b);
  if (keyA !== keyB) {
    if (keyA === null) return 1;
    if (keyB === null) return -1;
    return keyA < keyB ? 1 : -1;
  }
  const byTitle = a.title.localeCompare(b.title, undefined, {
    sensitivity: "base",
  });
  if (byTitle !== 0) return byTitle;
  return a.id.localeCompare(b.id);
}

export function groupAlbums(
  albums: MusicArtistAlbum[],
): [AlbumGroup, MusicArtistAlbum[]][] {
  return ALBUM_GROUPS.map((group): [AlbumGroup, MusicArtistAlbum[]] => [
    group,
    albums
      .filter((album) => groupOf(album.primaryType) === group)
      .sort(compareNewestFirst),
  ]).filter(([, list]) => list.length > 0);
}
