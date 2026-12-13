jest.mock('@tus/server', () => ({ Server: class {} }));
jest.mock('@tus/file-store', () => ({ FileStore: class {} }));

import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard } from '@/auth/guards/admin.guard';
import { IS_PUBLIC_KEY } from '@/auth/decorators/public.decorator';
import { SettingsResolver } from './settings.resolver';
import { SettingsService } from './settings.service';
import { QbittorrentClient } from '@/clients/torrent/client';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaServerIndexService } from '@/media-server-index/media-server-index.service';
import { ModuleRef } from '@nestjs/core';
import { SchedulerService } from '@/scheduler/scheduler.service';

// This suite exists because otherwise a guard applied at the wrong level
// fails with no error anywhere except on an anonymous request: a class-level
// `AdminGuard` on this resolver would reach `defaultUiLocale` even though it
// carries `@Public()` (only `JwtAuthGuard` reads that decorator), throwing on
// every logged-out visit to `/login` — exactly the population that has no
// way to report it. Asserting this by calling the resolver would not catch
// it, since a mock guard context would let any credential through; this
// reads the metadata Nest actually attaches to each method instead, the same
// technique `ffprobe-logs.resolver.spec.ts` uses for the same reason.
describe('SettingsResolver guard wiring', () => {
  const isPublic = (methodName: keyof SettingsResolver) =>
    Reflect.getMetadata(
      IS_PUBLIC_KEY,
      SettingsResolver.prototype[methodName],
    ) === true;

  const requiresAdmin = (methodName: keyof SettingsResolver) => {
    const classGuards: unknown[] =
      Reflect.getMetadata(GUARDS_METADATA, SettingsResolver) ?? [];
    const methodGuards: unknown[] =
      Reflect.getMetadata(
        GUARDS_METADATA,
        SettingsResolver.prototype[methodName],
      ) ?? [];
    return (
      classGuards.includes(AdminGuard) || methodGuards.includes(AdminGuard)
    );
  };

  it('guards settings with AdminGuard', () => {
    expect(requiresAdmin('settings')).toBe(true);
  });

  it('guards updateSettings with AdminGuard', () => {
    expect(requiresAdmin('updateSettings')).toBe(true);
  });

  it('leaves defaultUiLocale free of AdminGuard and marks it @Public()', () => {
    expect(requiresAdmin('defaultUiLocale')).toBe(false);
    expect(isPublic('defaultUiLocale')).toBe(true);
  });

  it('does not mark the admin-only operations as @Public()', () => {
    expect(isPublic('settings')).toBe(false);
    expect(isPublic('updateSettings')).toBe(false);
  });

  // Spec 096, REQ-2 REQ-4
  it('leaves defaultDateMonthFirst neither @Public() nor behind AdminGuard', () => {
    expect(isPublic('defaultDateMonthFirst')).toBe(false);
    expect(requiresAdmin('defaultDateMonthFirst')).toBe(false);
  });
});

// This suite exists because otherwise an unset `date_month_first` row read as
// `false` would force day-first dates on every English-language user, with no
// error anywhere: only "true" and "false" may decide the order, and every
// other stored value (the seeded "", a missing row, a hand-edited "yes") must
// answer `null` so the UI falls through to the user's language.
describe('SettingsResolver defaultDateMonthFirst value mapping', () => {
  const read = (map: Record<string, string>) => {
    const settingsService = {
      getMap: jest.fn().mockResolvedValue(map),
    } as unknown as SettingsService;
    const resolver = new SettingsResolver(
      settingsService,
      {} as QbittorrentClient,
      {} as MediaRootsService,
      {} as MediaServerIndexService,
      {} as ModuleRef,
    );
    return resolver.defaultDateMonthFirst();
  };

  // Spec 096, REQ-5
  it('maps "true" to true', async () => {
    await expect(read({ date_month_first: 'true' })).resolves.toBe(true);
  });

  it('maps "false" to false', async () => {
    await expect(read({ date_month_first: 'false' })).resolves.toBe(false);
  });

  it('maps the empty string to null', async () => {
    await expect(read({ date_month_first: '' })).resolves.toBeNull();
  });

  it('maps a missing key to null', async () => {
    await expect(read({})).resolves.toBeNull();
  });

  it('maps an unrecognised value to null', async () => {
    await expect(read({ date_month_first: 'yes' })).resolves.toBeNull();
  });
});

// This suite exists because otherwise flipping `movies_enabled`/
// `shows_enabled` off would leave that media type's scheduled task armed and
// firing on its old cron until the next process restart, behind a UI that
// correctly reports the task as unavailable — no error, no log line
// anywhere (045-media-type-availability, api/plan.md § Steps 10).
describe('SettingsResolver updateSettings re-arm guard', () => {
  const buildResolver = (before: Record<string, string>) => {
    const settingsService = {
      getMap: jest.fn().mockResolvedValue(before),
      updateMany: jest.fn().mockResolvedValue([]),
    } as unknown as SettingsService;
    const qbittorrentClient = {
      setSavePath: jest.fn(),
    } as unknown as QbittorrentClient;
    const mediaRootsService = {
      resolveFromRoot: jest.fn(),
    } as unknown as MediaRootsService;
    const mediaServerIndex = {
      rebuild: jest.fn(),
    } as unknown as MediaServerIndexService;
    const schedulerService = {
      arm: jest.fn().mockResolvedValue(undefined),
      stampAcquireEpisodesCutoff: jest.fn().mockResolvedValue(undefined),
    } as unknown as SchedulerService;

    const resolver = new SettingsResolver(
      settingsService,
      qbittorrentClient,
      mediaRootsService,
      mediaServerIndex,
      { get: () => schedulerService } as unknown as ModuleRef,
    );

    return { resolver, schedulerService };
  };

  it('calls arm() when a submission changes only movies_enabled', async () => {
    const { resolver, schedulerService } = buildResolver({
      movies_enabled: 'true',
    });

    await resolver.updateSettings([{ key: 'movies_enabled', value: 'false' }]);

    expect(schedulerService.arm).toHaveBeenCalledTimes(1);
  });

  it('calls arm() when a submission changes only shows_enabled', async () => {
    const { resolver, schedulerService } = buildResolver({
      shows_enabled: 'true',
    });

    await resolver.updateSettings([{ key: 'shows_enabled', value: 'false' }]);

    expect(schedulerService.arm).toHaveBeenCalledTimes(1);
  });

  // Spec 145, REQ-2
  it('calls arm() when a submission changes only music_enabled', async () => {
    const { resolver, schedulerService } = buildResolver({
      music_enabled: 'true',
    });

    await resolver.updateSettings([{ key: 'music_enabled', value: 'false' }]);

    expect(schedulerService.arm).toHaveBeenCalledTimes(1);
  });

  it('does not call arm() when the submission does not change movies_enabled/shows_enabled', async () => {
    const { resolver, schedulerService } = buildResolver({
      movies_enabled: 'true',
      some_other_key: 'x',
    });

    await resolver.updateSettings([{ key: 'some_other_key', value: 'y' }]);

    expect(schedulerService.arm).not.toHaveBeenCalled();
  });
});

// This suite exists because every Settings tab re-submits every boolean key:
// if an unrelated save moved the acquire_episodes backlog cutoff, the window
// would quietly slide forward and yesterday's episodes would stop being
// eligible, with no error anywhere.
describe('SettingsResolver updateSettings acquire_episodes cutoff stamp', () => {
  const key = 'schedule_acquire_episodes_enabled';

  const buildResolver = (before: Record<string, string>) => {
    const settingsService = {
      getMap: jest.fn().mockResolvedValue(before),
      updateMany: jest.fn().mockResolvedValue([]),
    } as unknown as SettingsService;
    const schedulerService = {
      arm: jest.fn().mockResolvedValue(undefined),
      stampAcquireEpisodesCutoff: jest.fn().mockResolvedValue(undefined),
    } as unknown as SchedulerService;
    const resolver = new SettingsResolver(
      settingsService,
      { setSavePath: jest.fn() } as unknown as QbittorrentClient,
      { resolveFromRoot: jest.fn() } as unknown as MediaRootsService,
      { rebuild: jest.fn() } as unknown as MediaServerIndexService,
      { get: () => schedulerService } as unknown as ModuleRef,
    );
    return { resolver, schedulerService };
  };

  it('stamps the cutoff when the switch flips from off to on', async () => {
    const { resolver, schedulerService } = buildResolver({ [key]: 'false' });
    await resolver.updateSettings([{ key, value: 'true' }]);
    expect(schedulerService.stampAcquireEpisodesCutoff).toHaveBeenCalledTimes(
      1,
    );
  });

  it('stamps the cutoff when the row was never stored', async () => {
    const { resolver, schedulerService } = buildResolver({});
    await resolver.updateSettings([{ key, value: 'true' }]);
    expect(schedulerService.stampAcquireEpisodesCutoff).toHaveBeenCalledTimes(
      1,
    );
  });

  it('does not move the cutoff when an already-on switch is re-submitted', async () => {
    const { resolver, schedulerService } = buildResolver({ [key]: 'true' });
    await resolver.updateSettings([{ key, value: 'true' }]);
    expect(schedulerService.stampAcquireEpisodesCutoff).not.toHaveBeenCalled();
  });

  it('does not stamp when the switch is turned off', async () => {
    const { resolver, schedulerService } = buildResolver({ [key]: 'true' });
    await resolver.updateSettings([{ key, value: 'false' }]);
    expect(schedulerService.stampAcquireEpisodesCutoff).not.toHaveBeenCalled();
  });
});

// This suite exists because otherwise the OpenSubtitles password, its API key
// (spec 133) or the Subdivx API key would reach `web` in the `settings` query (and in the
// `updateSettings` result) with no error anywhere: both are plain Setting rows
// and `findAll()` returns every row. The filter lives in the resolver because
// `getMap()` still needs the rows. Spec 121, NFR-4.
describe('SettingsResolver secret filtering', () => {
  const rows = [
    { key: 'opensubtitles_username', value: 'user' },
    { key: 'opensubtitles_password', value: 'hunter2' },
    { key: 'opensubtitles_api_key', value: 'os-app-key' },
    { key: 'subdivx_api_key', value: 'subdivx-secret' },
    { key: 'movies_enabled', value: 'true' },
  ];

  const build = () => {
    const settingsService = {
      findAll: jest.fn().mockResolvedValue(rows),
      getMap: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue(rows),
    } as unknown as SettingsService;
    return new SettingsResolver(
      settingsService,
      {} as QbittorrentClient,
      {} as MediaRootsService,
      {} as MediaServerIndexService,
      { get: jest.fn() } as unknown as ModuleRef,
    );
  };

  it('omits every secret from the settings query and keeps the rest', async () => {
    const keys = (await build().settings()).map((row) => row.key);
    expect(keys).toEqual(['opensubtitles_username', 'movies_enabled']);
  });

  it('omits every secret from the updateSettings result', async () => {
    const result = await build().updateSettings([
      { key: 'ui_locale', value: 'en' },
    ]);
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(JSON.stringify(result)).not.toContain('os-app-key');
    expect(JSON.stringify(result)).not.toContain('subdivx-secret');
  });
});

// This suite exists because otherwise the Discogs token would reach `web` in
// clear text through `settings` or the `updateSettings` result, with no error
// anywhere: it is a plain Setting row that must still be listed, so the
// hidden-key filter does not cover it. Spec 140, NFR-6.
describe('SettingsResolver discogs_token masking', () => {
  const build = (token: string) => {
    const rows = [
      { key: 'discogs_token', value: token },
      { key: 'movie_db_api_key', value: 'tmdb-key' },
    ];
    const settingsService = {
      findAll: jest.fn().mockResolvedValue(rows),
      getMap: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue(rows),
    } as unknown as SettingsService;
    return new SettingsResolver(
      settingsService,
      {} as QbittorrentClient,
      {} as MediaRootsService,
      {} as MediaServerIndexService,
      { get: jest.fn() } as unknown as ModuleRef,
    );
  };

  it.each([
    ['real-token', 'stored'],
    ['', ''],
    ['  ', ''],
  ])(
    'reports a stored value of %j as %j and leaves other keys alone',
    async (token, shown) => {
      const expected = [
        { key: 'discogs_token', value: shown },
        { key: 'movie_db_api_key', value: 'tmdb-key' },
      ];

      await expect(build(token).settings()).resolves.toEqual(expected);
      await expect(
        build(token).updateSettings([{ key: 'ui_locale', value: 'en' }]),
      ).resolves.toEqual(expected);
    },
  );
});
