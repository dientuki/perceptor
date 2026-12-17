import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MusicDeviceRebuildState } from '@prisma/client';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { SyncthingClient } from '@/clients/syncthing/client';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import {
  DEFAULT_DEVICES_PATH,
  DEVICES_PATH_KEY,
  LIBRARY_PATH_DEFAULTS,
  overlappingLibraryKeys,
} from '@/settings/devices-path';
import { SettingsService } from '@/settings/settings.service';
import { MusicDeviceRebuildDetails } from './entities/music-device-rebuild-details.entity';
import { oweDeviceRebuilds } from './owe-rebuild';
import { DeviceTargets, resolveDeviceTargets } from './rule-resolution';
import {
  SyncthingSyncService,
  syncthingFolderId,
} from './syncthing-sync.service';

const LIBRARY = 'library';
const ORPHAN_ALLOWANCE = 1;
const OPEN: MusicDeviceRebuildState[] = ['QUEUED', 'RUNNING'];

interface DeviceRef {
  id: number;
  userId: string;
  syncthingDeviceId: string;
  removedAt: Date | null;
}

const DEVICE_REF = {
  id: true,
  userId: true,
  syncthingDeviceId: true,
  removedAt: true,
} as const;

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_SYNC_DEVICE_GONE);
}

// Spec 156, REQ-7 REQ-9 REQ-10 NFR-8
@Injectable()
export class MusicDeviceRebuildService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicDeviceRebuildService.name);
  private ticking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly mediaRoots: MediaRootsService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly syncthing: SyncthingClient,
    private readonly sync: SyncthingSyncService,
  ) {}

  // Spec 156, REQ-7
  onApplicationBootstrap(): void {
    void this.oweEveryDevice()
      .catch((error: Error) => {
        this.logger.warn(`Devices not owed at boot: ${error.message}`);
      })
      .then(() => this.sweep());
  }

  // Spec 156, REQ-7 REQ-9
  @Cron('30 4 * * *')
  async oweEveryDevice(): Promise<void> {
    const removed: DeviceRef[] = await this.prisma.musicDevice.findMany({
      where: { removedAt: { not: null } },
      select: DEVICE_REF,
    });
    const unfinished: number[] = [];
    for (const device of removed) {
      if (!(await this.folderDeleted(device))) unfinished.push(device.id);
    }
    await oweDeviceRebuilds(this.prisma, {
      all: true,
      deviceIds: unfinished,
    });
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (await this.sync.reconcile()) await this.dropRemovedDevices();
      await this.startOwed();
    } catch (error) {
      this.logger.warn(
        `Owed device rebuilds not started: ${(error as Error).message}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  // Spec 156, REQ-6 REQ-9 NFR-1
  async claim(rebuildId: number): Promise<MusicDeviceRebuildDetails> {
    const rebuild = await this.openRebuild(rebuildId);
    const device: DeviceRef | null = await this.prisma.musicDevice.findUnique({
      where: { id: rebuild.deviceId },
      select: DEVICE_REF,
    });
    if (!device) throw gone();
    if (device.removedAt && (await this.folderDeleted(device))) {
      await this.close(rebuildId, 'DONE', null);
      throw gone();
    }

    try {
      const settings = await this.settings.getMap();
      const targets = device.removedAt
        ? null
        : await this.targetsOf(device, settings);
      if (targets) {
        await this.prisma.musicDevice.updateMany({
          where: { id: device.id },
          data: this.coverage(targets),
        });
      }
      return {
        rebuildId,
        outputRoot: await this.mediaRoots.resolveFromRoot(LIBRARY, '.'),
        deviceFolder: join(
          settings[DEVICES_PATH_KEY] || DEFAULT_DEVICES_PATH,
          String(device.id),
        ),
        deleteFolder: device.removedAt !== null,
        files: targets?.files ?? [],
        playlists: targets?.playlists ?? [],
      };
    } catch (error) {
      // Spec 156, NFR-8
      await this.discard(rebuildId, device.id);
      throw error;
    }
  }

  async started(rebuildId: number): Promise<boolean> {
    await this.openRebuild(rebuildId);
    await this.prisma.musicDeviceRebuild.updateMany({
      where: { id: rebuildId, finishedAt: null },
      data: { state: 'RUNNING', startedAt: new Date() },
    });
    return true;
  }

  // Spec 156, REQ-7 REQ-9
  async finished(
    rebuildId: number,
    linked: number,
    removed: number,
    errorKey: string | null,
  ): Promise<boolean> {
    const rebuild = await this.prisma.musicDeviceRebuild.findUnique({
      where: { id: rebuildId },
    });
    if (!rebuild) throw gone();
    if (rebuild.finishedAt !== null) return true;

    const stored = errorKey?.slice(0, 100) || null;
    const closed = await this.close(
      rebuildId,
      stored ? 'FAILED' : 'DONE',
      stored,
      { linked, removed },
    );
    if (!closed || stored) return true;

    const device: DeviceRef | null = await this.prisma.musicDevice.findUnique({
      where: { id: rebuild.deviceId },
      select: DEVICE_REF,
    });
    if (!device) return true;
    if (device.removedAt) {
      await this.sync.reconcile();
      await this.dropIfUnlisted(device);
      return true;
    }
    try {
      await this.syncthing.scan(syncthingFolderId(device.id));
    } catch (error) {
      this.logger.warn(
        `Device ${device.id} not rescanned: ${(error as Error).message}`,
      );
    }
    return true;
  }

  // Spec 156, NFR-8
  async reconcileOrphans(): Promise<number> {
    const open = await this.prisma.musicDeviceRebuild.findMany({
      where: { state: { in: OPEN } },
      select: { id: true, startedAt: true, orphanCount: true },
      orderBy: { id: 'asc' },
    });
    let orphaned = 0;
    for (const rebuild of open) {
      if (rebuild.startedAt === null) {
        await this.enqueue(rebuild.id);
        continue;
      }
      orphaned += 1;
      if (rebuild.orphanCount >= ORPHAN_ALLOWANCE) {
        await this.close(
          rebuild.id,
          'FAILED',
          ERROR_KEYS.MUSIC_SYNC_REBUILD_INTERRUPTED,
        );
        continue;
      }
      const { count } = await this.prisma.musicDeviceRebuild.updateMany({
        where: {
          id: rebuild.id,
          finishedAt: null,
          orphanCount: rebuild.orphanCount,
        },
        data: {
          state: 'QUEUED',
          startedAt: null,
          orphanCount: rebuild.orphanCount + 1,
        },
      });
      if (count > 0) await this.enqueue(rebuild.id);
    }
    return orphaned;
  }

  private async startOwed(): Promise<void> {
    const owed: DeviceRef[] = await this.prisma.musicDevice.findMany({
      where: { rebuildOwedAt: { not: null } },
      select: DEVICE_REF,
      orderBy: { id: 'asc' },
    });
    if (owed.length === 0) return;
    const settings = await this.settings.getMap();
    for (const device of owed) {
      try {
        await this.start(device, settings);
      } catch (error) {
        this.logger.warn(
          `Rebuild of device ${device.id} not started: ${(error as Error).message}`,
        );
      }
    }
  }

  // Spec 156, REQ-7 REQ-10 NFR-2
  private async start(
    device: DeviceRef,
    settings: Record<string, string>,
  ): Promise<void> {
    const open = await this.prisma.musicDeviceRebuild.count({
      where: { deviceId: device.id, state: { in: OPEN } },
    });
    if (open > 0) return;

    const refused = overlappingLibraryKeys(settings).length > 0;
    const targets =
      refused || device.removedAt
        ? null
        : await this.targetsOf(device, settings);

    const rebuildId = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicDevice.updateMany({
        where: { id: device.id, rebuildOwedAt: { not: null } },
        data: {
          rebuildOwedAt: null,
          ...(targets && this.coverage(targets)),
        },
      });
      if (count === 0) return null;
      const now = new Date();
      const rebuild = await tx.musicDeviceRebuild.create({
        data: {
          deviceId: device.id,
          createdAt: now,
          ...(refused && {
            state: 'FAILED',
            errorKey: ERROR_KEYS.SETTING_PATH_DEVICES_OVERLAP,
            finishedAt: now,
          }),
        },
      });
      return refused ? null : rebuild.id;
    });
    if (rebuildId === null) return;
    if (!(await this.enqueue(rebuildId))) {
      await this.discard(rebuildId, device.id);
    }
  }

  // Spec 156, REQ-4 REQ-6 REQ-8
  private async targetsOf(
    device: DeviceRef,
    settings: Record<string, string>,
  ): Promise<DeviceTargets> {
    const rules = await this.prisma.musicDeviceRule.findMany({
      where: { deviceId: device.id },
      select: { kind: true, artistId: true, albumId: true, playlistId: true },
    });
    const playlistIds = rules.flatMap((rule) =>
      rule.playlistId === null ? [] : [rule.playlistId],
    );
    const playlists = await this.prisma.userMusicPlaylist.findMany({
      where: { id: { in: playlistIds }, userId: device.userId },
      select: {
        id: true,
        userId: true,
        name: true,
        entries: { select: { position: true, spotifyTrackId: true } },
      },
    });
    const matches = await this.prisma.spotifyTrackMatch.findMany({
      where: {
        spotifyTrackId: {
          in: playlists.flatMap((playlist) =>
            playlist.entries.flatMap((entry) =>
              entry.spotifyTrackId === null ? [] : [entry.spotifyTrackId],
            ),
          ),
        },
      },
      select: { spotifyTrackId: true, trackId: true },
    });
    const tracks = rules.length
      ? await this.prisma.musicTrack.findMany({
          where: {
            filePath: { not: null },
            OR: [
              { album: { users: { some: { userId: device.userId } } } },
              { id: { in: matches.map((match) => match.trackId) } },
            ],
          },
          select: {
            id: true,
            filePath: true,
            album: {
              select: {
                id: true,
                artistId: true,
                users: {
                  where: { userId: device.userId },
                  select: { userId: true },
                },
              },
            },
            trackArtists: { select: { artistId: true } },
            artistOverrides: { select: { artistId: true } },
          },
        })
      : [];
    const outputRoot = await this.mediaRoots.resolveFromRoot(LIBRARY, '.');

    return resolveDeviceTargets(
      {
        userId: device.userId,
        pathMusic: settings['path_music'] ?? LIBRARY_PATH_DEFAULTS.path_music,
        rules,
        tracks,
        playlists,
        matches,
      },
      async (libraryPath) => {
        try {
          return (await stat(join(outputRoot, libraryPath))).size;
        } catch (error) {
          const { code } = error as NodeJS.ErrnoException;
          if (code === 'ENOENT' || code === 'ENOTDIR') return null;
          throw error;
        }
      },
    );
  }

  private coverage(targets: DeviceTargets) {
    return {
      fileCount: targets.fileCount,
      totalBytes: BigInt(targets.totalBytes),
    };
  }

  // Spec 156, REQ-9
  private async folderDeleted(device: DeviceRef): Promise<boolean> {
    const latest = await this.prisma.musicDeviceRebuild.findFirst({
      where: { deviceId: device.id, finishedAt: { not: null } },
      orderBy: { id: 'desc' },
      select: { state: true, createdAt: true },
    });
    return (
      latest?.state === 'DONE' &&
      device.removedAt !== null &&
      latest.createdAt >= device.removedAt
    );
  }

  private async dropRemovedDevices(): Promise<void> {
    const removed: DeviceRef[] = await this.prisma.musicDevice.findMany({
      where: { removedAt: { not: null }, rebuildOwedAt: null },
      select: DEVICE_REF,
    });
    for (const device of removed) await this.dropIfUnlisted(device);
  }

  // Spec 156, REQ-9
  private async dropIfUnlisted(device: DeviceRef): Promise<void> {
    if (!(await this.folderDeleted(device))) return;
    try {
      if (await this.sync.isListed(device)) return;
    } catch (error) {
      this.logger.warn(
        `Removed device ${device.id} kept: ${(error as Error).message}`,
      );
      return;
    }
    await this.prisma.musicDevice.deleteMany({
      where: { id: device.id, removedAt: { not: null } },
    });
  }

  private async openRebuild(id: number) {
    const rebuild = await this.prisma.musicDeviceRebuild.findUnique({
      where: { id },
    });
    if (!rebuild || rebuild.finishedAt !== null) throw gone();
    return rebuild;
  }

  private async close(
    id: number,
    state: MusicDeviceRebuildState,
    errorKey: string | null,
    counts: { linked?: number; removed?: number } = {},
  ): Promise<boolean> {
    const { count } = await this.prisma.musicDeviceRebuild.updateMany({
      where: { id, finishedAt: null },
      data: { state, errorKey, finishedAt: new Date(), ...counts },
    });
    return count > 0;
  }

  // Spec 156, NFR-8
  private async discard(rebuildId: number, deviceId: number): Promise<void> {
    await this.prisma.musicDeviceRebuild.deleteMany({
      where: { id: rebuildId, finishedAt: null },
    });
    await oweDeviceRebuilds(this.prisma, { deviceIds: [deviceId] });
  }

  private async enqueue(rebuildId: number): Promise<boolean> {
    const added = await this.convertQueue.enqueueDeviceRebuild(rebuildId);
    if (!added) {
      this.logger.warn(`Device rebuild ${rebuildId} not enqueued`);
    }
    return added;
  }
}
