import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { createArtistRow, NewArtistLink } from './artist-rows';
import { ArtistImagesService } from './artist-images.service';
import { CatalogTrackArtist } from './catalog/types';
import { isUniqueViolation } from './rows';
import {
  isVariousArtistsEntry,
  KnownArtist,
  parseCreditedArtists,
  resolveTrackArtist,
} from './track-artists';

interface LinkRow {
  position: number;
  name: string;
  artistId: number | null;
}

// Spec 154, REQ-11
function newArtistLink(entry: CatalogTrackArtist): NewArtistLink | null {
  if (entry.source === MusicCatalogSource.MUSICBRAINZ && entry.mbid) {
    // https://musicbrainz.org
    const sourceUrl = `https://musicbrainz.org/artist/${entry.mbid}`;
    return { source: entry.source, sourceId: entry.mbid, sourceUrl };
  }
  if (entry.source === MusicCatalogSource.DISCOGS && entry.sourceId) {
    // https://www.discogs.com
    const sourceUrl = `https://www.discogs.com/artist/${entry.sourceId}`;
    return { source: entry.source, sourceId: entry.sourceId, sourceUrl };
  }
  return null;
}

function sameRows(stored: LinkRow[], wanted: LinkRow[]): boolean {
  const key = (rows: LinkRow[]) =>
    JSON.stringify(
      [...rows]
        .sort((a, b) => a.position - b.position)
        .map((row) => [row.position, row.name, row.artistId]),
    );
  return key(stored) === key(wanted);
}

// Spec 154, REQ-11 REQ-12 NFR-4
@Injectable()
export class TrackArtistLinksService {
  private readonly logger = new Logger(TrackArtistLinksService.name);
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ArtistImagesService,
  ) {}

  link(albumId: number): Promise<void> {
    const result = this.queue
      .then(() => this.run(albumId))
      .catch((error: unknown) => {
        this.logger.warn(
          `Track artists of album ${albumId} not linked: ${(error as Error).message}`,
        );
      });
    this.queue = result;
    return result;
  }

  private async run(albumId: number): Promise<void> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: {
        compilation: true,
        source: true,
        editionSource: true,
        enrichmentCheckedAt: true,
        artistId: true,
        tracks: {
          select: {
            id: true,
            creditedArtists: true,
            trackArtists: {
              select: { position: true, name: true, artistId: true },
            },
          },
        },
      },
    });
    if (!album?.compilation) return;
    // Spec 154, REQ-10
    if (
      album.source === MusicCatalogSource.ITUNES &&
      album.editionSource === null &&
      album.enrichmentCheckedAt === null
    ) {
      return;
    }

    const known: KnownArtist[] = await this.prisma.musicArtist.findMany({
      select: {
        id: true,
        name: true,
        mbid: true,
        catalogLinks: { select: { source: true, sourceId: true } },
      },
    });
    for (const track of album.tracks) {
      const wanted: LinkRow[] = [];
      for (const [position, entry] of parseCreditedArtists(
        track.creditedArtists,
      ).entries()) {
        // Spec 154, REQ-11
        if (isVariousArtistsEntry(entry)) continue;
        const artistId = await this.resolve(entry, known, albumId);
        if (artistId === album.artistId) continue;
        wanted.push({ position, name: entry.name.slice(0, 512), artistId });
      }
      if (sameRows(track.trackArtists, wanted)) continue;
      await this.prisma.$transaction(async (tx) => {
        await tx.musicTrackArtist.deleteMany({ where: { trackId: track.id } });
        if (wanted.length) {
          await tx.musicTrackArtist.createMany({
            data: wanted.map((row) => ({ ...row, trackId: track.id })),
          });
        }
      });
    }
  }

  private async resolve(
    entry: CatalogTrackArtist,
    known: KnownArtist[],
    albumId: number,
  ): Promise<number | null> {
    const resolution = resolveTrackArtist(entry, known);
    if (resolution.outcome === 'found') return resolution.artistId;
    if (resolution.outcome === 'ambiguous') {
      this.logger.log(
        `Album ${albumId}: several artists are named "${entry.name}", none of them linked`,
      );
      return null;
    }
    return this.create(entry, known);
  }

  private async create(
    entry: CatalogTrackArtist,
    known: KnownArtist[],
  ): Promise<number | null> {
    const name = entry.name.slice(0, 512);
    const link = newArtistLink(entry);
    try {
      const id = await createArtistRow(
        this.prisma,
        {
          mbid: entry.mbid,
          source: entry.source,
          name,
          sortName: name,
          disambiguation: null,
          artistType: null,
          country: null,
        },
        [],
        link,
      );
      known.push({
        id,
        name,
        mbid: entry.mbid,
        catalogLinks: link ? [link] : [],
      });
      // Spec 130, REQ-1
      void this.images.lookup(id);
      return id;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.prisma.musicArtist.findFirst({
        where: {
          OR: [
            ...(entry.mbid ? [{ mbid: entry.mbid }] : []),
            ...(link
              ? [
                  {
                    catalogLinks: {
                      some: { source: link.source, sourceId: link.sourceId },
                    },
                  },
                ]
              : []),
          ],
        },
        select: { id: true },
      });
      return raced?.id ?? null;
    }
  }
}
