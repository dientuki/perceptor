import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';

export const MAX_CONSECUTIVE_FAILURES = 5;

interface PendingAlbum {
  id: number;
  title: string;
  editionMbid: string;
}

// Spec 139, NFR-3 AC-4 AC-10
@Injectable()
export class MusicDisambiguationBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicDisambiguationBackfillService.name);
  private running: Promise<number> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly musicBrainz: MusicBrainzClient,
  ) {}

  onApplicationBootstrap(): void {
    void this.backfill().catch((err) =>
      this.logger.warn(`music disambiguation backfill failed: ${String(err)}`),
    );
  }

  backfill(): Promise<number> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<number> {
    const stored = await this.prisma.musicAlbum.findMany({
      // Spec 140, NFR-3
      where: {
        disambiguationBackfilledAt: null,
        tracksSyncedAt: { not: null },
        editionMbid: { not: null },
      },
      select: { id: true, title: true, editionMbid: true },
      orderBy: { id: 'asc' },
    });
    const albums = stored.filter(
      (album): album is PendingAlbum => album.editionMbid !== null,
    );
    if (albums.length === 0) return 0;
    this.logger.log(
      `Music disambiguation backfill: ${albums.length} album(s) to re-read`,
    );

    let filled = 0;
    let consecutiveFailures = 0;
    for (const album of albums) {
      try {
        const tracks = await this.fill(album);
        filled += 1;
        consecutiveFailures = 0;
        this.logger.log(
          `Music disambiguation backfill: album ${album.id} "${album.title}" filled (${tracks} track(s))`,
        );
      } catch (err) {
        consecutiveFailures += 1;
        this.logger.warn(
          `Music disambiguation backfill: album ${album.id} "${album.title}" left for the next boot: ${String(err)}`,
        );
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          this.logger.warn(
            `Music disambiguation backfill: stopping after ${consecutiveFailures} consecutive failures, ${albums.length - filled} album(s) left for the next boot`,
          );
          break;
        }
      }
    }
    this.logger.log(
      `Music disambiguation backfill: ${filled} of ${albums.length} album(s) filled`,
    );
    return filled;
  }

  private async fill(album: PendingAlbum): Promise<number> {
    const release = await this.musicBrainz.release(album.editionMbid);

    let tracks = 0;
    for (const track of release.tracks) {
      const { count } = await this.prisma.musicTrack.updateMany({
        where: {
          albumId: album.id,
          discNumber: track.discNumber,
          position: track.position,
        },
        data: {
          recordingDisambiguation:
            track.recordingDisambiguation?.slice(0, 512) ?? null,
        },
      });
      tracks += count;
    }

    await this.prisma.musicAlbum.updateMany({
      where: { id: album.id, disambiguationBackfilledAt: null },
      data: { disambiguationBackfilledAt: new Date() },
    });
    return tracks;
  }
}
