import { Type } from '@nestjs/common';

import { MediaType } from '@/types/media';
import { AcquireEpisodesTask } from './tasks/acquire-episodes.task';
import { AcquireMoviesTask } from './tasks/acquire-movies.task';
import { AcquireMusicTask } from './tasks/acquire-music.task';
import { ImportListsTask } from './tasks/import-lists.task';
import { RefreshArtistImagesTask } from './tasks/refresh-artist-images.task';
import { RefreshArtistsTask } from './tasks/refresh-artists.task';
import { RefreshEpisodesTask } from './tasks/refresh-episodes.task';
import { RefreshMoviesTask } from './tasks/refresh-movies.task';
import { RefreshShowsTask } from './tasks/refresh-shows.task';

// Spec 035, REQ-1; Spec 045, REQ-9
export interface ScheduledTaskDefinition {
  id: string;
  defaultCron: string;
  handler: Type<ScheduledTaskHandler>;
  mediaType?: MediaType;
  // Spec 145, REQ-2
  requiresMusic?: boolean;
  // Spec 035, REQ-12
  catchUpOnBoot?: boolean;
}

/**
 * A task handler's contract. Every handler in `src/scheduler/tasks/` is a
 * no-op stub for this feature (spec.md § Out of Scope) — the body lands in
 * a follow-up spec, this interface is what it will still satisfy.
 */
export interface ScheduledTaskHandler {
  run(): Promise<{ itemsProcessed: number }>;
}

/** Derives the Settings key that holds a task's enabled flag from its id. */
export function scheduleEnabledSettingKey(taskId: string): string {
  return `schedule_${taskId}_enabled`;
}

/** Derives the Settings key that holds a task's cron cadence from its id. */
export function scheduleCronSettingKey(taskId: string): string {
  return `schedule_${taskId}_cron`;
}

export const SCHEDULED_TASKS: readonly ScheduledTaskDefinition[] = [
  {
    id: 'refresh_movies',
    defaultCron: '0 4 * * *',
    handler: RefreshMoviesTask,
    mediaType: 'movie',
  },
  {
    id: 'refresh_shows',
    defaultCron: '0 5 * * *',
    handler: RefreshShowsTask,
    mediaType: 'show',
  },
  {
    id: 'refresh_episodes',
    defaultCron: '0 6 * * *',
    handler: RefreshEpisodesTask,
    mediaType: 'show',
  },
  {
    id: 'acquire_episodes',
    defaultCron: '0 3 * * *',
    handler: AcquireEpisodesTask,
    mediaType: 'show',
    catchUpOnBoot: true,
  },
  {
    id: 'acquire_movies',
    defaultCron: '0 2 * * *',
    handler: AcquireMoviesTask,
    mediaType: 'movie',
    catchUpOnBoot: true,
  },
  {
    id: 'import_lists',
    defaultCron: '0 */6 * * *',
    handler: ImportListsTask,
  },
  // Spec 130, REQ-10
  {
    id: 'refresh_artist_images',
    defaultCron: '0 7 * * *',
    handler: RefreshArtistImagesTask,
  },
  // Spec 145, REQ-1 REQ-2
  {
    id: 'refresh_artists',
    defaultCron: '0 8 * * *',
    handler: RefreshArtistsTask,
    requiresMusic: true,
  },
  // Spec 155, REQ-5
  {
    id: 'acquire_music',
    defaultCron: '0 9 * * *',
    handler: AcquireMusicTask,
    requiresMusic: true,
  },
] as const;

export function findScheduledTask(
  id: string,
): ScheduledTaskDefinition | undefined {
  return SCHEDULED_TASKS.find((task) => task.id === id);
}
