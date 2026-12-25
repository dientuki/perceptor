import { MusicCatalogSource, Prisma } from '@prisma/client';
import { normalizeArtistName } from './catalog/album-match';
import { CatalogTrackArtist } from './catalog/types';
import { effectiveArtistName, isJapanese } from './readable-names';
import { isVariousArtistsEntry } from './track-artists';

export interface DirectoryArtist {
  id: number;
  name: string;
  nameOverride?: string | null;
  mbid: string | null;
  catalogLinks?: { source: MusicCatalogSource; sourceId: string }[];
}

export interface CreditDirectory {
  byId: ReadonlyMap<number, DirectoryArtist>;
  byCatalogId: ReadonlyMap<string, DirectoryArtist>;
  byName: ReadonlyMap<string, readonly DirectoryArtist[]>;
}

// Spec 180, REQ-3
const SEPARATING_SOURCES: readonly MusicCatalogSource[] = [
  MusicCatalogSource.MUSICBRAINZ,
  MusicCatalogSource.DISCOGS,
];

function catalogKey(source: MusicCatalogSource, sourceId: string): string {
  return `${source}:${sourceId}`;
}

function catalogIds(artist: DirectoryArtist): [MusicCatalogSource, string][] {
  return [
    ...(artist.mbid
      ? [[MusicCatalogSource.MUSICBRAINZ, artist.mbid] as const]
      : []),
    ...(artist.catalogLinks ?? []).map(
      (link) => [link.source, link.sourceId] as const,
    ),
  ].map(([source, id]) => [source, id]);
}

function entryIds(entry: CatalogTrackArtist): [MusicCatalogSource, string][] {
  const ids: [MusicCatalogSource, string][] = [];
  if (entry.mbid) ids.push([MusicCatalogSource.MUSICBRAINZ, entry.mbid]);
  if (entry.sourceId) ids.push([entry.source, entry.sourceId]);
  return ids;
}

export function creditDirectory(
  artists: readonly DirectoryArtist[],
): CreditDirectory {
  const byId = new Map<number, DirectoryArtist>();
  const byCatalogId = new Map<string, DirectoryArtist>();
  const byName = new Map<string, DirectoryArtist[]>();
  for (const artist of artists) {
    byId.set(artist.id, artist);
    for (const [source, sourceId] of catalogIds(artist)) {
      byCatalogId.set(catalogKey(source, sourceId), artist);
    }
    const name = normalizeArtistName(artist.name);
    byName.set(name, [...(byName.get(name) ?? []), artist]);
  }
  return { byId, byCatalogId, byName };
}

export const EMPTY_CREDIT_DIRECTORY = creditDirectory([]);

export async function loadCreditDirectory(
  prisma: Pick<Prisma.TransactionClient, 'musicArtist'>,
): Promise<CreditDirectory> {
  return creditDirectory(
    await prisma.musicArtist.findMany({
      select: {
        id: true,
        name: true,
        nameOverride: true,
        mbid: true,
        catalogLinks: { select: { source: true, sourceId: true } },
      },
    }),
  );
}

// Spec 180, REQ-2
function holdsAnotherId(
  artist: DirectoryArtist,
  entry: CatalogTrackArtist,
): boolean {
  const held = catalogIds(artist);
  return entryIds(entry).some(([source, id]) => {
    const same = held.filter(([other]) => other === source);
    return same.length > 0 && same.every(([, otherId]) => otherId !== id);
  });
}

// Spec 180, REQ-1 REQ-2
function identify(
  entry: CatalogTrackArtist,
  link: { id: number } | null,
  directory: CreditDirectory,
): DirectoryArtist | null {
  const linked = link ? directory.byId.get(link.id) : undefined;
  if (linked && !holdsAnotherId(linked, entry)) return linked;

  const ids = entryIds(entry);
  if (ids.length > 0) {
    for (const [source, id] of ids) {
      const held = directory.byCatalogId.get(catalogKey(source, id));
      if (held) return held;
    }
    return null;
  }
  const namesakes = directory.byName.get(normalizeArtistName(entry.name)) ?? [];
  return namesakes.length === 1 ? namesakes[0] : null;
}

// Spec 180, REQ-3 REQ-4
export function creditName(
  entry: CatalogTrackArtist,
  link: { id: number } | null,
  directory: CreditDirectory,
): string {
  if (isVariousArtistsEntry(entry)) return entry.name;
  const artist = identify(entry, link, directory);
  const candidate = artist ? effectiveArtistName(artist) : entry.mainName;
  if (candidate === undefined) return entry.name;
  if (normalizeArtistName(candidate) === normalizeArtistName(entry.name)) {
    return candidate;
  }
  return isJapanese(entry.name) &&
    !isJapanese(candidate) &&
    SEPARATING_SOURCES.includes(entry.source)
    ? candidate
    : entry.name;
}
