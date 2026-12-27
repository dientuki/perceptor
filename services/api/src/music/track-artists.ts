import { MusicCatalogSource, Prisma } from '@prisma/client';
import { isVariousArtists } from '@/music-acquisition/library-path';
import { normalizeArtistName } from './catalog/album-match';
import { CatalogTrackArtist } from './catalog/types';

// Spec 154, REQ-10
const SPOTIFY_ARTIST_JOIN = /, /u;
const VARIOUS_ARTISTS_NAME = normalizeArtistName('Various Artists');

export interface KnownArtist {
  id: number;
  name: string;
  mbid: string | null;
  catalogLinks: { source: MusicCatalogSource; sourceId: string }[];
}

export type TrackArtistResolution =
  | { outcome: 'found'; artistId: number }
  | { outcome: 'ambiguous' }
  | { outcome: 'missing' };

// Spec 154, REQ-10
export function splitSpotifyArtistLine(rawLine: string): CatalogTrackArtist[] {
  return rawLine
    .split(SPOTIFY_ARTIST_JOIN)
    .map((name) => name.replace(/\s/gu, ' ').trim())
    .filter((name) => name !== '')
    .map((name) => ({
      name,
      mbid: null,
      source: MusicCatalogSource.SPOTIFY,
      sourceId: null,
    }));
}

// Spec 154, REQ-10
export function wholeCredit(
  credit: string | null | undefined,
  source: MusicCatalogSource,
  sourceId: string | null,
): CatalogTrackArtist[] {
  const name = credit?.trim() ?? '';
  return name === '' ? [] : [{ name, mbid: null, source, sourceId }];
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

export function parseCreditedArtists(
  value: Prisma.JsonValue | undefined,
): CatalogTrackArtist[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item))
      return [];
    const { name, mbid, source, sourceId, mainName } = item;
    if (typeof name !== 'string' || name === '') return [];
    if (typeof source !== 'string' || !(source in MusicCatalogSource))
      return [];
    return [
      {
        name,
        mbid: optionalString(mbid),
        source: source as MusicCatalogSource,
        sourceId: optionalString(sourceId),
        // Spec 180, NFR-2
        ...(typeof mainName === 'string' && mainName !== '' && { mainName }),
      },
    ];
  });
}

export function isVariousArtistsEntry(entry: CatalogTrackArtist): boolean {
  return (
    isVariousArtists(entry.mbid) ||
    normalizeArtistName(entry.name) === VARIOUS_ARTISTS_NAME
  );
}

// Spec 154, REQ-11
export function resolveTrackArtist(
  entry: CatalogTrackArtist,
  known: readonly KnownArtist[],
): TrackArtistResolution {
  const linked = (source: MusicCatalogSource, sourceId: string) =>
    known.find((artist) =>
      artist.catalogLinks.some(
        (link) => link.source === source && link.sourceId === sourceId,
      ),
    );
  const byId =
    (entry.mbid
      ? (known.find((artist) => artist.mbid === entry.mbid) ??
        linked(MusicCatalogSource.MUSICBRAINZ, entry.mbid))
      : undefined) ??
    (entry.sourceId ? linked(entry.source, entry.sourceId) : undefined);
  if (byId) return { outcome: 'found', artistId: byId.id };

  const wanted = normalizeArtistName(entry.name);
  const namesakes = known.filter(
    (artist) => normalizeArtistName(artist.name) === wanted,
  );
  if (namesakes.length > 1) return { outcome: 'ambiguous' };
  return namesakes.length === 1
    ? { outcome: 'found', artistId: namesakes[0].id }
    : { outcome: 'missing' };
}
