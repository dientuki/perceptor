import { Injectable, Logger } from '@nestjs/common';
import { SyncthingClient, SyncthingError } from '@/clients/syncthing/client';
import {
  SyncthingConnections,
  SyncthingDeviceStats,
} from '@/clients/syncthing/types';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { heldArtistWhere, ownedAlbumWhere } from '@/music/ownership';
import { isUniqueViolation } from '@/music/rows';
import { PrismaService } from '@/prisma/prisma.service';
import { overlappingLibraryKeys } from '@/settings/devices-path';
import { SettingsService } from '@/settings/settings.service';
import {
  MusicDevice,
  MusicDeviceSyncStatus,
  MusicSyncServer,
} from './entities/music-device.entity';
import { MusicDeviceRule } from './entities/music-device-rule.entity';
import {
  MusicDeviceRebuildState,
  MusicDeviceRuleKind,
} from './entities/music-device.enums';
import { MusicDeviceRebuildService } from './music-device-rebuild.service';
import { oweDeviceRebuilds } from './owe-rebuild';
import {
  SyncthingSyncService,
  syncthingFolderId,
} from './syncthing-sync.service';

const MAX_NAME_LENGTH = 100;

interface DeviceRow {
  id: number;
  userId: string;
  name: string;
  syncthingDeviceId: string;
  fileCount: number;
  totalBytes: bigint;
  rebuildOwedAt: Date | null;
  createdAt: Date;
}

interface Presence {
  connections: SyncthingConnections;
  stats: SyncthingDeviceStats;
}

type RequestKey = object;

type HeldRule = MusicDeviceRule & { deviceId: number };

const UNREACHABLE: MusicDeviceSyncStatus = {
  reachable: false,
  connected: null,
  lastSeenAt: null,
  completion: null,
  needBytes: null,
};

function deviceNotFound() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_SYNC_DEVICE_NOT_FOUND);
}

function ruleNotFound() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_SYNC_RULE_NOT_FOUND);
}

function syncthingUnavailable() {
  return i18nError.serviceUnavailable(
    ERROR_KEYS.MUSIC_SYNC_SYNCTHING_UNAVAILABLE,
  );
}

function deviceName(name: string): string {
  const trimmed = name.trim();
  const length = [...trimmed].length;
  if (length === 0 || length > MAX_NAME_LENGTH) {
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_SYNC_DEVICE_NAME_INVALID);
  }
  return trimmed;
}

// Spec 156, REQ-2 REQ-3 REQ-4 REQ-5 REQ-9 REQ-10 REQ-12
@Injectable()
export class MusicDevicesService {
  private readonly logger = new Logger(MusicDevicesService.name);
  private readonly presences = new WeakMap<
    RequestKey,
    Promise<Presence | null>
  >();
  private readonly held = new WeakMap<RequestKey, Promise<HeldRule[]>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly settings: SettingsService,
    private readonly syncthing: SyncthingClient,
    private readonly sync: SyncthingSyncService,
    private readonly rebuilds: MusicDeviceRebuildService,
  ) {}

  async list(userId: string): Promise<MusicDevice[]> {
    await this.capabilities.assertPhoneSyncAvailable();
    const rows: DeviceRow[] = await this.prisma.musicDevice.findMany({
      where: { userId, removedAt: null },
      orderBy: { id: 'asc' },
    });
    return Promise.all(rows.map((row) => this.view(row)));
  }

  async server(): Promise<MusicSyncServer> {
    await this.capabilities.assertPhoneSyncAvailable();
    try {
      const { myID } = await this.syncthing.status();
      return { reachable: true, deviceId: myID };
    } catch (error) {
      this.warn(error);
      return { reachable: false, deviceId: null };
    }
  }

  // Spec 156, REQ-3 AC-3
  async add(
    name: string,
    syncthingDeviceId: string,
    userId: string,
  ): Promise<MusicDevice> {
    await this.capabilities.assertPhoneSyncAvailable();
    const label = deviceName(name);
    const deviceId = await this.normalisedDeviceId(syncthingDeviceId);
    const taken = await this.prisma.musicDevice.findFirst({
      where: { syncthingDeviceId: deviceId },
      select: { id: true },
    });
    if (taken) throw i18nError.conflict(ERROR_KEYS.MUSIC_SYNC_DEVICE_TAKEN);
    // Spec 156, NFR-2
    if (overlappingLibraryKeys(await this.settings.getMap()).length > 0) {
      throw i18nError.badRequest(ERROR_KEYS.SETTING_PATH_DEVICES_OVERLAP);
    }

    let row: DeviceRow;
    try {
      row = await this.prisma.musicDevice.create({
        data: { userId, name: label, syncthingDeviceId: deviceId },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw i18nError.conflict(ERROR_KEYS.MUSIC_SYNC_DEVICE_TAKEN);
    }
    try {
      await this.syncthing.putDevice(deviceId, label, false);
    } catch (error) {
      await this.prisma.musicDevice.deleteMany({ where: { id: row.id } });
      this.warn(error);
      throw syncthingUnavailable();
    }

    await oweDeviceRebuilds(this.prisma, { deviceIds: [row.id] });
    await this.sync.reconcile();
    await this.rebuilds.sweep();
    return this.viewOf(row.id, userId);
  }

  async rename(
    id: number,
    name: string,
    userId: string,
  ): Promise<MusicDevice> {
    await this.capabilities.assertPhoneSyncAvailable();
    await this.ownedDevice(id, userId);
    await this.prisma.musicDevice.updateMany({
      where: { id, userId, removedAt: null },
      data: { name: deviceName(name) },
    });
    await this.sync.reconcile();
    return this.viewOf(id, userId);
  }

  // Spec 156, REQ-9
  async remove(id: number, userId: string): Promise<boolean> {
    await this.capabilities.assertPhoneSyncAvailable();
    await this.ownedDevice(id, userId);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicDevice.updateMany({
        where: { id, userId, removedAt: null },
        data: { removedAt: new Date() },
      });
      if (count === 0) throw deviceNotFound();
      await tx.musicDeviceRule.deleteMany({ where: { deviceId: id } });
      await oweDeviceRebuilds(tx, { deviceIds: [id] });
    });
    await this.sync.reconcile();
    await this.rebuilds.sweep();
    return true;
  }

  // Spec 156, REQ-4 REQ-12 AC-15
  async addRule(
    deviceId: number,
    kind: MusicDeviceRuleKind,
    targetId: number | null,
    userId: string,
  ): Promise<MusicDeviceRule> {
    await this.capabilities.assertPhoneSyncAvailable();
    await this.ownedDevice(deviceId, userId);
    if ((kind === 'ALL') !== (targetId === null)) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_SYNC_RULE_INVALID);
    }
    const target = await this.ownedTarget(kind, targetId, userId);

    let rule: MusicDeviceRule;
    try {
      rule = await this.prisma.musicDeviceRule.create({
        data: { deviceId, kind, ...target },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw i18nError.conflict(ERROR_KEYS.MUSIC_SYNC_RULE_EXISTS);
    }
    await oweDeviceRebuilds(this.prisma, { deviceIds: [deviceId] });
    await this.rebuilds.sweep();
    return rule;
  }

  async removeRule(id: number, userId: string): Promise<boolean> {
    await this.capabilities.assertPhoneSyncAvailable();
    const rule = await this.prisma.musicDeviceRule.findFirst({
      where: { id },
      select: { deviceId: true },
    });
    if (!rule) throw ruleNotFound();
    const owned = await this.findOwned(rule.deviceId, userId);
    if (!owned) throw ruleNotFound();

    const { count } = await this.prisma.musicDeviceRule.deleteMany({
      where: { id },
    });
    if (count === 0) throw ruleNotFound();
    await oweDeviceRebuilds(this.prisma, { deviceIds: [rule.deviceId] });
    await this.rebuilds.sweep();
    return true;
  }

  // Spec 156, REQ-7
  async rebuild(id: number, userId: string): Promise<MusicDevice> {
    await this.capabilities.assertPhoneSyncAvailable();
    await this.ownedDevice(id, userId);
    await oweDeviceRebuilds(this.prisma, { deviceIds: [id] });
    await this.rebuilds.sweep();
    return this.viewOf(id, userId);
  }

  rulesOf(deviceId: number): Promise<MusicDeviceRule[]> {
    return this.prisma.musicDeviceRule.findMany({
      where: { deviceId },
      orderBy: { id: 'asc' },
    });
  }

  // Spec 156, REQ-10 AC-11
  async syncStatus(
    device: { id: number; syncthingDeviceId: string },
    request: RequestKey,
  ): Promise<MusicDeviceSyncStatus> {
    let presence = this.presences.get(request);
    if (!presence) {
      presence = this.presence();
      this.presences.set(request, presence);
    }
    const known = await presence;
    if (!known) return UNREACHABLE;

    const { connections, stats } = known;
    const lastSeen = Date.parse(
      stats[device.syncthingDeviceId]?.lastSeen ?? '',
    );
    const status: MusicDeviceSyncStatus = {
      reachable: true,
      connected:
        connections.connections[device.syncthingDeviceId]?.connected ?? false,
      // Spec 156, REQ-10
      lastSeenAt: lastSeen > 0 ? new Date(lastSeen) : null,
      completion: null,
      needBytes: null,
    };
    try {
      const { completion, needBytes } = await this.syncthing.completion(
        syncthingFolderId(device.id),
        device.syncthingDeviceId,
      );
      return { ...status, completion, needBytes };
    } catch (error) {
      // Spec 156, REQ-10
      if (error instanceof SyncthingError && error.status === 404) {
        return status;
      }
      this.warn(error);
      return UNREACHABLE;
    }
  }

  // Spec 156, REQ-5
  async deviceIds(
    kind: Exclude<MusicDeviceRuleKind, 'ALL'>,
    targetId: number,
    userId: string,
    request: RequestKey,
  ): Promise<number[]> {
    let held = this.held.get(request);
    if (!held) {
      held = this.rulesHeldBy(userId);
      this.held.set(request, held);
    }
    const field = (
      { ARTIST: 'artistId', ALBUM: 'albumId', PLAYLIST: 'playlistId' } as const
    )[kind];
    return (await held)
      .filter((rule) => rule.kind === kind && rule[field] === targetId)
      .map((rule) => rule.deviceId)
      .sort((a, b) => a - b);
  }

  private async rulesHeldBy(userId: string): Promise<HeldRule[]> {
    const devices = await this.prisma.musicDevice.findMany({
      where: { userId, removedAt: null },
      select: { id: true },
    });
    if (devices.length === 0) return [];
    return this.prisma.musicDeviceRule.findMany({
      where: { deviceId: { in: devices.map((device) => device.id) } },
    });
  }

  private async presence(): Promise<Presence | null> {
    try {
      const [connections, stats] = await Promise.all([
        this.syncthing.connections(),
        this.syncthing.deviceStats(),
      ]);
      return { connections, stats };
    } catch (error) {
      this.warn(error);
      return null;
    }
  }

  // Spec 156, REQ-3
  private async normalisedDeviceId(input: string): Promise<string> {
    const typed = input.trim();
    let normalised: string | null = null;
    let own: string;
    try {
      if (typed) normalised = await this.syncthing.validateDeviceId(typed);
      if (!normalised) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_SYNC_DEVICE_ID_INVALID);
      }
      own = (await this.syncthing.status()).myID;
    } catch (error) {
      if (!(error instanceof SyncthingError)) throw error;
      this.warn(error);
      throw syncthingUnavailable();
    }
    if (normalised === own) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_SYNC_DEVICE_IS_SERVER);
    }
    return normalised;
  }

  // Spec 156, REQ-12
  private async ownedTarget(
    kind: MusicDeviceRuleKind,
    targetId: number | null,
    userId: string,
  ): Promise<{
    artistId?: number;
    albumId?: number;
    playlistId?: number;
  }> {
    if (targetId === null) return {};
    const select = { id: true } as const;
    const [found, target] =
      kind === 'ARTIST'
        ? [
            await this.prisma.musicArtist.findFirst({
              where: { id: targetId, ...heldArtistWhere(userId) },
              select,
            }),
            { artistId: targetId },
          ]
        : kind === 'ALBUM'
          ? [
              await this.prisma.musicAlbum.findFirst({
                where: { id: targetId, ...ownedAlbumWhere(userId) },
                select,
              }),
              { albumId: targetId },
            ]
          : [
              await this.prisma.userMusicPlaylist.findFirst({
                where: { id: targetId, userId },
                select,
              }),
              { playlistId: targetId },
            ];
    if (!found) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    return target;
  }

  /**
   * Security guard: every operation that names a device or a rule goes through this, so one user
   * can never read or change another's phone. A foreign id answers exactly like a missing one.
   */
  private findOwned(id: number, userId: string): Promise<DeviceRow | null> {
    return this.prisma.musicDevice.findFirst({
      where: { id, userId, removedAt: null },
    });
  }

  private async ownedDevice(id: number, userId: string): Promise<DeviceRow> {
    const row = await this.findOwned(id, userId);
    if (!row) throw deviceNotFound();
    return row;
  }

  private async viewOf(id: number, userId: string): Promise<MusicDevice> {
    return this.view(await this.ownedDevice(id, userId));
  }

  // Spec 156, REQ-10
  private async view(row: DeviceRow): Promise<MusicDevice> {
    const latest = await this.prisma.musicDeviceRebuild.findFirst({
      where: { deviceId: row.id },
      orderBy: { id: 'desc' },
    });
    const done = await this.prisma.musicDeviceRebuild.findFirst({
      where: { deviceId: row.id, state: 'DONE' },
      orderBy: { id: 'desc' },
    });
    const open = latest?.state === 'QUEUED' || latest?.state === 'RUNNING';
    const rebuildState: MusicDeviceRebuildState =
      !open && row.rebuildOwedAt ? 'QUEUED' : (latest?.state ?? 'DONE');
    return {
      id: row.id,
      name: row.name,
      syncthingDeviceId: row.syncthingDeviceId,
      fileCount: row.fileCount,
      totalBytes: Number(row.totalBytes),
      rebuildState,
      lastRebuiltAt: done?.finishedAt ?? null,
      lastErrorKey: rebuildState === 'FAILED' ? (latest?.errorKey ?? null) : null,
      createdAt: row.createdAt,
    };
  }

  private warn(error: unknown): void {
    this.logger.warn(`Syncthing: ${(error as Error).message}`);
  }
}
