import { MusicCatalogSource, Prisma } from '@prisma/client';
import {
  CatalogGenre,
  CatalogTrack,
  CatalogTrackArtist,
} from './catalog/types';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';
import { MusicTrackArtist } from './entities/music-track-artist.entity';
import { parseCreditedArtists } from './track-artists';
import { CreditDirectory, creditName } from './credit-names';
import { withRockNacionalFirst } from './rock-nacional';
import {
  CREDIT_JOIN,
  CreditEntry,
  catalogCredits,
  effectiveCredits,
  findTrackArtistLink,
  hasHandCredits,
} from './track-credits';
import { effectiveAlbumTitle } from './album-title';
import {
  effectiveArtistCredit,
  effectiveArtistName,
  effectiveTrackTitle,
} from './readable-names';

export const GENRE_INCLUDE = {
  genres: { select: { votes: true, genre: { select: { name: true } } } },
} as const;

// Spec 144, REQ-2
export const ALBUM_GENRE_INCLUDE = {
  ...GENRE_INCLUDE,
  genreOverrides: {
    select: { position: true, genre: { select: { name: true } } },
  },
  // Spec 174, REQ-12
  coverUpload: { select: { uploadedAt: true } },
} as const;

// Spec 154, REQ-10; Spec 173, REQ-5
export const TRACK_ARTISTS_INCLUDE = {
  album: {
    select: { compilation: true, artist: { include: GENRE_INCLUDE } },
  },
  trackArtists: {
    select: { position: true, name: true, artist: { include: GENRE_INCLUDE } },
  },
  artistOverrides: {
    orderBy: { position: 'asc' },
    select: { position: true, name: true, artist: { include: GENRE_INCLUDE } },
  },
} as const;

export type TrackArtistsRow = Prisma.MusicTrackGetPayload<{
  include: typeof TRACK_ARTISTS_INCLUDE;
}>;

export type MusicAlbumRow = Prisma.MusicAlbumGetPayload<{
  include: typeof ALBUM_GENRE_INCLUDE;
}>;
export type MusicArtistRow = Prisma.MusicArtistGetPayload<{
  include: typeof GENRE_INCLUDE;
}>;
export type MusicTrackRow = Prisma.MusicTrackGetPayload<object>;

export function jsonStrings(value: Prisma.JsonValue): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : [];
}

export function catalogSources(value: Prisma.JsonValue): MusicCatalogSource[] {
  return jsonStrings(value).filter(
    (v): v is MusicCatalogSource => v in MusicCatalogSource,
  );
}

function genreNames(row: {
  genres: { votes: number; genre: { name: string } }[];
}): string[] {
  // Spec 175, REQ-8
  return withRockNacionalFirst(
    [...row.genres]
      .sort(
        (a, b) =>
          b.votes - a.votes ||
          (a.genre.name < b.genre.name
            ? -1
            : a.genre.name > b.genre.name
              ? 1
              : 0),
      )
      .map((link) => link.genre.name),
  );
}

export function yearOf(date: string | null): number | null {
  return date === null ? null : Number(date.slice(0, 4));
}

export function toMusicAlbum(row: MusicAlbumRow): MusicAlbum {
  // Spec 144, REQ-2
  const edited = [...(row.genreOverrides ?? [])].sort(
    (a, b) => a.position - b.position,
  );
  return {
    id: row.id,
    mbid: row.mbid,
    source: row.source,
    sourceId: row.sourceId,
    sourceUrl: row.sourceUrl,
    enrichedFrom: catalogSources(row.enrichedFrom),
    // Spec 144, REQ-17
    title: effectiveAlbumTitle(row),
    catalogTitle: row.title,
    titleEdited: row.titleOverride != null,
    artistId: row.artistId,
    primaryType: row.primaryType,
    secondaryTypes: jsonStrings(row.secondaryTypes),
    firstReleaseDate: row.firstReleaseDate,
    year: yearOf(row.firstReleaseDate),
    coverUrl: row.coverUpload
      ? `/music/albums/${row.id}/cover?v=${row.coverUpload.uploadedAt.getTime()}`
      : row.coverUrl,
    coverUploaded: row.coverUpload != null,
    genres:
      edited.length > 0
        ? edited.map((link) => link.genre.name)
        : genreNames(row),
    genresEdited: edited.length > 0,
    editionMbid: row.editionMbid,
    // Spec 142, REQ-6
    editionSourceId:
      row.source === MusicCatalogSource.MUSICBRAINZ
        ? row.editionMbid
        : (row.editionSourceId ?? row.sourceId),
    barcode: row.barcode,
    status: row.status,
    compilation: row.compilation,
  };
}

export function toMusicArtist(row: MusicArtistRow): MusicArtist {
  return {
    id: row.id,
    mbid: row.mbid,
    source: row.source,
    // Spec 169, REQ-5 REQ-6
    name: effectiveArtistName(row),
    catalogName: row.name,
    nameEdited: row.nameOverride != null,
    disambiguation: row.disambiguation,
    artistType: row.artistType,
    country: row.country,
    genres: genreNames(row),
    logoUrl: row.logoUrl || null,
    thumbUrl: row.thumbUrl || null,
    discographySyncedAt: row.discographySyncedAt,
  };
}

function toTrackArtist(entry: CreditEntry<MusicArtistRow>): MusicTrackArtist {
  return {
    // Spec 169, REQ-6
    name: entry.name,
    artist: entry.artist ? toMusicArtist(entry.artist) : null,
  };
}

// Spec 154, REQ-10 REQ-11; Spec 173, REQ-5
export function toMusicTrackArtists(
  row: Pick<
    TrackArtistsRow,
    'creditedArtists' | 'album' | 'trackArtists' | 'artistOverrides'
  >,
  directory: CreditDirectory,
): MusicTrackArtist[] {
  return effectiveCredits<MusicArtistRow>(row, directory).map(toTrackArtist);
}

// Spec 173, REQ-2 REQ-6
export function toCatalogTrackArtists(
  row: Pick<
    TrackArtistsRow,
    'creditedArtists' | 'album' | 'trackArtists' | 'artistOverrides'
  >,
): MusicTrackArtist[] {
  if (!row.album) return [];
  return catalogCredits<MusicArtistRow>(row, row.album.artist).map(
    toTrackArtist,
  );
}

// Spec 173, REQ-5
export function artistsEdited(row: {
  artistOverrides?: unknown[] | null;
}): boolean {
  return (row.artistOverrides?.length ?? 0) > 0;
}

export type CreditedRow = MusicTrackRow & {
  trackArtists?: Pick<
    TrackArtistsRow['trackArtists'][number],
    'position' | 'name' | 'artist'
  >[];
  artistOverrides?: TrackArtistsRow['artistOverrides'];
  album?: Pick<TrackArtistsRow['album'], 'compilation'> | null;
};

// Spec 169, REQ-6; Spec 173, REQ-5; Spec 180, REQ-5
function creditOf(
  row: CreditedRow,
  directory: CreditDirectory,
): string | null {
  // Spec 173, REQ-5
  if (row.artistOverrides && hasHandCredits(row)) {
    return effectiveCredits<MusicArtistRow>(
      { ...row, trackArtists: row.trackArtists ?? [] },
      directory,
    )
      .map((entry) => entry.name)
      .join(CREDIT_JOIN);
  }
  const entries = parseCreditedArtists(row.creditedArtists);
  if (entries.length === 0) return row.artistCredit;
  return effectiveArtistCredit(
    row.artistCredit,
    entries.map((entry, position) => ({
      name: entry.name,
      resolved: creditName(
        entry,
        findTrackArtistLink(row.trackArtists ?? [], position, entry.name)
          ?.artist ?? null,
        directory,
      ),
    })),
  );
}

export function toMusicTrack(
  row: CreditedRow,
  directory: CreditDirectory,
): MusicTrack {
  return {
    id: row.id,
    recordingMbid: row.recordingMbid,
    discNumber: row.discNumber,
    position: row.position,
    // Spec 169, REQ-4 REQ-6
    title: effectiveTrackTitle(row),
    catalogTitle: row.title,
    titleEdited: row.titleOverride != null,
    durationMs: row.durationMs,
    status: row.status,
    youtubeVideoId: row.youtubeVideoId,
    youtubeChosenByUser: row.youtubeChosenByUser,
    artistCredit: creditOf(row, directory),
    // Spec 173, REQ-5
    ...(row.artistOverrides !== undefined && {
      artistsEdited: artistsEdited(row),
    }),
    filePath: row.filePath,
    // Spec 146, REQ-2 REQ-4
    cleanable: row.filePath !== null && !row.fileAdopted,
  };
}

const MAX_ARTIST_NAME = 512;

// Spec 154, REQ-10
export function creditedArtistData(artists: CatalogTrackArtist[] | undefined) {
  return (artists ?? []).map((artist) => ({
    name: artist.name.slice(0, MAX_ARTIST_NAME),
    mbid: artist.mbid,
    source: artist.source,
    sourceId: artist.sourceId,
    // Spec 180, REQ-4
    ...(artist.mainName !== undefined && {
      mainName: artist.mainName.slice(0, MAX_ARTIST_NAME),
    }),
  }));
}

export function trackData(tracks: CatalogTrack[]) {
  return tracks.map((track) => ({
    recordingMbid: track.recordingMbid,
    discNumber: track.discNumber,
    position: track.position,
    title: track.title,
    durationMs: track.durationMs,
    // Spec 128, REQ-12
    artistCredit: track.artistCredit,
    artistMbids: track.artistMbids,
    // Spec 154, REQ-10
    creditedArtists: creditedArtistData(track.artists),
    // Spec 139, REQ-5
    recordingDisambiguation:
      track.recordingDisambiguation?.slice(0, 512) ?? null,
    // Spec 142, REQ-7
    ...(track.sourceTrackId && { sourceTrackId: track.sourceTrackId }),
  }));
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

export function isForeignKeyViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2003'
  );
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
      .filter(
        (genre) =>
          genre.name.localeCompare(row.name, 'und', { sensitivity: 'base' }) ===
          0,
      )
      .reduce((max, genre) => Math.max(max, genre.votes), 0);
    votesById.set(row.id, Math.max(votesById.get(row.id) ?? 0, votes));
  }
  return [...votesById.entries()].map(([genreId, votes]) => ({
    genreId,
    votes,
  }));
}
