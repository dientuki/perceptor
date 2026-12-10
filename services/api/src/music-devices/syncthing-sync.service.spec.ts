import { SyncthingSyncService } from './syncthing-sync.service';
import { SyncthingClient } from '@/clients/syncthing/client';
import {
  SYNCTHING_FOLDER_SETTINGS,
  SyncthingDevice,
  SyncthingFolder,
} from '@/clients/syncthing/types';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { PrismaService } from '@/prisma/prisma.service';
import { SettingsService } from '@/settings/settings.service';

// This suite exists because otherwise a wrong reconciliation fails with no error anywhere:
// a device or folder somebody else configured disappears from Syncthing, or phone sync reads
// "off" in Settings while every phone keeps receiving files, or Syncthing stays without a
// GUI login so any container on the network can reconfigure it, or it keeps announcing the
// installation to the community's servers while Settings says it does not.
describe('SyncthingSyncService.reconcile', () => {
  const OWN = 'OWN-ID';
  const PHONE = 'PHONE-ID';
  const GONE = 'GONE-ID';
  const FOREIGN = 'FOREIGN-ID';

  const row = (
    id: number,
    syncthingDeviceId: string,
    removedAt: Date | null = null,
  ) => ({
    id,
    name: `phone ${id}`,
    syncthingDeviceId,
    removedAt,
  });

  const folder = (id: string, deviceID: string): SyncthingFolder => ({
    id,
    label: id,
    path: `/media/library/${id}`,
    devices: [{ deviceID: OWN }, { deviceID }],
    ...SYNCTHING_FOLDER_SETTINGS,
  });

  const device = (deviceID: string): SyncthingDevice => ({
    deviceID,
    name: deviceID,
    paused: false,
  });

  function build(options: {
    rows: ReturnType<typeof row>[];
    enabled?: boolean;
    devices?: SyncthingDevice[];
    folders?: SyncthingFolder[];
    gui?: { user: string; password: string };
  }) {
    const devices = new Map(
      (options.devices ?? []).map((entry) => [entry.deviceID, entry]),
    );
    const folders = new Map(
      (options.folders ?? []).map((entry) => [entry.id, entry]),
    );
    const settings = {
      music_phone_sync_enabled: String(options.enabled ?? true),
    };

    const gui = { ...(options.gui ?? { user: '', password: '' }) };
    // https://docs.syncthing.net/users/config.html#options-element
    const syncthingOptions = {
      globalAnnounceEnabled: true,
      relaysEnabled: true,
      natEnabled: true,
      urAccepted: 0,
      crashReportingEnabled: true,
    };

    const client = {
      options: jest.fn(async () => ({ ...syncthingOptions })),
      setOptions: jest.fn(async (next: typeof syncthingOptions) => {
        Object.assign(syncthingOptions, next);
      }),
      gui: jest.fn(async () => ({ ...gui })),
      setGuiCredentials: jest.fn(async (user: string, password: string) => {
        Object.assign(gui, { user, password });
      }),
      status: jest.fn(async () => ({ myID: OWN })),
      listDevices: jest.fn(async () => [...devices.values()]),
      listFolders: jest.fn(async () => [...folders.values()]),
      putDevice: jest.fn(
        async (deviceID: string, name: string, paused: boolean) => {
          devices.set(deviceID, { deviceID, name, paused });
        },
      ),
      deleteDevice: jest.fn(async (id: string) => void devices.delete(id)),
      putFolder: jest.fn(
        async (id: string, label: string, path: string, ids: string[]) => {
          folders.set(id, {
            id,
            label,
            path,
            devices: [OWN, ...ids].map((deviceID) => ({ deviceID })),
            ...SYNCTHING_FOLDER_SETTINGS,
          });
        },
      ),
      deleteFolder: jest.fn(async (id: string) => void folders.delete(id)),
    };

    const service = new SyncthingSyncService(
      {
        musicDevice: { findMany: async () => options.rows },
      } as unknown as PrismaService,
      { getMap: async () => settings } as unknown as SettingsService,
      {
        resolveFromRoot: async (_root: string, path: string) =>
          `/media/library/${path}`,
      } as unknown as MediaRootsService,
      client as unknown as SyncthingClient,
    );
    return {
      service,
      client,
      devices,
      folders,
      settings: settings as Record<string, string>,
      gui,
      syncthingOptions,
    };
  }

  it('never deletes a device or folder Perceptor did not create', async () => {
    const { service, devices, folders } = build({
      rows: [row(1, PHONE), row(2, GONE, new Date())],
      devices: [device(OWN), device(FOREIGN), device(GONE)],
      folders: [
        folder('default', FOREIGN),
        folder('perceptor-device-notes', FOREIGN),
        folder('perceptor-device-2', GONE),
        folder('perceptor-device-9', FOREIGN),
      ],
    });

    await service.reconcile();

    expect([...devices.keys()].sort()).toEqual([FOREIGN, OWN, PHONE]);
    expect([...folders.keys()].sort()).toEqual([
      'default',
      'perceptor-device-1',
      'perceptor-device-notes',
    ]);
  });

  it('pauses every linked device when the switch is off and resumes them when it is on', async () => {
    const { service, devices, settings } = build({
      rows: [row(1, PHONE), row(2, GONE)],
      enabled: false,
      devices: [device(OWN), device(FOREIGN), device(PHONE)],
    });

    await service.reconcile();

    expect(devices.get(PHONE)?.paused).toBe(true);
    expect(devices.get(GONE)?.paused).toBe(true);
    expect(devices.get(FOREIGN)?.paused).toBe(false);

    settings.music_phone_sync_enabled = 'true';
    await service.reconcile();

    expect(devices.get(PHONE)?.paused).toBe(false);
    expect(devices.get(GONE)?.paused).toBe(false);
  });

  it('shares each folder with its own device only, and writes nothing once it matches', async () => {
    const { service, client, folders } = build({
      rows: [row(1, PHONE)],
      folders: [folder('perceptor-device-1', FOREIGN)],
    });

    await service.reconcile();
    await service.reconcile();

    expect(folders.get('perceptor-device-1')).toMatchObject({
      path: '/media/library/Devices/1',
      type: 'sendonly',
      devices: [{ deviceID: OWN }, { deviceID: PHONE }],
    });
    expect(client.putDevice).toHaveBeenCalledTimes(1);
    expect(client.putFolder).toHaveBeenCalledTimes(1);
  });

  it('applies a switch flipped during a run, once that run ends', async () => {
    const { service, devices, settings } = build({ rows: [row(1, PHONE)] });

    const first = service.reconcile();
    await Promise.resolve();
    await Promise.resolve();
    settings.music_phone_sync_enabled = 'false';
    await Promise.all([first, service.reconcile()]);

    expect(devices.get(PHONE)?.paused).toBe(true);
  });

  it('puts a random password on an unprotected GUI, once, and leaves a set one alone', async () => {
    const open = build({ rows: [] });

    await open.service.reconcile();
    await open.service.reconcile();

    expect(open.client.setGuiCredentials).toHaveBeenCalledTimes(1);
    expect(open.gui.user).toBe('perceptor');
    expect(open.gui.password.length).toBeGreaterThanOrEqual(32);

    const other = build({ rows: [] });
    await other.service.reconcile();
    expect(other.gui.password).not.toBe(open.gui.password);

    const locked = build({
      rows: [],
      gui: { user: 'someone', password: '$2a$hash' },
    });
    await locked.service.reconcile();
    expect(locked.client.setGuiCredentials).not.toHaveBeenCalled();
  });

  it('keeps the community servers off unless the internet switch is on, with no device linked', async () => {
    const { service, client, settings, syncthingOptions } = build({ rows: [] });
    const quiet = { urAccepted: -1, crashReportingEnabled: false };
    const off = {
      globalAnnounceEnabled: false,
      relaysEnabled: false,
      natEnabled: false,
      ...quiet,
    };

    await service.reconcile();
    await service.reconcile();

    expect(syncthingOptions).toEqual(off);
    expect(client.setOptions).toHaveBeenCalledTimes(1);

    settings.music_phone_sync_internet_enabled = 'true';
    await service.reconcile();

    expect(syncthingOptions).toEqual({
      globalAnnounceEnabled: true,
      relaysEnabled: true,
      natEnabled: true,
      ...quiet,
    });

    settings.music_phone_sync_internet_enabled = 'false';
    await service.reconcile();

    expect(syncthingOptions).toEqual(off);
  });

  it('resolves false instead of throwing when Syncthing does not answer', async () => {
    const { service, client } = build({ rows: [row(1, PHONE)] });
    client.gui.mockRejectedValue(new Error('connect ECONNREFUSED'));

    await expect(service.reconcile()).resolves.toBe(false);
  });
});
