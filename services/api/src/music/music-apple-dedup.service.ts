import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { DedupFold, DedupSkip, planAlbumDedup } from './album-dedup-plan';
import { AlbumRow, MusicAlbumFoldService } from './music-album-fold.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import {
  DISCOGRAPHY_CLAIM_TTL_SECONDS,
  discographyClaimKey,
  MusicRegistrationService,
} from './music-registration.service';

export const APPLE_DEDUP_DONE_KEY = 'music_album_apple_dedup_done_at';

function named(rows: readonly AlbumRow[]): string {
  return rows.map((row) => `${row.id} (${row.sourceId})`).join(', ');
}

function sameFold(a: DedupFold<AlbumRow>, b: DedupFold<AlbumRow>): boolean {
  const ids = (fold: DedupFold<AlbumRow>) =>
    [
      fold.survivor.id,
      ...fold.folded.map((row) => row.id).sort((x, y) => x - y),
    ].join();
  return ids(a) === ids(b);
}

// Spec 150, REQ-17 REQ-18
@Injectable()
export class MusicAppleDedupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicAppleDedupService.name);
  private running: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly registration: MusicRegistrationService,
    private readonly enrichment: MusicEnrichmentService,
    private readonly albumFold: MusicAlbumFoldService,
  ) {}

  onApplicationBootstrap(): void {
    void this.normalize().catch((err) =>
      this.logger.warn(`Apple album normalization failed: ${String(err)}`),
    );
  }

  normalize(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<void> {
    const done = await this.prisma.setting.findUnique({
      where: { key: APPLE_DEDUP_DONE_KEY },
    });
    if (done) {
      this.logger.log(`Apple album normalization already ran at ${done.value}`);
      return;
    }

    const counts = new Map<number, number>();
    for (const { artistId } of await this.prisma.musicAlbum.findMany({
      where: { source: MusicCatalogSource.ITUNES },
      select: { artistId: true },
    })) {
      counts.set(artistId, (counts.get(artistId) ?? 0) + 1);
    }
    const artistIds = [...counts]
      .filter(([, count]) => count >= 2)
      .map(([id]) => id)
      .sort((a, b) => a - b);

    let unfinished = 0;
    for (const artistId of artistIds) {
      let finished = false;
      try {
        finished = await this.normalizeArtist(artistId);
      } catch (err) {
        this.logger.warn(
          `Apple album normalization of artist ${artistId} failed: ${String(err)}`,
        );
      }
      if (!finished) unfinished += 1;
    }

    if (unfinished > 0) {
      this.logger.warn(
        `Apple album normalization left ${unfinished} of ${artistIds.length} artist(s) unfinished, it runs again at the next boot`,
      );
      return;
    }
    const value = new Date().toISOString();
    await this.prisma.setting.upsert({
      where: { key: APPLE_DEDUP_DONE_KEY },
      update: { value },
      create: { key: APPLE_DEDUP_DONE_KEY, value },
    });
    this.logger.log(
      `Apple album normalization finished for ${artistIds.length} artist(s)`,
    );
  }

  private async normalizeArtist(artistId: number): Promise<boolean> {
    // Spec 150, NFR-2
    if (!(await this.registration.claimDiscography(artistId))) {
      this.logger.log(
        `Apple album normalization skipped artist ${artistId}: its discography is being read`,
      );
      return false;
    }
    const claimKey = discographyClaimKey(artistId);
    try {
      const artist = await this.prisma.musicArtist.findUnique({
        where: { id: artistId },
        select: { country: true },
      });
      const options = {
        mode: 'apple' as const,
        country: artist?.country ?? null,
      };
      const rows = await this.prisma.$transaction((tx) =>
        this.albumFold.loadRows(tx, artistId, { busy: true }),
      );
      const plan = planAlbumDedup(rows, options);

      let finished = true;
      for (const skip of plan.skips) {
        this.logSkip(artistId, skip);
        // Spec 150, REQ-12
        if (skip.reason === 'in_flight') finished = false;
      }
      const adopt: number[] = [];
      let folded = 0;
      for (const fold of plan.folds) {
        try {
          const result = await this.foldOne(artistId, fold, options);
          if (!result) {
            finished = false;
          } else {
            folded += 1;
            if (result.needsMatch) adopt.push(result.survivorId);
            this.logger.log(
              `Artist ${artistId}: folded album(s) ${named(fold.folded)} into ${named([fold.survivor])} as editions`,
            );
          }
        } catch (err) {
          finished = false;
          this.logger.warn(
            `Artist ${artistId}: could not fold album(s) ${named(fold.folded)} into ${named([fold.survivor])}: ${String(err)}`,
          );
        }
        await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
      }
      // Spec 150, REQ-14
      for (const albumId of adopt) {
        try {
          await this.enrichment.adoptMusicBrainz(albumId);
        } catch (err) {
          this.logger.warn(
            `MusicBrainz match of album ${albumId} failed: ${String(err)}`,
          );
        }
        await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
      }
      this.logger.log(
        `Artist ${artistId}: ${folded} group(s) folded, ${plan.skips.length} left unfolded`,
      );
      return finished;
    } finally {
      await this.redis.del(claimKey);
    }
  }

  private logSkip(artistId: number, skip: DedupSkip<AlbumRow>): void {
    this.logger.log(
      `Artist ${artistId}: left album(s) ${named(skip.rows)} unfolded: ${skip.reason}`,
    );
  }

  // Spec 150, NFR-3
  private foldOne(
    artistId: number,
    planned: DedupFold<AlbumRow>,
    options: { mode: 'apple'; country: string | null },
  ): Promise<{ survivorId: number; needsMatch: boolean } | null> {
    const ids = [planned.survivor, ...planned.folded]
      .map((row) => row.id)
      .sort((a, b) => a - b);
    return this.prisma.$transaction(async (tx) => {
      for (const id of ids) {
        await tx.$queryRaw`SELECT id FROM music_albums WHERE id = ${id} FOR UPDATE`;
      }
      const rows = (
        await this.albumFold.loadRows(tx, artistId, { busy: true })
      ).filter((row) => ids.includes(row.id));
      const fresh = planAlbumDedup(rows, options).folds[0];
      if (!fresh || !sameFold(fresh, planned)) {
        this.logger.log(
          `Albums ${ids.join(', ')} changed while being normalized, left unfolded`,
        );
        return null;
      }
      await this.albumFold.fold(tx, fresh.survivor, fresh.folded, 'editions');
      const aliases = await tx.musicAlbumAlias.count({
        where: {
          albumId: fresh.survivor.id,
          source: MusicCatalogSource.MUSICBRAINZ,
        },
      });
      return {
        survivorId: fresh.survivor.id,
        needsMatch: fresh.survivor.mbid === null && aliases > 0,
      };
    });
  }
}
