import { Injectable } from '@nestjs/common';
import { HTTP_METHOD } from '@/types/http';
import { syncthingApiKey, syncthingAuthHeaders } from './auth';
import {
  SYNCTHING_FOLDER_SETTINGS,
  SyncthingApi,
  SyncthingCompletion,
  SyncthingConnections,
  SyncthingDevice,
  SyncthingDeviceStats,
  SyncthingFolder,
  SyncthingGui,
  SyncthingOptions,
  SyncthingSystemStatus,
} from './types';

const DEFAULT_URL = 'http://syncthing:8384';
const TIMEOUT_MS = 8000;

export class SyncthingError extends Error {
  constructor(
    message: string,
    public readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'SyncthingError';
  }
}

// Spec 156, NFR-4 NFR-5
@Injectable()
export class SyncthingClient implements SyncthingApi {
  // https://docs.syncthing.net/rest/system-status-get.html
  status(): Promise<SyncthingSystemStatus> {
    return this.json('/rest/system/status');
  }

  // https://docs.syncthing.net/rest/svc-deviceid-get.html
  async validateDeviceId(id: string): Promise<string | null> {
    const body = await this.json<{ id?: string; error?: string }>(
      `/rest/svc/deviceid?${new URLSearchParams({ id })}`,
    );
    return body.id ?? null;
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-options-rest-config-ldap-rest-config-gui
  gui(): Promise<SyncthingGui> {
    return this.json('/rest/config/gui');
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-options-rest-config-ldap-rest-config-gui
  async setGuiCredentials(user: string, password: string): Promise<void> {
    await this.request('/rest/config/gui', HTTP_METHOD.PATCH, {
      user,
      password,
    });
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-options-rest-config-ldap-rest-config-gui
  options(): Promise<SyncthingOptions> {
    return this.json('/rest/config/options');
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-options-rest-config-ldap-rest-config-gui
  async setOptions(options: SyncthingOptions): Promise<void> {
    await this.request('/rest/config/options', HTTP_METHOD.PATCH, options);
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-folders-rest-config-devices
  listDevices(): Promise<SyncthingDevice[]> {
    return this.json('/rest/config/devices');
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-folders-id-rest-config-devices-id
  async putDevice(id: string, name: string, paused: boolean): Promise<void> {
    await this.request(
      `/rest/config/devices/${encodeURIComponent(id)}`,
      HTTP_METHOD.PUT,
      {
        deviceID: id,
        name,
        paused,
      },
    );
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-folders-id-rest-config-devices-id
  async deleteDevice(id: string): Promise<void> {
    await this.request(
      `/rest/config/devices/${encodeURIComponent(id)}`,
      HTTP_METHOD.DELETE,
    );
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-folders-rest-config-devices
  listFolders(): Promise<SyncthingFolder[]> {
    return this.json('/rest/config/folders');
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-folders-id-rest-config-devices-id
  async putFolder(
    folderId: string,
    label: string,
    path: string,
    deviceIds: string[],
  ): Promise<void> {
    await this.request(
      `/rest/config/folders/${encodeURIComponent(folderId)}`,
      HTTP_METHOD.PUT,
      {
        id: folderId,
        label,
        path,
        devices: deviceIds.map((deviceID) => ({ deviceID })),
        ...SYNCTHING_FOLDER_SETTINGS,
      },
    );
  }

  // https://docs.syncthing.net/rest/config.html#rest-config-folders-id-rest-config-devices-id
  async deleteFolder(folderId: string): Promise<void> {
    await this.request(
      `/rest/config/folders/${encodeURIComponent(folderId)}`,
      HTTP_METHOD.DELETE,
    );
  }

  // https://docs.syncthing.net/rest/db-scan-post.html
  async scan(folderId: string): Promise<void> {
    await this.request(
      `/rest/db/scan?${new URLSearchParams({ folder: folderId })}`,
      HTTP_METHOD.POST,
    );
  }

  // https://docs.syncthing.net/rest/db-completion-get.html
  completion(folderId: string, deviceId: string): Promise<SyncthingCompletion> {
    return this.json(
      `/rest/db/completion?${new URLSearchParams({ folder: folderId, device: deviceId })}`,
    );
  }

  // https://docs.syncthing.net/rest/system-connections-get.html
  connections(): Promise<SyncthingConnections> {
    return this.json('/rest/system/connections');
  }

  // https://docs.syncthing.net/rest/stats-device-get.html
  deviceStats(): Promise<SyncthingDeviceStats> {
    return this.json('/rest/stats/device');
  }

  private async json<T>(path: string): Promise<T> {
    const response = await this.request(path, HTTP_METHOD.GET);
    try {
      return (await response.json()) as T;
    } catch {
      throw new SyncthingError(
        `Syncthing answered ${path} with no JSON`,
        response.status,
      );
    }
  }

  private async request(
    path: string,
    method: string,
    body?: unknown,
  ): Promise<Response> {
    const key = syncthingApiKey();
    if (!key) throw new SyncthingError('SYNCTHING_API_KEY is not set');

    const base = process.env.SYNCTHING_URL || DEFAULT_URL;
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...syncthingAuthHeaders(key),
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new SyncthingError(
        `Syncthing did not answer ${method} ${path}: ${(error as Error).message}`,
      );
    }
    if (!response.ok) {
      throw new SyncthingError(
        `Syncthing refused ${method} ${path} with ${response.status}`,
        response.status,
      );
    }
    return response;
  }
}
