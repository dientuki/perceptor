import type { MusicAlbumSummary, MusicArtistAlbum } from "@/types/music";

export const ALBUM_GROUPS = ["album", "ep", "single", "compilation", "other"] as const;
export type AlbumGroup = (typeof ALBUM_GROUPS)[number];

// Spec 125, REQ-12 REQ-13
export function isDownloadedAlbum(album: MusicAlbumSummary): boolean {
  return album.inLibrary && album.status === "COMPLETED";
}

export function groupOf(
  album: Pick<MusicArtistAlbum, "primaryType" | "secondaryTypes" | "compilation">,
): AlbumGroup {
  if (
    album.compilation ||
    album.secondaryTypes.some((type) => type.toLowerCase() === "compilation")
  ) {
    return "compilation";
  }
  switch (album.primaryType?.toLowerCase()) {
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
  return String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
}

export function groupAlbums(
  albums: MusicArtistAlbum[],
): [AlbumGroup, MusicArtistAlbum[]][] {
  return ALBUM_GROUPS.map((group): [AlbumGroup, MusicArtistAlbum[]] => [
    group,
    albums
      .filter((album) => groupOf(album) === group)
      .sort(compareNewestFirst),
  ]).filter(([, list]) => list.length > 0);
}
