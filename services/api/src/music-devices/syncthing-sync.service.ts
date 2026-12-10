import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { SyncthingClient } from '@/clients/syncthing/client';
import {
  SYNCTHING_FOLDER_SETTINGS,
  SyncthingDevice,
  SyncthingFolder,
  SyncthingOptions,
} from '@/clients/syncthing/types';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { PrismaService } from '@/prisma/prisma.service';
import { SettingsService } from '@/settings/settings.service';
import { DEFAULT_DEVICES_PATH } from '@/settings/devices-path';

const FOLDER_ID_PREFIX = 'perceptor-device-';
const GUI_USER = 'perceptor';
const RESTART_POLL_MS = 250;
const RESTART_POLL_ATTEMPTS = 20;
const WARN_INTERVAL_MS = 60_000;

export function syncthingFolderId(deviceId: number): string {
  return `${FOLDER_ID_PREFIX}${deviceId}`;
}

interface DeviceRow {
  id: number;
  name: string;
  syncthingDeviceId: string;
  removedAt: Date | null;
}

// Spec 156, REQ-1b REQ-3 REQ-9 REQ-10
@Injectable()
export class SyncthingSyncService {
  private readonly logger = new Logger(SyncthingSyncService.name);
  private running: Promise<boolean> | null = null;
  private queued: Promise<boolean> | null = null;
  private warnedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly mediaRoots: MediaRootsService,
    private readonly syncthing: SyncthingClient,
  ) {}

  // Spec 156, REQ-1b REQ-10
  reconcile(): Promise<boolean> {
    if (!this.running) return this.start();
    this.queued ??= this.running.then(() => {
      this.queued = null;
      return this.start();
    });
    return this.queued;
  }

  // Spec 156, REQ-9
  async isListed(device: {
    id: number;
    syncthingDeviceId: string;
  }): Promise<boolean> {
    const [devices, folders] = await Promise.all([
      this.syncthing.listDevices(),
      this.syncthing.listFolders(),
    ]);
    return (
      devices.some((entry) => entry.deviceID === device.syncthingDeviceId) ||
      folders.some((folder) => folder.id === syncthingFolderId(device.id))
    );
  }

  private start(): Promise<boolean> {
    const run = this.apply()
      .then(() => true)
      .catch((error: Error) => {
        this.warn(error);
        return false;
      })
      .finally(() => {
        if (this.running === run) this.running = null;
      });
    this.running = run;
    return run;
  }

  private async apply(): Promise<void> {
    const rows: DeviceRow[] = await this.prisma.musicDevice.findMany({
      select: {
        id: true,
        name: true,
        syncthingDeviceId: true,
        removedAt: true,
      },
      orderBy: { id: 'asc' },
    });
    const settings = await this.settings.getMap();
    const paused = settings['music_phone_sync_enabled'] !== 'true';
    const devicesPath = settings['path_devices'] || DEFAULT_DEVICES_PATH;

    await this.lockGui();
    await this.applyOptions(
      settings['music_phone_sync_internet_enabled'] === 'true',
    );

    const [{ myID }, devices, folders] = await Promise.all([
      this.syncthing.status(),
      this.syncthing.listDevices(),
      this.syncthing.listFolders(),
    ]);
    const live = rows.filter((row) => !row.removedAt);

    await this.removeStale(rows, live, myID, devices, folders);

    for (const row of live) {
      if (row.syncthingDeviceId === myID) continue;
      const current = devices.find(
        (device) => device.deviceID === row.syncthingDeviceId,
      );
      if (!current || current.name !== row.name || current.paused !== paused) {
        await this.syncthing.putDevice(row.syncthingDeviceId, row.name, paused);
      }

      const folderId = syncthingFolderId(row.id);
      const path = await this.mediaRoots.resolveFromRoot(
        'library',
        join(devicesPath, String(row.id)),
      );
      const folder = folders.find((entry) => entry.id === folderId);
      if (!folder || !this.folderMatches(folder, row, path, myID)) {
        await this.syncthing.putFolder(folderId, row.name, path, [
          row.syncthingDeviceId,
        ]);
      }
    }
  }

  /**
   * Security guard: Syncthing ships with no GUI login, which lets any container on the network
   * read the CSRF token off `/` and drive the REST API without the key. The password is thrown
   * away on purpose, since api authenticates with the key alone and nothing else may get in.
   */
  private async lockGui(): Promise<void> {
    const { user, password } = await this.syncthing.gui();
    if (user && password) return;
    await this.syncthing.setGuiCredentials(
      GUI_USER,
      randomBytes(32).toString('base64url'),
    );
    await this.awaitRestart();
  }

  // Spec 156, REQ-1c AC-17
  private async applyOptions(internet: boolean): Promise<void> {
    const wanted: SyncthingOptions = {
      globalAnnounceEnabled: internet,
      relaysEnabled: internet,
      natEnabled: internet,
      urAccepted: -1,
      crashReportingEnabled: false,
    };
    const current = await this.syncthing.options();
    const matches = (Object.keys(wanted) as (keyof SyncthingOptions)[]).every(
      (key) => current[key] === wanted[key],
    );
    if (!matches) await this.syncthing.setOptions(wanted);
  }

  // Spec 156, NFR-4
  private async awaitRestart(): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, RESTART_POLL_MS));
      try {
        await this.syncthing.status();
        return;
      } catch (error) {
        if (attempt >= RESTART_POLL_ATTEMPTS) throw error;
      }
    }
  }

  // Spec 156, REQ-9
  private async removeStale(
    rows: DeviceRow[],
    live: DeviceRow[],
    myID: string,
    devices: SyncthingDevice[],
    folders: SyncthingFolder[],
  ): Promise<void> {
    const liveFolderIds = new Set(live.map((row) => syncthingFolderId(row.id)));
    const ownFolderId = new RegExp(`^${FOLDER_ID_PREFIX}\\d+$`);
    for (const folder of folders) {
      if (ownFolderId.test(folder.id) && !liveFolderIds.has(folder.id)) {
        await this.syncthing.deleteFolder(folder.id);
      }
    }

    const removed = new Set(
      rows.filter((row) => row.removedAt).map((row) => row.syncthingDeviceId),
    );
    for (const device of devices) {
      if (device.deviceID !== myID && removed.has(device.deviceID)) {
        await this.syncthing.deleteDevice(device.deviceID);
      }
    }
  }

  private folderMatches(
    folder: SyncthingFolder,
    row: DeviceRow,
    path: string,
    myID: string,
  ): boolean {
    const shared = folder.devices
      .map((device) => device.deviceID)
      .filter((deviceId) => deviceId !== myID);
    return (
      folder.label === row.name &&
      folder.path === path &&
      folder.type === SYNCTHING_FOLDER_SETTINGS.type &&
      folder.fsWatcherEnabled === SYNCTHING_FOLDER_SETTINGS.fsWatcherEnabled &&
      folder.rescanIntervalS === SYNCTHING_FOLDER_SETTINGS.rescanIntervalS &&
      folder.ignorePerms === SYNCTHING_FOLDER_SETTINGS.ignorePerms &&
      shared.length === 1 &&
      shared[0] === row.syncthingDeviceId
    );
  }

  private warn(error: Error): void {
    const now = Date.now();
    if (now - this.warnedAt < WARN_INTERVAL_MS) return;
    this.warnedAt = now;
    this.logger.warn(`Syncthing not reconciled: ${error.message}`);
  }
}
