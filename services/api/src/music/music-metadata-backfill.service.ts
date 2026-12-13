import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import {
  MbArtist,
  MbReleaseDetail,
  MbReleaseGroup,
} from '@/clients/musicbrainz/types';
import { MusicRegistrationService } from './music-registration.service';

export const MAX_CONSECUTIVE_FAILURES = 5;

type StoredAlbum = Omit<PendingAlbum, 'mbid' | 'editionMbid'> & {
  mbid: string | null;
  editionMbid: string | null;
};

interface PendingAlbum {
  id: number;
  mbid: string;
  title: string;
  editionMbid: string;
  artistId: number;
  artist: { mbid: string | null };
}

interface Lookups {
  release: MbReleaseDetail;
  group: MbReleaseGroup;
  artist: MbArtist | null;
}

// Spec 128, NFR-6 AC-16
@Injectable()
export class MusicMetadataBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicMetadataBackfillService.name);
  private running: Promise<number> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
  ) {}

  onApplicationBootstrap(): void {
    void this.backfill().catch((err) =>
      this.logger.warn(`music metadata backfill failed: ${String(err)}`),
    );
  }

  backfill(): Promise<number> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<number> {
    const stored: StoredAlbum[] = await this.prisma.musicAlbum.findMany({
      // Spec 140, NFR-3
      where: {
        metadataBackfilledAt: null,
        tracksSyncedAt: { not: null },
        mbid: { not: null },
        editionMbid: { not: null },
      },
      select: {
        id: true,
        mbid: true,
        title: true,
        editionMbid: true,
        artistId: true,
        artist: { select: { mbid: true } },
      },
      orderBy: { id: 'asc' },
    });
    const albums = stored.filter(
      (album): album is PendingAlbum =>
        album.mbid !== null && album.editionMbid !== null,
    );
    if (albums.length === 0) return 0;
    this.logger.log(
      `Music metadata backfill: ${albums.length} album(s) to re-read`,
    );

    const artistsRead = new Set<number>();
    let filled = 0;
    let consecutiveFailures = 0;
    for (const album of albums) {
      try {
        const tracks = await this.fill(album, artistsRead);
        filled += 1;
        consecutiveFailures = 0;
        this.logger.log(
          `Music metadata backfill: album ${album.id} "${album.title}" filled (${tracks} track(s))`,
        );
      } catch (err) {
        consecutiveFailures += 1;
        this.logger.warn(
          `Music metadata backfill: album ${album.id} "${album.title}" left for the next boot: ${String(err)}`,
        );
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          this.logger.warn(
            `Music metadata backfill: stopping after ${consecutiveFailures} consecutive failures, ${albums.length - filled} album(s) left for the next boot`,
          );
          break;
        }
      }
    }
    this.logger.log(
      `Music metadata backfill: ${filled} of ${albums.length} album(s) filled`,
    );
    return filled;
  }

  private async fill(
    album: PendingAlbum,
    artistsRead: Set<number>,
  ): Promise<number> {
    const lookups = await this.lookups(album, artistsRead);

    let tracks = 0;
    for (const track of lookups.release.tracks) {
      const { count } = await this.prisma.musicTrack.updateMany({
        where: {
          albumId: album.id,
          discNumber: track.discNumber,
          position: track.position,
        },
        data: {
          artistCredit: track.artistCredit,
          artistMbids: track.artistMbids,
        },
      });
      tracks += count;
    }

    for (const link of await this.registration.ensureGenres(
      lookups.group.genres,
    )) {
      await this.prisma.musicAlbumGenre.upsert({
        where: {
          albumId_genreId: { albumId: album.id, genreId: link.genreId },
        },
        create: { albumId: album.id, genreId: link.genreId, votes: link.votes },
        update: { votes: link.votes },
      });
    }

    if (lookups.artist) {
      for (const link of await this.registration.ensureGenres(
        lookups.artist.genres,
      )) {
        await this.prisma.musicArtistGenre.upsert({
          where: {
            artistId_genreId: {
              artistId: album.artistId,
              genreId: link.genreId,
            },
          },
          create: {
            artistId: album.artistId,
            genreId: link.genreId,
            votes: link.votes,
          },
          update: { votes: link.votes },
        });
      }
      artistsRead.add(album.artistId);
    }

    await this.prisma.musicAlbum.updateMany({
      where: { id: album.id, metadataBackfilledAt: null },
      data: { metadataBackfilledAt: new Date() },
    });
    return tracks;
  }

  private async lookups(
    album: PendingAlbum,
    artistsRead: Set<number>,
  ): Promise<Lookups> {
    const release = await this.musicBrainz.release(album.editionMbid);
    const group = await this.musicBrainz.releaseGroup(album.mbid);
    const artist =
      album.artist.mbid !== null &&
      (await this.artistNeedsVotes(album.artistId, artistsRead))
        ? await this.musicBrainz.artist(album.artist.mbid)
        : null;
    return { release, group, artist };
  }

  private async artistNeedsVotes(
    artistId: number,
    artistsRead: Set<number>,
  ): Promise<boolean> {
    if (artistsRead.has(artistId)) return false;
    const voted = await this.prisma.musicArtistGenre.count({
      where: { artistId, votes: { gt: 0 } },
    });
    return voted === 0;
  }
}
