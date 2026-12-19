import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import {
  DEFAULT_MUSIC_COVER_QUALITY,
  DEFAULT_MUSIC_COVER_SIZE,
  DEFAULT_MUSIC_GENRES_MAX,
  SETTINGS_CATALOG,
} from '@/settings/settings.catalog';
import {
  COMPILATIONS_ALBUM_ARTIST_KEY,
  DEFAULT_COMPILATIONS_ALBUM_ARTIST,
} from '@/settings/compilations-album-artist';
import { parseCreditedArtists } from '@/music/track-artists';
import { effectiveAlbumTitle } from '@/music/album-title';
import {
  ArtistNames,
  effectiveArtistCredit,
  effectiveArtistName,
  effectiveTrackTitle,
} from '@/music/readable-names';
import { CREDIT_JOIN, effectiveCredits } from '@/music/track-credits';
import { MusicFileTags } from './entities/music-file-tags.entity';
import { musicProvenance } from './provenance';
import { isRockNacional, ROCK_NACIONAL } from '@/music/rock-nacional';

export type MusicProvenance = ReturnType<typeof musicProvenance>;

export type TaggedTrack = {
  id: number;
  albumId: number;
  recordingMbid: string | null;
  discNumber: number;
  position: number;
  title: string;
  titleOverride?: string | null;
  artistCredit: string | null;
  artistMbids: unknown;
  creditedArtists: Prisma.JsonValue;
  filePath: string | null;
};

export type TaggedAlbum = {
  id: number;
  artistId: number;
  mbid: string | null;
  editionMbid: string | null;
  title: string;
  titleOverride?: string | null;
  firstReleaseDate: string | null;
  compilation: boolean;
};

// Spec 144, REQ-6
const NO_PROVENANCE: MusicProvenance = {
  provenanceProvider: null,
  provenanceSource: null,
  provenanceEncodedAt: null,
  provenanceSourceQuality: null,
};

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === 'string' && item !== '',
      )
    : [];
}

function yearOf(date: string | null): number | null {
  const match = date ? /^(\d{4})/.exec(date) : null;
  return match ? Number(match[1]) : null;
}

// Spec 138, REQ-1 REQ-6 REQ-10
function intSetting(
  map: Record<string, string>,
  key: 'music_cover_size' | 'music_genres_max' | 'music_cover_quality',
  fallback: number,
): number {
  const raw = map[key];
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  const value = Number(raw.trim());
  const { min, max } = SETTINGS_CATALOG[key];
  if ((min !== undefined && value < min) || (max !== undefined && value > max))
    return fallback;
  return value;
}

export function musicTagSettings(map: Record<string, string>) {
  return {
    coverSize: intSetting(map, 'music_cover_size', DEFAULT_MUSIC_COVER_SIZE),
    genresMax: intSetting(map, 'music_genres_max', DEFAULT_MUSIC_GENRES_MAX),
    // Spec 153, REQ-2 NFR-6
    coverQuality: intSetting(
      map,
      'music_cover_quality',
      DEFAULT_MUSIC_COVER_QUALITY,
    ),
    // Spec 154, REQ-3 REQ-5
    compilationsAlbumArtist:
      map[COMPILATIONS_ALBUM_ARTIST_KEY]?.trim() ||
      DEFAULT_COMPILATIONS_ALBUM_ARTIST,
  };
}

// Spec 138, REQ-8
function topGenres(
  rows: { name: string; votes: number }[],
  max: number,
): string[] {
  return [...rows]
    .sort(
      (a, b) =>
        b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    )
    .slice(0, max)
    .map((row) => row.name);
}

// Spec 175, REQ-8
function splitRockNacional(rows: { name: string; votes: number }[]): {
  first: string[];
  rest: { name: string; votes: number }[];
} {
  const rest = rows.filter((row) => !isRockNacional(row.name));
  return {
    first: rest.length < rows.length ? [ROCK_NACIONAL] : [],
    rest,
  };
}

async function genreNameMap(
  prisma: PrismaService,
  ids: number[],
): Promise<Map<number, string>> {
  const names = await prisma.musicGenre.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(names.map((genre) => [genre.id, genre.name]));
}

// Spec 128, REQ-8; Spec 144, REQ-2
export async function effectiveFilingGenres(
  prisma: PrismaService,
  albumId: number,
  artistId: number,
  max: number,
): Promise<string[]> {
  const edited = await prisma.musicAlbumGenreOverride.findMany({
    where: { albumId },
    select: { genreId: true, position: true },
    orderBy: { position: 'asc' },
  });
  if (edited.length > 0) {
    const nameOf = await genreNameMap(
      prisma,
      edited.map((row) => row.genreId),
    );
    return edited.flatMap((row) => nameOf.get(row.genreId) ?? []).slice(0, max);
  }

  const albumGenres = await prisma.musicAlbumGenre.findMany({
    where: { albumId },
    select: { genreId: true, votes: true, fromApple: true },
  });
  const apple = max >= 1 ? albumGenres.find((row) => row.fromApple) : undefined;
  if (apple) {
    // Spec 148, REQ-5; Spec 175, REQ-8
    const others = albumGenres.filter((row) => !row.fromApple);
    const nameOf = await genreNameMap(
      prisma,
      albumGenres.map((row) => row.genreId),
    );
    const named = others.flatMap((row) => {
      const name = nameOf.get(row.genreId);
      return name ? [{ name, votes: row.votes }] : [];
    });
    const appleName = nameOf.get(apple.genreId);
    const { first, rest } = splitRockNacional(named);
    const left = max - first.length;
    const appleKept = appleName !== undefined && left >= 1;
    return [
      ...first,
      ...topGenres(rest, Math.max(0, left - (appleKept ? 1 : 0))),
      ...(appleKept ? [appleName] : []),
    ];
  }
  const votes =
    albumGenres.length > 0
      ? albumGenres
      : await prisma.musicArtistGenre.findMany({
          where: { artistId },
          select: { genreId: true, votes: true },
        });
  if (votes.length === 0) return [];
  const nameOf = await genreNameMap(
    prisma,
    votes.map((row) => row.genreId),
  );
  // Spec 175, REQ-8
  const { first, rest } = splitRockNacional(
    votes.flatMap((row) => {
      const name = nameOf.get(row.genreId);
      return name ? [{ name, votes: row.votes }] : [];
    }),
  );
  return [
    ...first.slice(0, max),
    ...topGenres(rest, Math.max(0, max - first.length)),
  ];
}

// Spec 128, REQ-7 REQ-8 REQ-12 NFR-6; Spec 144, REQ-6
export async function buildMusicFileTags(
  prisma: PrismaService,
  track: TaggedTrack,
  album: TaggedAlbum,
  settings: Pick<
    ReturnType<typeof musicTagSettings>,
    'genresMax' | 'compilationsAlbumArtist'
  >,
  provenance: MusicProvenance | null,
): Promise<MusicFileTags> {
  const artist = await prisma.musicArtist.findUniqueOrThrow({
    where: { id: album.artistId },
    select: { id: true, mbid: true, name: true, nameOverride: true },
  });
  const siblings = await prisma.musicTrack.findMany({
    where: { albumId: album.id },
    select: { discNumber: true },
  });
  const discTotal = Math.max(
    track.discNumber,
    ...siblings.map((sibling) => sibling.discNumber),
  );
  const trackTotal = Math.max(
    track.position,
    siblings.filter((sibling) => sibling.discNumber === track.discNumber)
      .length,
  );
  const artistMbids = strings(track.artistMbids);

  // Spec 169, REQ-6 REQ-9
  const credited = parseCreditedArtists(track.creditedArtists);
  const links = await prisma.musicTrackArtist.findMany({
    where: { trackId: track.id },
    select: { position: true, name: true, artistId: true },
  });
  const linkedIds = links.flatMap((link) =>
    link.artistId === null ? [] : [link.artistId],
  );
  const linkedArtists =
    linkedIds.length === 0
      ? []
      : await prisma.musicArtist.findMany({
          where: { id: { in: linkedIds } },
          select: { id: true, name: true, nameOverride: true },
        });
  const artistsById = new Map<number, ArtistNames>(
    linkedArtists.map((row) => [row.id, row]),
  );
  const creditedWithIds = credited.map((entry, position) => ({
    name: entry.name,
    artistId:
      links.find(
        (link) =>
          link.position === position && link.name === entry.name.slice(0, 512),
      )?.artistId ?? null,
  }));
  const credit = effectiveArtistCredit(
    track.artistCredit,
    creditedWithIds,
    artistsById,
  );
  const albumArtistName = effectiveArtistName(artist);

  // Spec 173, REQ-5
  const handRows = await prisma.musicTrackArtistOverride.findMany({
    where: { trackId: track.id },
    select: { position: true, name: true, artistId: true },
  });
  const handIds = handRows.flatMap((row) =>
    row.artistId === null ? [] : [row.artistId],
  );
  const handArtists =
    handIds.length === 0
      ? []
      : await prisma.musicArtist.findMany({
          where: { id: { in: handIds } },
          select: { id: true, name: true, nameOverride: true, mbid: true },
        });
  const hand =
    handRows.length === 0
      ? null
      : effectiveCredits({
          creditedArtists: track.creditedArtists,
          trackArtists: [],
          artistOverrides: handRows.map((row) => ({
            position: row.position,
            name: row.name,
            artist: handArtists.find((a) => a.id === row.artistId) ?? null,
          })),
        });

  return {
    title: effectiveTrackTitle(track),
    artist: hand
      ? hand.map((entry) => entry.name).join(CREDIT_JOIN)
      : credit || albumArtistName,
    albumArtist: album.compilation
      ? settings.compilationsAlbumArtist
      : albumArtistName,
    // Spec 144, REQ-17
    album: effectiveAlbumTitle(album),
    trackNumber: track.position,
    trackTotal,
    discNumber: track.discNumber,
    discTotal,
    year: yearOf(album.firstReleaseDate),
    genres: await effectiveFilingGenres(
      prisma,
      album.id,
      artist.id,
      settings.genresMax,
    ),
    compilation: album.compilation,
    // Spec 154, REQ-15
    artists: hand
      ? hand.map((entry) => entry.name)
      : creditedWithIds.map((entry) =>
          entry.artistId === null
            ? entry.name
            : artistsById.has(entry.artistId)
              ? effectiveArtistName(artistsById.get(entry.artistId)!)
              : entry.name,
        ),
    recordingMbid: track.recordingMbid,
    releaseMbid: album.editionMbid,
    releaseGroupMbid: album.mbid,
    // Spec 140, REQ-16
    artistMbids: hand
      ? hand.flatMap((entry) => (entry.artist?.mbid ? [entry.artist.mbid] : []))
      : artistMbids.length > 0
        ? artistMbids
        : artist.mbid === null
          ? []
          : [artist.mbid],
    albumArtistMbid: artist.mbid,
    ...(provenance ?? NO_PROVENANCE),
  };
}
