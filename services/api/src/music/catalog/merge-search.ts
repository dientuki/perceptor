import { MusicCatalogSource } from '@prisma/client';
import { sameAlbum } from './album-match';
import {
  CATALOG_SOURCE_PRIORITY,
  CatalogAlbumSummary,
  CatalogArtist,
} from './types';

export interface SourceSearchRows {
  source: MusicCatalogSource;
  artists: CatalogArtist[];
  albums: CatalogAlbumSummary[];
}

export interface StoredArtistLink {
  artistId: number;
  source: MusicCatalogSource;
  sourceId: string;
}

// Spec 140, REQ-5
export interface MergedRow<T> {
  primary: T;
  members: T[];
  alsoIn: MusicCatalogSource[];
}

type CatalogRow = { source: MusicCatalogSource; sourceId: string };

export function referenceKey(row: CatalogRow): string {
  return `${row.source}:${row.sourceId}`;
}

function merge<T extends CatalogRow>(
  rows: T[],
  matches: (members: T[], row: T) => boolean,
): MergedRow<T>[] {
  const groups: T[][] = [];
  for (const row of rows) {
    const group = groups.find((members) => matches(members, row));
    if (group) group.push(row);
    else groups.push([row]);
  }
  return groups.map((members) => {
    const [primary] = members;
    const others = new Set(members.map((member) => member.source));
    others.delete(primary.source);
    return {
      primary,
      members,
      alsoIn: CATALOG_SOURCE_PRIORITY.filter((source) => others.has(source)),
    };
  });
}

function byPriority(rows: SourceSearchRows[]): SourceSearchRows[] {
  return [...rows].sort(
    (a, b) =>
      CATALOG_SOURCE_PRIORITY.indexOf(a.source) -
      CATALOG_SOURCE_PRIORITY.indexOf(b.source),
  );
}

// Spec 140, REQ-5
export function mergeArtists(
  rows: SourceSearchRows[],
  links: StoredArtistLink[],
): MergedRow<CatalogArtist>[] {
  const artistOf = new Map(
    links.map((link) => [referenceKey(link), link.artistId]),
  );
  return merge(
    byPriority(rows).flatMap((source) => source.artists),
    (members, row) => {
      const artistId = artistOf.get(referenceKey(row));
      return (
        artistId !== undefined &&
        artistOf.get(referenceKey(members[0])) === artistId
      );
    },
  );
}

// Spec 140, REQ-5
export function mergeAlbums(
  rows: SourceSearchRows[],
): MergedRow<CatalogAlbumSummary>[] {
  return merge(
    byPriority(rows).flatMap((source) => source.albums),
    (members, row) =>
      members.some(
        (member) => member.source !== row.source && sameAlbum(member, row),
      ),
  );
}
