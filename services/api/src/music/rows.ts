import { Prisma } from '@prisma/client';
import { MbTrack } from '@/clients/musicbrainz/types';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';

export const GENRE_INCLUDE = {
  genres: { select: { votes: true, genre: { select: { name: true } } } },
} as const;

export type MusicAlbumRow = Prisma.MusicAlbumGetPayload<{ include: typeof GENRE_INCLUDE }>;
export type MusicArtistRow = Prisma.MusicArtistGetPayload<{ include: typeof GENRE_INCLUDE }>;
export type MusicTrackRow = Prisma.MusicTrackGetPayload<object>;

export function jsonStrings(value: Prisma.JsonValue): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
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
  return {
    id: row.id,
    mbid: row.mbid,
    title: row.title,
    artistId: row.artistId,
    primaryType: row.primaryType,
    secondaryTypes: jsonStrings(row.secondaryTypes),
    firstReleaseDate: row.firstReleaseDate,
    year: yearOf(row.firstReleaseDate),
    coverUrl: row.coverUrl,
    genres: genreNames(row),
    editionMbid: row.editionMbid,
    barcode: row.barcode,
    status: row.status,
  };
}

export function toMusicArtist(row: MusicArtistRow): MusicArtist {
  return {
    id: row.id,
    mbid: row.mbid,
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
  };
}

export function trackData(tracks: MbTrack[]) {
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
  }));
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
