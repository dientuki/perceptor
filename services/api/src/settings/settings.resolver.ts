import { Resolver, Query, Mutation, Args } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { SettingsService } from './settings.service';
import { Setting } from './entities/setting.entity';
import { SettingInput } from './dto/setting.input';
import { MASKED_SETTING_KEYS, STORED_SETTING_MASK } from './settings.catalog';
import { QbittorrentClient } from '@/clients/torrent/client';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaServerIndexService } from '@/media-server-index/media-server-index.service';
import { MEDIA_SERVER_NONE } from '@/clients/media-server/types';
import { AdminGuard } from '@/auth/guards/admin.guard';
import { Public } from '@/auth/decorators/public.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { isSupportedLocale } from '@/i18n/locales';
import { SchedulerService } from '@/scheduler/scheduler.service';
import { SyncthingSyncService } from '@/music-devices/syncthing-sync.service';
import {
  SCHEDULED_TASKS,
  scheduleCronSettingKey,
  scheduleEnabledSettingKey,
} from '@/scheduler/scheduler.registry';

// The eight `schedule_*` keys a settings change re-arms the scheduler for —
// derived from the same registry `SchedulerService.arm()` reads, so a fifth
// task added there is covered here with no edit needed. `movies_enabled`/
// `shows_enabled` are included too: flipping either changes which tasks
// `arm()` considers available (045-media-type-availability) — without
// re-arming here, turning a type off leaves its task's cron armed and
// firing until the next restart, behind a UI that correctly shows it as
// unavailable, with no error and no log line.
const SCHEDULE_SETTING_KEYS = [
  ...SCHEDULED_TASKS.flatMap((task) => [
    scheduleEnabledSettingKey(task.id),
    scheduleCronSettingKey(task.id),
  ]),
  'movies_enabled',
  'shows_enabled',
  // Spec 145, REQ-2
  'music_enabled',
];

// The four keys a media-server index rebuild depends on. Only these, and
// only when the submitted entry differs from what was already stored —
// MediaServerFields does not render host/port/apiKey while the client is
// 'none', so those keys are simply absent from a submission made from that
// state, and an absent key must never read as "changed to empty".
const MEDIA_SERVER_CONFIG_KEYS = [
  'media_server_client',
  'media_server_host',
  'media_server_port',
  'media_server_api_key',
];

// Spec 121, NFR-4; Spec 126, REQ-14 NFR-5; Spec 133, NFR-1
const HIDDEN_SETTING_KEYS = new Set([
  'opensubtitles_password',
  'opensubtitles_api_key',
  'subdivx_api_key',
  'youtube_cookies',
  'youtube_cookies_uploaded_at',
  'yt_dlp_version',
]);

// Spec 140, NFR-6
function toPublicRows<T extends { key: string; value: string }>(
  rows: T[],
): T[] {
  return rows
    .filter((row) => !HIDDEN_SETTING_KEYS.has(row.key))
    .map((row) =>
      MASKED_SETTING_KEYS.has(row.key)
        ? { ...row, value: row.value.trim() === '' ? '' : STORED_SETTING_MASK }
        : row,
    );
}

// Guards are applied per method, never at class level: `defaultUiLocale`
// must answer an unauthenticated request (it is read while rendering
// `/login`, before `web` knows who is asking). A class-level `AdminGuard`
// runs even on a method carrying `@Public()` — `@Public()` is read by
// `JwtAuthGuard` only — so it would reach for `req.user` on a request that
// has none (see `ffprobe-logs.resolver.ts` for the same precedent).
@Resolver(() => Setting)
export class SettingsResolver {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly qbittorrentClient: QbittorrentClient,
    private readonly mediaRootsService: MediaRootsService,
    private readonly mediaServerIndex: MediaServerIndexService,
    // SchedulerService is resolved lazily instead of injected: importing
    // SchedulerModule from SettingsModule made a file-level import cycle
    // (Settings -> Scheduler -> Indexer -> Movies -> ... -> Settings) that left
    // random modules `undefined` at boot (073). SchedulerModule is registered
    // in AppModule, so `strict: false` finds it.
    private readonly moduleRef: ModuleRef,
  ) {}

  private get schedulerService(): SchedulerService {
    return this.moduleRef.get(SchedulerService, { strict: false });
  }

  @Public()
  @Query(() => String, { name: 'defaultUiLocale', nullable: true })
  async defaultUiLocale(): Promise<string | null> {
    const map = await this.settingsService.getMap();
    const value = map['ui_locale'];
    return value && isSupportedLocale(value) ? value : null;
  }

  // Spec 096, REQ-2 REQ-4
  @Query(() => Boolean, {
    name: 'defaultDateMonthFirst',
    nullable: true,
    description:
      'Installation-wide date order: true = MM/DD/YYYY, false = DD/MM/YYYY. Null when the date_month_first setting is unset — fall through to the UI language. Any authenticated user; not public.',
  })
  async defaultDateMonthFirst(): Promise<boolean | null> {
    const map = await this.settingsService.getMap();
    const value = map['date_month_first'];
    if (value === 'true') return true;
    if (value === 'false') return false;
    return null;
  }

  @UseGuards(AdminGuard)
  @Query(() => [Setting], { name: 'settings' })
  async settings() {
    return toPublicRows(await this.settingsService.findAll());
  }

  @UseGuards(AdminGuard)
  @Mutation(() => [Setting], { name: 'updateSettings' })
  async updateSettings(
    @Args('entries', { type: () => [SettingInput] }) entries: SettingInput[],
    @CurrentUser() principal?: AuthPrincipal,
  ) {
    // Captured before the write so the comparison below is against what was
    // actually stored, not against this submission's own values.
    const before = await this.settingsService.getMap();

    const userId = principal?.type === 'user' ? principal.id : null;
    const result = toPublicRows(
      await this.settingsService.updateMany(entries, userId),
    );

    const changedDownloadsPath = entries.find(
      (entry) => entry.key === 'path_downloads',
    );
    if (changedDownloadsPath) {
      const absolutePath = await this.mediaRootsService.resolveFromRoot(
        'downloads',
        changedDownloadsPath.value,
      );
      await this.qbittorrentClient.setSavePath(absolutePath);
    }

    // A media-server config change invalidates the local index (034): fire a
    // rebuild, detached, the same "resolver fires the side effect" shape as
    // the downloads-path block above. Only keys actually present in this
    // submission are considered, and only when the value genuinely changed —
    // MediaServerFields omits host/port/apiKey while the client is 'none',
    // so their absence must never read as "changed to empty".
    const mediaServerChanged = entries.some(
      (entry) =>
        MEDIA_SERVER_CONFIG_KEYS.includes(entry.key) &&
        before[entry.key] !== entry.value,
    );
    if (mediaServerChanged) {
      const after = await this.settingsService.getMap();
      const clientId = after.media_server_client;
      if (
        clientId &&
        clientId !== MEDIA_SERVER_NONE &&
        after.media_server_host
      ) {
        void this.mediaServerIndex.rebuild(clientId, {
          host: after.media_server_host,
          port: after.media_server_port,
          apiKey: after.media_server_api_key,
        });
      }
    }

    const acquireEpisodesKey = scheduleEnabledSettingKey('acquire_episodes');
    const acquireEpisodesTurnedOn = entries.some(
      (entry) =>
        entry.key === acquireEpisodesKey &&
        entry.value === 'true' &&
        before[acquireEpisodesKey] !== 'true',
    );
    if (acquireEpisodesTurnedOn) {
      await this.schedulerService.stampAcquireEpisodesCutoff();
    }

    // Spec 035, REQ-3
    const scheduleChanged = entries.some(
      (entry) =>
        SCHEDULE_SETTING_KEYS.includes(entry.key) &&
        before[entry.key] !== entry.value,
    );
    if (scheduleChanged) {
      await this.schedulerService.arm();
    }

    // Spec 156, REQ-1b REQ-1c
    const phoneSyncChanged = entries.some(
      (entry) =>
        (entry.key === 'music_phone_sync_enabled' ||
          entry.key === 'music_phone_sync_internet_enabled') &&
        before[entry.key] !== entry.value,
    );
    if (phoneSyncChanged) {
      void this.moduleRef
        .get(SyncthingSyncService, { strict: false })
        .reconcile();
    }

    return result;
  }
}
