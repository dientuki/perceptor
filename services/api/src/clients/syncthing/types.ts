export interface SyncthingSystemStatus {
  myID: string;
}

export interface SyncthingGui {
  user: string;
  password: string;
}

// https://docs.syncthing.net/users/config.html#options-element
export interface SyncthingOptions {
  globalAnnounceEnabled: boolean;
  relaysEnabled: boolean;
  natEnabled: boolean;
  urAccepted: number;
  crashReportingEnabled: boolean;
}

export interface SyncthingDevice {
  deviceID: string;
  name: string;
  paused: boolean;
}

export interface SyncthingFolder {
  id: string;
  label: string;
  path: string;
  type: string;
  devices: { deviceID: string }[];
  fsWatcherEnabled: boolean;
  rescanIntervalS: number;
  ignorePerms: boolean;
}

export interface SyncthingCompletion {
  completion: number;
  needBytes: number;
}

export interface SyncthingConnections {
  connections: Record<string, { connected: boolean; paused: boolean }>;
}

// https://docs.syncthing.net/rest/stats-device-get.html
export type SyncthingDeviceStats = Record<string, { lastSeen: string }>;

// Spec 156, REQ-3 REQ-6
export const SYNCTHING_FOLDER_SETTINGS = {
  type: 'sendonly',
  fsWatcherEnabled: false,
  rescanIntervalS: 3600,
  ignorePerms: true,
} as const;

export interface SyncthingApi {
  status(): Promise<SyncthingSystemStatus>;
  validateDeviceId(id: string): Promise<string | null>;
  gui(): Promise<SyncthingGui>;
  setGuiCredentials(user: string, password: string): Promise<void>;
  options(): Promise<SyncthingOptions>;
  setOptions(options: SyncthingOptions): Promise<void>;
  listDevices(): Promise<SyncthingDevice[]>;
  putDevice(id: string, name: string, paused: boolean): Promise<void>;
  deleteDevice(id: string): Promise<void>;
  listFolders(): Promise<SyncthingFolder[]>;
  putFolder(
    folderId: string,
    label: string,
    path: string,
    deviceIds: string[],
  ): Promise<void>;
  deleteFolder(folderId: string): Promise<void>;
  scan(folderId: string): Promise<void>;
  completion(folderId: string, deviceId: string): Promise<SyncthingCompletion>;
  connections(): Promise<SyncthingConnections>;
  deviceStats(): Promise<SyncthingDeviceStats>;
}
