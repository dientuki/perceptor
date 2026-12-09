import { MusicCatalogSource, Prisma } from '@prisma/client';
import { CatalogGenre, CatalogTrack } from './catalog/types';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';

export const GENRE_INCLUDE = {
  genres: { select: { votes: true, genre: { select: { name: true } } } },
} as const;

// Spec 144, REQ-2
export const ALBUM_GENRE_INCLUDE = {
  ...GENRE_INCLUDE,
  genreOverrides: { select: { position: true, genre: { select: { name: true } } } },
} as const;

export type MusicAlbumRow = Prisma.MusicAlbumGetPayload<{ include: typeof ALBUM_GENRE_INCLUDE }>;
export type MusicArtistRow = Prisma.MusicArtistGetPayload<{ include: typeof GENRE_INCLUDE }>;
export type MusicTrackRow = Prisma.MusicTrackGetPayload<object>;

export function jsonStrings(value: Prisma.JsonValue): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export function catalogSources(value: Prisma.JsonValue): MusicCatalogSource[] {
  return jsonStrings(value).filter((v): v is MusicCatalogSource => v in MusicCatalogSource);
}

function genreNames(row: { genres: { votes: number; genre: { name: string } }[] }): string[] {
  return [...row.genres]
    .sort(
      (a, b) =>
        b.votes - a.votes ||
        (a.genre.name < b.genre.name ? -1 : a.genre.name > b.genre.name ? 1 : 0),
    )
    .map((link) => link.genre.name);
}

export function yearOf(date: string | null): number | null {
  return date === null ? null : Number(date.slice(0, 4));
}

export function toMusicAlbum(row: MusicAlbumRow): MusicAlbum {
  // Spec 144, REQ-2
  const edited = [...(row.genreOverrides ?? [])].sort((a, b) => a.position - b.position);
  return {
    id: row.id,
    mbid: row.mbid,
    source: row.source,
    sourceId: row.sourceId,
    sourceUrl: row.sourceUrl,
    enrichedFrom: catalogSources(row.enrichedFrom),
    title: row.title,
    artistId: row.artistId,
    primaryType: row.primaryType,
    secondaryTypes: jsonStrings(row.secondaryTypes),
    firstReleaseDate: row.firstReleaseDate,
    year: yearOf(row.firstReleaseDate),
    coverUrl: row.coverUrl,
    genres: edited.length > 0 ? edited.map((link) => link.genre.name) : genreNames(row),
    genresEdited: edited.length > 0,
    editionMbid: row.editionMbid,
    // Spec 142, REQ-6
    editionSourceId:
      row.source === MusicCatalogSource.MUSICBRAINZ
        ? row.editionMbid
        : (row.editionSourceId ?? row.sourceId),
    barcode: row.barcode,
    status: row.status,
  };
}

export function toMusicArtist(row: MusicArtistRow): MusicArtist {
  return {
    id: row.id,
    mbid: row.mbid,
    source: row.source,
    name: row.name,
    disambiguation: row.disambiguation,
    artistType: row.artistType,
    country: row.country,
    genres: genreNames(row),
    logoUrl: row.logoUrl || null,
    thumbUrl: row.thumbUrl || null,
    discographySyncedAt: row.discographySyncedAt,
  };
}

export function toMusicTrack(row: MusicTrackRow): MusicTrack {
  return {
    id: row.id,
    recordingMbid: row.recordingMbid,
    discNumber: row.discNumber,
    position: row.position,
    title: row.title,
    durationMs: row.durationMs,
    isrcs: jsonStrings(row.isrcs),
    status: row.status,
    youtubeVideoId: row.youtubeVideoId,
    youtubeChosenByUser: row.youtubeChosenByUser,
    artistCredit: row.artistCredit,
    filePath: row.filePath,
    // Spec 146, REQ-2 REQ-4
    cleanable: row.filePath !== null && !row.fileAdopted,
  };
}

export function trackData(tracks: CatalogTrack[]) {
  return tracks.map((track) => ({
    recordingMbid: track.recordingMbid,
    discNumber: track.discNumber,
    position: track.position,
    title: track.title,
    durationMs: track.durationMs,
    isrcs: track.isrcs,
    // Spec 128, REQ-12
    artistCredit: track.artistCredit,
    artistMbids: track.artistMbids,
    // Spec 139, REQ-5
    recordingDisambiguation: track.recordingDisambiguation?.slice(0, 512) ?? null,
    // Spec 142, REQ-7
    ...(track.sourceTrackId && { sourceTrackId: track.sourceTrackId }),
  }));
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

// Spec 128, REQ-12 NFR-6
export async function ensureGenres(
  prisma: Pick<Prisma.TransactionClient, 'musicGenre'>,
  genres: CatalogGenre[],
): Promise<{ genreId: number; votes: number }[]> {
  if (!genres.length) return [];
  // Spec 144, REQ-15
  const names = genres.map(
    (genre) => genre.name.charAt(0).toLocaleUpperCase() + genre.name.slice(1),
  );
  await prisma.musicGenre.createMany({
    data: names.map((name) => ({ name })),
    skipDuplicates: true,
  });
  const rows = await prisma.musicGenre.findMany({
    where: { name: { in: names } },
    select: { id: true, name: true },
  });
  const votesById = new Map<number, number>();
  for (const row of rows) {
    const votes = genres
      .filter((genre) => genre.name.localeCompare(row.name, 'und', { sensitivity: 'base' }) === 0)
      .reduce((max, genre) => Math.max(max, genre.votes), 0);
    votesById.set(row.id, Math.max(votesById.get(row.id) ?? 0, votes));
  }
  return [...votesById.entries()].map(([genreId, votes]) => ({ genreId, votes }));
}
