import { SourceStatus } from '@prisma/client';

export const TORRENT_CLIENTS = {
  QBITTORRENT: 'qbittorrent',
  TRANSMISSION: 'transmission',
} as const;

export type TorrentClientType =
  (typeof TORRENT_CLIENTS)[keyof typeof TORRENT_CLIENTS];

export type TorrentClientInfo = {
  hash: string; // v1 infohash, which is not qBittorrent's own id for a hybrid torrent
  state: SourceStatus;
  rawState: string;
  root_path: string;
  progress: number; // 0..1, exactly as qBittorrent reports it
  dlspeed: number; // bytes per second
  tags: string[]; // split from qBittorrent's comma-concatenated string
};

export type TorrentClientFile = {
  index: number; // qBittorrent's file id, the one filePrio takes
  name: string; // path relative to the torrent's save path, as qBittorrent reports it
  size: number; // bytes, the file's full announced size
  priority: number; // 0 = do not download
  progress: number; // 0..1, per-file completion
};

export type TorrentClient = {
  info: (tag?: string) => Promise<TorrentClientInfo[]>;
  add: (urls: string[], tags?: string[]) => Promise<string>;
  start: (hashes: string | string[]) => Promise<void>;
  stop: (hashes: string | string[]) => Promise<void>;
  remove: (hashes: string | string[], deleteFiles?: boolean) => Promise<void>;
  setSavePath: (path: string) => Promise<void>;
  files: (hash: string) => Promise<TorrentClientFile[]>;
  setFilePriority: (
    hash: string,
    indexes: number[],
    priority: 0 | 1 | 6 | 7,
  ) => Promise<void>;
};
