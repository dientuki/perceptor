import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicCatalogSource, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { creditedArtistData, jsonStrings } from './rows';
import { CatalogTrackArtist } from './catalog/types';
import { parseCreditedArtists, wholeCredit } from './track-artists';
import { TrackArtistLinksService } from './track-artist-links.service';
import { MusicCreditRepairService } from './music-credit-repair.service';

interface StoredTrack {
  artistCredit: string | null;
  artistMbids: Prisma.JsonValue;
}

// Spec 154, REQ-12 NFR-4
@Injectable()
export class MusicTrackArtistsBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicTrackArtistsBackfillService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly links: TrackArtistLinksService,
    private readonly repair: MusicCreditRepairService,
  ) {}

  onApplicationBootstrap(): void {
    void this.run().catch((error: unknown) => {
      this.logger.warn(
        `Track artists backfill failed: ${(error as Error).message}`,
      );
    });
  }

  async run(): Promise<void> {
    await this.fillCreditedArtists();
    const unlinked = await this.prisma.musicAlbum.findMany({
      where: {
        compilation: true,
        tracks: { none: { trackArtists: { some: {} } } },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const album of unlinked) await this.links.link(album.id);
    // Spec 154, REQ-17
    await this.repair.run();
  }

  private async fillCreditedArtists(): Promise<void> {
    const albums = await this.prisma.musicAlbum.findMany({
      where: { creditedArtistsBackfilledAt: null },
      select: { id: true, source: true },
      orderBy: { id: 'asc' },
    });
    for (const album of albums) {
      const tracks = await this.prisma.musicTrack.findMany({
        where: { albumId: album.id },
        select: {
          id: true,
          artistCredit: true,
          artistMbids: true,
          creditedArtists: true,
        },
      });
      for (const track of tracks) {
        if (parseCreditedArtists(track.creditedArtists).length > 0) continue;
        const artists = await this.fromStored(track, album.source);
        if (artists.length === 0) continue;
        await this.prisma.musicTrack.updateMany({
          where: { id: track.id },
          data: { creditedArtists: creditedArtistData(artists) },
        });
      }
      await this.prisma.musicAlbum.updateMany({
        where: { id: album.id },
        data: { creditedArtistsBackfilledAt: new Date() },
      });
    }
  }

  // Spec 154, REQ-10
  private async fromStored(
    track: StoredTrack,
    source: MusicCatalogSource,
  ): Promise<CatalogTrackArtist[]> {
    const mbids = jsonStrings(track.artistMbids);
    const musicBrainz = MusicCatalogSource.MUSICBRAINZ;
    if (mbids.length > 1) {
      const rows = await this.prisma.musicArtist.findMany({
        where: { mbid: { in: mbids } },
        select: { mbid: true, name: true },
      });
      // Spec 154, REQ-17
      if (!mbids.every((mbid) => rows.some((row) => row.mbid === mbid)))
        return [];
      return mbids.map((mbid) => ({
        name: rows.find((row) => row.mbid === mbid)!.name,
        mbid,
        source: musicBrainz,
        sourceId: mbid,
      }));
    }
    const credit = track.artistCredit?.trim() ?? '';
    if (mbids.length === 1) {
      return credit === ''
        ? []
        : [
            {
              name: credit,
              mbid: mbids[0],
              source: musicBrainz,
              sourceId: mbids[0],
            },
          ];
    }
    if (source === MusicCatalogSource.SPOTIFY && credit.includes(', '))
      return [];
    return wholeCredit(credit, source, null);
  }
}
