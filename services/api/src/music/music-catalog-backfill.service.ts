import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicRegistrationService } from './music-registration.service';
import { MusicEnrichmentService } from './music-enrichment.service';

export const MAX_CONSECUTIVE_FAILURES = 5;

// Spec 140, REQ-14 NFR-1 AC-2
@Injectable()
export class MusicCatalogBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicCatalogBackfillService.name);
  private running: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registration: MusicRegistrationService,
    private readonly enrichment: MusicEnrichmentService,
  ) {}

  onApplicationBootstrap(): void {
    void this.backfill().catch((err) =>
      this.logger.warn(`music catalog backfill failed: ${String(err)}`),
    );
  }

  backfill(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<void> {
    const artists = await this.prisma.musicArtist.findMany({
      where: { catalogLinksCheckedAt: null, users: { some: {} } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const finished = await this.each('artist', artists, (id) =>
      this.registration.syncDiscography(id),
    );
    if (!finished) return;

    const albums = await this.prisma.musicAlbum.findMany({
      where: {
        enrichmentCheckedAt: null,
        OR: [
          { source: MusicCatalogSource.MUSICBRAINZ },
          { coverUrl: null },
          { genres: { none: {} } },
          // Spec 142, REQ-8 REQ-14
          { source: MusicCatalogSource.ITUNES, editionSourceId: { not: null } },
          { source: MusicCatalogSource.SPOTIFY },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    await this.each('album', albums, (id) => this.enrichment.enrich(id));
  }

  private async each(
    kind: 'artist' | 'album',
    rows: { id: number }[],
    check: (id: number) => Promise<boolean>,
  ): Promise<boolean> {
    if (rows.length === 0) return true;
    this.logger.log(
      `Music catalog backfill: ${rows.length} ${kind}(s) to check`,
    );

    let checked = 0;
    let consecutiveFailures = 0;
    for (const { id } of rows) {
      let ok = false;
      try {
        ok = await check(id);
      } catch (err) {
        this.logger.warn(
          `Music catalog backfill: ${kind} ${id}: ${String(err)}`,
        );
      }
      if (ok) {
        checked += 1;
        consecutiveFailures = 0;
        continue;
      }
      consecutiveFailures += 1;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        this.logger.warn(
          `Music catalog backfill: stopping after ${consecutiveFailures} consecutive failures, ${rows.length - checked} ${kind}(s) not completed`,
        );
        return false;
      }
    }
    this.logger.log(
      `Music catalog backfill: ${checked} of ${rows.length} ${kind}(s) checked`,
    );
    return true;
  }
}
