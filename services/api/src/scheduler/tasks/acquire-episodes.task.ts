import { Injectable, Logger } from '@nestjs/common';

import { EpisodesService } from '@/episodes/episodes.service';
import { IndexerService } from '@/indexer/indexer.service';
import { RankingContextService } from '@/indexer/ranking-context.service';
import { RankingContext } from '@/indexer/ranking';
import { deriveEpisodeStatus } from '@/pipeline-status/pipeline-status';
import { PrismaService } from '@/prisma/prisma.service';
import { startOfUtcDay } from './acquisition-window';
import { orderForAutoSearch } from './episode-order';
import { ScheduledTaskHandler } from '../scheduler.registry';
import { SerialQueue } from './serial-queue';

export const MAX_EPISODES_PER_RUN = 20;
const GRACE_DAYS = 1;

export function buildEpisodeQuery(
  showTitle: string,
  seasonNumber: number,
  episodeNumber: number,
): string {
  const title = showTitle
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${title} S${pad(seasonNumber)}E${pad(episodeNumber)}`;
}

interface SeriesContext {
  ranking: RankingContext;
  ownerId: string;
}

@Injectable()
export class AcquireEpisodesTask implements ScheduledTaskHandler {
  private readonly logger = new Logger(AcquireEpisodesTask.name);

  // Spec 176, NFR-2
  private readonly serial = new SerialQueue();

  constructor(
    private readonly prisma: PrismaService,
    private readonly indexer: IndexerService,
    private readonly rankingContext: RankingContextService,
    private readonly episodes: EpisodesService,
  ) {}

  run(): Promise<{ itemsProcessed: number }> {
    return this.serial.run(() => this.sweep());
  }

  // Spec 176, REQ-4 REQ-5
  runForShow(showId: number): Promise<{ itemsProcessed: number }> {
    return this.serial.run(() => this.sweep(showId));
  }

  private async sweep(showId?: number): Promise<{ itemsProcessed: number }> {
    const now = new Date();
    const graceCutoff = startOfUtcDay(now);
    graceCutoff.setUTCDate(graceCutoff.getUTCDate() - GRACE_DAYS);

    const rows = await this.prisma.episode.findMany({
      where: {
        // Spec 073, REQ-8
        releaseDate: { not: null, lte: graceCutoff },
        filePath: null,
        mediaServerPresentAt: null,
        // Spec 109, REQ-15
        season: {
          seasonNumber: { not: 0 },
          show: { id: showId, users: { some: { autoAcquire: true } } },
        },
      },
      include: {
        mediaSources: true,
        processJobs: true,
        season: {
          include: {
            show: { select: { id: true, title: true } },
            mediaSources: { where: { status: { not: 'ERROR' } } },
          },
        },
      },
    });

    const missing = rows.filter(
      (episode) =>
        deriveEpisodeStatus(episode.season.mediaSources, episode, now) ===
        'MISSING',
    );
    const eligible = orderForAutoSearch(missing, now).slice(
      0,
      MAX_EPISODES_PER_RUN,
    );

    const series = new Map<number, SeriesContext>();
    let attached = 0;
    let skipped = 0;
    let failed = 0;

    for (const episode of eligible) {
      try {
        const show = episode.season.show;
        let context = series.get(show.id);
        if (!context) {
          const owner = await this.prisma.userShow.findFirst({
            where: { showId: show.id, autoAcquire: true },
            orderBy: { createdAt: 'asc' },
            select: { userId: true },
          });
          if (!owner) {
            skipped += 1;
            continue;
          }
          context = {
            ranking: await this.rankingContext.forShowOwners(show.id),
            ownerId: owner.userId,
          };
          series.set(show.id, context);
        }

        const query = buildEpisodeQuery(
          show.title,
          episode.season.seasonNumber,
          episode.episodeNumber,
        );
        const ranked = await this.indexer.searchRanked(query, context.ranking);
        // Spec 073, REQ-9 REQ-14
        await this.prisma.episode.update({
          where: { id: episode.id },
          data: { lastAutoSearchAt: new Date() },
        });
        const best = ranked.find((row) => row.candidateRank === 1);
        if (!best) {
          skipped += 1;
          continue;
        }

        await this.episodes.addTorrentToEpisode(
          episode.id,
          {
            infoHash: best.infoHash,
            urls: best.items
              .map((item) => item.downloadUrl)
              .filter(
                (url): url is string =>
                  typeof url === 'string' && url.length > 0,
              ),
            releaseTitle: best.title,
            force: false,
          },
          context.ownerId,
        );
        attached += 1;
      } catch (err) {
        failed += 1;
        this.logger.warn(
          `acquire_episodes: episode ${episode.id} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (failed > 0 && attached === 0 && skipped === 0) {
      throw new Error(
        `acquire_episodes: all ${failed} attempted episode(s) failed; ${attached} attached`,
      );
    }

    return { itemsProcessed: attached };
  }
}
