import {
  MusicCatalogLinkReason,
  MusicCatalogSource,
  Prisma,
} from '@prisma/client';

export interface NewMusicArtist {
  mbid: string | null;
  source: MusicCatalogSource;
  name: string;
  sortName: string;
  disambiguation: string | null;
  artistType: string | null;
  country: string | null;
}

export interface NewArtistLink {
  source: MusicCatalogSource;
  sourceId: string;
  sourceUrl: string | null;
}

// Spec 125, REQ-8; Spec 154, REQ-11
export async function createArtistRow(
  prisma: Pick<Prisma.TransactionClient, 'musicArtist'>,
  artist: NewMusicArtist,
  genreLinks: { genreId: number; votes: number }[],
  link: NewArtistLink | null,
): Promise<number> {
  const created = await prisma.musicArtist.create({
    data: {
      mbid: artist.mbid,
      source: artist.source,
      name: artist.name,
      sortName: artist.sortName,
      disambiguation: artist.disambiguation,
      artistType: artist.artistType,
      country: artist.country,
      genres: { createMany: { data: genreLinks } },
      // Spec 140, REQ-9
      ...(link
        ? {
            catalogLinks: {
              create: {
                ...link,
                linkedBy: MusicCatalogLinkReason.REGISTRATION,
              },
            },
          }
        : {}),
    },
    select: { id: true },
  });
  return created.id;
}
