import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { CronTime } from 'cron';
import { ScheduledTaskOutcome } from '@prisma/client';

import { PrismaService } from '@/prisma/prisma.service';
import { SettingsService } from '@/settings/settings.service';
import { IndexerService } from '@/indexer/indexer.service';
import {
  SCHEDULED_TASKS,
  ScheduledTaskDefinition,
  scheduleCronSettingKey,
} from './scheduler.registry';
import { SchedulerService } from './scheduler.service';
import { waitForIndexer } from './wait-for-indexer';

// Spec 035, REQ-14
const CATCH_UP_ORDER = ['acquire_movies', 'acquire_episodes'];

// Spec 035, REQ-11
@Injectable()
export class SchedulerCatchUpService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(SchedulerCatchUpService.name);
  private readonly shutdown = new AbortController();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly schedulerService: SchedulerService,
    private readonly indexerService: IndexerService,
  ) {}

  // Spec 035, REQ-13
  onApplicationBootstrap(): void {
    void this.catchUp().catch((err) => {
      this.logger.error('Catch-up on boot failed', err as Error);
    });
  }

  onModuleDestroy(): void {
    this.shutdown.abort();
  }

  private async catchUp(): Promise<void> {
    const due: ScheduledTaskDefinition[] = [];
    for (const definition of this.candidates()) {
      if (await this.isDue(definition)) due.push(definition);
    }
    if (due.length === 0) return;

    const { signal } = this.shutdown;
    const reachable = await waitForIndexer(this.indexerService, { signal });
    if (signal.aborted) return;
    if (!reachable) {
      this.logger.warn(
        `The indexer never answered, not catching up: ${due.map(({ id }) => id).join(', ')}`,
      );
      return;
    }

    // Spec 035, REQ-14
    for (const definition of due) {
      if (signal.aborted) return;
      if (!(await this.isDue(definition))) continue;
      if (this.schedulerService.isRunning(definition.id)) continue;
      await this.schedulerService.runTask(definition.id, 'cron');
    }
  }

  private candidates(): ScheduledTaskDefinition[] {
    return SCHEDULED_TASKS.filter((task) => task.catchUpOnBoot).sort(
      (a, b) => CATCH_UP_ORDER.indexOf(a.id) - CATCH_UP_ORDER.indexOf(b.id),
    );
  }

  // Spec 035, REQ-11 REQ-12
  private async isDue(definition: ScheduledTaskDefinition): Promise<boolean> {
    if (!(await this.schedulerService.isActive(definition.id))) return false;

    const map = await this.settingsService.getMap();
    let cron: CronTime;
    try {
      cron = new CronTime(
        map[scheduleCronSettingKey(definition.id)] ?? definition.defaultCron,
      );
    } catch {
      return false;
    }

    const lastSuccess = await this.prisma.scheduledTaskRun.findFirst({
      where: { taskId: definition.id, outcome: ScheduledTaskOutcome.SUCCESS },
      orderBy: { startedAt: 'desc' },
    });
    if (!lastSuccess) return true;

    return cron.getNextDateFrom(lastSuccess.startedAt).toMillis() <= Date.now();
  }
}
