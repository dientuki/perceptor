import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { rememberArtistCountry } from './artist-country';
import { isCatalogNotFound } from './music-catalog-link.service';

export const ARTIST_COUNTRY_BACKFILL_DONE_KEY =
  'music_artist_country_backfill_done_at';

// Spec 142, REQ-3 REQ-16
@Injectable()
export class MusicArtistCountryBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicArtistCountryBackfillService.name);
  private running: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly musicBrainz: MusicBrainzClient,
  ) {}

  onApplicationBootstrap(): void {
    void this.backfill().catch((err) =>
      this.logger.warn(`artist country backfill failed: ${String(err)}`),
    );
  }

  backfill(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<void> {
    const done = await this.prisma.setting.findUnique({
      where: { key: ARTIST_COUNTRY_BACKFILL_DONE_KEY },
    });
    if (done) return;

    const artists = await this.prisma.musicArtist.findMany({
      where: {
        country: null,
        source: { not: MusicCatalogSource.MUSICBRAINZ },
        OR: [
          { mbid: { not: null } },
          {
            catalogLinks: { some: { source: MusicCatalogSource.MUSICBRAINZ } },
          },
        ],
      },
      select: {
        id: true,
        mbid: true,
        catalogLinks: {
          where: { source: MusicCatalogSource.MUSICBRAINZ },
          select: { sourceId: true },
        },
      },
      orderBy: { id: 'asc' },
    });
    if (artists.length > 0) {
      this.logger.log(
        `Artist country backfill: ${artists.length} artist(s) to read`,
      );
    }

    let filled = 0;
    let unread = 0;
    for (const artist of artists) {
      const mbid = artist.mbid ?? artist.catalogLinks[0]?.sourceId;
      if (!mbid) continue;
      try {
        const { country } = await this.musicBrainz.artist(mbid);
        if (await rememberArtistCountry(this.prisma, artist.id, country))
          filled += 1;
      } catch (err) {
        if (isCatalogNotFound(err)) continue;
        unread += 1;
        this.logger.warn(
          `Artist country backfill: artist ${artist.id}: ${String(err)}`,
        );
      }
    }

    if (unread > 0) {
      this.logger.warn(
        `Artist country backfill: ${filled} filled, ${unread} unread, retried on the next boot`,
      );
      return;
    }
    await this.prisma.setting.upsert({
      where: { key: ARTIST_COUNTRY_BACKFILL_DONE_KEY },
      create: {
        key: ARTIST_COUNTRY_BACKFILL_DONE_KEY,
        value: new Date().toISOString(),
      },
      update: {},
    });
    this.logger.log(
      `Artist country backfill: ${filled} of ${artists.length} artist(s) filled`,
    );
  }
}
