import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import {
  AutoAcquireJob,
  AutoAcquireQueueService,
} from '@/auto-acquire/auto-acquire-queue.service';
import { IndexerService } from '@/indexer/indexer.service';
import { SchedulerService } from './scheduler.service';
import { AcquireEpisodesTask } from './tasks/acquire-episodes.task';
import { AcquireMoviesTask } from './tasks/acquire-movies.task';
import { waitForIndexer } from './wait-for-indexer';

const TASK_ID = {
  movie: 'acquire_movies',
  show: 'acquire_episodes',
} as const;

// Spec 176, REQ-1
@Injectable()
export class AutoAcquireDriver implements OnApplicationBootstrap {
  private readonly logger = new Logger(AutoAcquireDriver.name);

  constructor(
    private readonly queue: AutoAcquireQueueService,
    private readonly schedulerService: SchedulerService,
    private readonly indexerService: IndexerService,
    private readonly acquireMovies: AcquireMoviesTask,
    private readonly acquireEpisodes: AcquireEpisodesTask,
  ) {}

  onApplicationBootstrap(): void {
    this.queue.setHandler((job) => this.handle(job));
  }

  // Spec 176, REQ-6 REQ-7 NFR-1 NFR-3
  private async handle({ kind, id }: AutoAcquireJob): Promise<void> {
    try {
      const taskId = TASK_ID[kind];
      if (!(await this.schedulerService.isActive(taskId))) return;

      if (!(await waitForIndexer(this.indexerService))) {
        this.logger.warn(
          `The indexer never answered, dropping the search for ${kind} ${id}`,
        );
        return;
      }
      if (!(await this.schedulerService.isActive(taskId))) return;

      const { itemsProcessed } =
        kind === 'movie'
          ? await this.acquireMovies.runForMovie(id)
          : await this.acquireEpisodes.runForShow(id);
      this.logger.log(
        `Searched ${kind} ${id}: ${itemsProcessed} source(s) attached`,
      );
    } catch (err) {
      this.logger.error(
        `Search for ${kind} ${id} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
