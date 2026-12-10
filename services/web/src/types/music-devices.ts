// Spec 156, GraphQL Contract Delta
export type MusicDeviceRuleKind = "ALL" | "ARTIST" | "ALBUM" | "PLAYLIST";

export type MusicDeviceRebuildState = "QUEUED" | "RUNNING" | "DONE" | "FAILED";

export interface MusicDeviceRule {
  id: string;
  kind: MusicDeviceRuleKind;
  artist: { id: string; name: string } | null;
  album: {
    id: string;
    title: string;
    artist: { id: string; name: string };
  } | null;
  playlist: { id: string; name: string } | null;
  createdAt: string;
}

export interface MusicDeviceSyncStatus {
  reachable: boolean;
  connected: boolean | null;
  lastSeenAt: string | null;
  // Spec 156, REQ-10
  completion: number | null;
  needBytes: number | null;
}

export interface MusicDevice {
  id: string;
  name: string;
  syncthingDeviceId: string;
  rules: MusicDeviceRule[];
  fileCount: number;
  totalBytes: number;
  rebuildState: MusicDeviceRebuildState;
  lastRebuiltAt: string | null;
  lastErrorKey: string | null;
  syncStatus: MusicDeviceSyncStatus;
  createdAt: string;
}

export interface MusicSyncServer {
  reachable: boolean;
  deviceId: string | null;
}

// Spec 156, REQ-5
export interface MusicDeviceChoice {
  id: string;
  name: string;
  rules: {
    id: string;
    kind: MusicDeviceRuleKind;
    targetId: string | null;
  }[];
}

export const MUSIC_DEVICE_STALE_ERROR_KEYS: readonly string[] = [
  "error.musicSync.device_not_found",
  "error.musicSync.rule_not_found",
];

export type MusicDeviceActionResult =
  | { success: true }
  | { error: string; errorKey?: string };
