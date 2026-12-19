import { Logger } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { normalizeArtistName } from './catalog/album-match';
import { ensureGenres } from './rows';

// Spec 175, REQ-1
export const ROCK_NACIONAL = 'Rock Nacional';

const ROCK_NACIONAL_FOLDED = normalizeArtistName(ROCK_NACIONAL);

// Spec 175, REQ-2
export function isRockNacional(name: string): boolean {
  return normalizeArtistName(name) === ROCK_NACIONAL_FOLDED;
}

// Spec 175, REQ-2
export function isRockGenre(name: string): boolean {
  if (isRockNacional(name)) return false;
  return normalizeArtistName(name).split(' ').includes('rock');
}

// Spec 175, REQ-3
export function isArgentine(country: string | null | undefined): boolean {
  return country === 'AR';
}

// Spec 175, REQ-8
export function withRockNacionalFirst(names: string[]): string[] {
  const rest = names.filter((name) => !isRockNacional(name));
  return rest.length < names.length ? [ROCK_NACIONAL, ...rest] : names;
}

type RockNacionalPrisma = Pick<
  PrismaService,
  | 'musicArtist'
  | 'musicAlbum'
  | 'musicAlbumGenre'
  | 'musicArtistGenre'
  | 'musicGenre'
>;

// Spec 175, REQ-3 REQ-4 REQ-5 REQ-6 REQ-10
export async function applyRockNacional(
  prisma: RockNacionalPrisma,
  artistId: number,
  albums: number[] | 'all',
): Promise<void> {
  const artist = await prisma.musicArtist.findUnique({
    where: { id: artistId },
    select: { country: true },
  });
  if (!artist || !isArgentine(artist.country)) return;

  const ownAlbums = await prisma.musicAlbum.findMany({
    where: { artistId },
    select: { id: true },
  });
  const albumIds = ownAlbums.map((album) => album.id);
  const targeted =
    albums === 'all'
      ? albumIds
      : albumIds.filter((albumId) => albums.includes(albumId));

  const artistLinks = await prisma.musicArtistGenre.findMany({
    where: { artistId },
    select: { genreId: true },
  });
  const albumLinks = albumIds.length
    ? await prisma.musicAlbumGenre.findMany({
        where: { albumId: { in: albumIds } },
        select: { albumId: true, genreId: true },
      })
    : [];
  const genreIds = [
    ...new Set([...artistLinks, ...albumLinks].map((link) => link.genreId)),
  ];
  const names = new Map<number, string>(
    genreIds.length
      ? (
          await prisma.musicGenre.findMany({
            where: { id: { in: genreIds } },
            select: { id: true, name: true },
          })
        ).map((genre) => [genre.id, genre.name])
      : [],
  );

  const namesOf = (links: { genreId: number }[]): string[] =>
    links.flatMap((link) => names.get(link.genreId) ?? []);
  const artistRock = namesOf(artistLinks).some(isRockGenre);
  const artistHas = namesOf(artistLinks).some(isRockNacional);
  const albumsRock = new Set<number>();
  const albumsHave = new Set<number>();
  for (const link of albumLinks) {
    const name = names.get(link.genreId);
    if (name === undefined) continue;
    if (isRockGenre(name)) albumsRock.add(link.albumId);
    if (isRockNacional(name)) albumsHave.add(link.albumId);
  }

  const albumTargets = targeted.filter(
    (albumId) =>
      !albumsHave.has(albumId) && (artistRock || albumsRock.has(albumId)),
  );
  const artistTarget = !artistHas && (artistRock || albumsRock.size > 0);
  if (albumTargets.length === 0 && !artistTarget) return;

  const [{ genreId }] = await ensureGenres(prisma, [
    { name: ROCK_NACIONAL, votes: 0 },
  ]);
  if (albumTargets.length > 0) {
    await prisma.musicAlbumGenre.createMany({
      data: albumTargets.map((albumId) => ({
        albumId,
        genreId,
        votes: 0,
        fromApple: false,
      })),
      skipDuplicates: true,
    });
  }
  if (artistTarget) {
    await prisma.musicArtistGenre.createMany({
      data: [{ artistId, genreId, votes: 0 }],
      skipDuplicates: true,
    });
  }
}

// Spec 175, REQ-6
export async function applyRockNacionalSafely(
  prisma: RockNacionalPrisma,
  logger: Logger,
  artistId: number,
  albums: number[] | 'all',
): Promise<void> {
  try {
    await applyRockNacional(prisma, artistId, albums);
  } catch (error) {
    logger.warn(
      `Rock Nacional not applied for artist ${artistId}, albums ${
        albums === 'all' ? 'all' : albums.join(',')
      }: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
