import { Injectable } from '@nestjs/common';
import { isAbsolute, join, relative } from 'node:path';
import crypto from 'node:crypto';
import { TorrentClient, TorrentClientFile, TorrentClientInfo } from './types';
import { torrentOrigin } from './address';
import { torrentAuthHeaders } from './auth';
import { HTTP_METHOD } from '@/types/http';
import { SourceStatus } from '@prisma/client';
import { SettingsService } from '@/settings/settings.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';

// https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#get-torrent-list
const DOWNLOADING_STATES = new Set([
  'downloading', // Torrent is being downloaded and data is being transferred
  'metaDL', // Torrent has just started downloading and is fetching metadata
  'forcedDL', // Torrent is forced to downloading to ignore queue limit
  'forcedMetaDL', // Torrent is forced to fetch metadata, ignoring queue limit
  'stalledDL', // Torrent is being downloaded, but no connection were made
  'checkingDL', // Same as checkingUP, but torrent has NOT finished downloading
  'allocating', // Torrent is allocating disk space for download
  'checkingResumeData', // Checking resume data on qBt startup
]);

// Spec 089, REQ-9
const QUEUED_STATES = new Set([
  'queuedDL', // Queuing is enabled and torrent is queued for download
]);

const COMPLETED_STATES = new Set([
  'uploading', // Torrent is being seeded and data is being transferred
  'stalledUP', // Torrent is being seeded, but no connection were made
  'queuedUP', // Queuing is enabled and torrent is queued for upload
  'forcedUP', // Torrent is forced to uploading and ignore queue limit
  'checkingUP', // Torrent has finished downloading and is being checked
  'moving', // Torrent is moving to another location (considered “active/completed” depending on context)
]);

// Spec 022, NFR-7
const PAUSED_STATES = new Set([
  'pausedDL', // Torrent is paused and has NOT finished downloading (pre-5.0 name)
  'pausedUP', // Torrent is paused and has finished downloading (pre-5.0 name)
  'stoppedDL', // Torrent is stopped and has NOT finished downloading (5.0 name)
  'stoppedUP', // Torrent is stopped and has finished downloading (5.0 name)
  'missingFiles', // Torrent data files is missing
  'unknown', // Unknown status
]);

// Spec 089, REQ-9
export function mapTorrentState(
  state: string,
  completion: number,
): SourceStatus {
  if (completion !== -1) return SourceStatus.READY;
  if (!state) return SourceStatus.ERROR;

  if (state.includes('error')) return SourceStatus.ERROR;
  if (PAUSED_STATES.has(state)) return SourceStatus.PAUSED;
  if (COMPLETED_STATES.has(state)) return SourceStatus.READY;
  if (QUEUED_STATES.has(state)) return SourceStatus.QUEUED;
  if (DOWNLOADING_STATES.has(state)) return SourceStatus.DOWNLOADING;

  // An unrecognised state used to be laundered into ERROR, which is exactly
  // what DownloadsService.handleTorrentCompleted reads as "superseded,
  // ignore" — a correctly running-but-unclassified torrent would silently
  // vanish from the race arbiter's view. Log it instead, loudly, and fall
  // back to DOWNLOADING: never terminal, so it can neither be mistaken for
  // the winner (READY) nor for a discarded loser (ERROR).
  console.error(`[QbittorrentClient] unrecognised torrent state: "${state}"`);
  return SourceStatus.DOWNLOADING;
}

// Spec 022, NFR-6 T006; Spec 131, T005
export type TorrentCategory = 'movie' | 'short' | 'show' | 'music';

// https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#add-new-torrent
export type TorrentStopCondition = 'None' | 'MetadataReceived' | 'FilesChecked';

// https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#set-file-priority
export type TorrentFilePriority = 0 | 1 | 6 | 7;

// Spec 131, T005
export interface TorrentAddOptions {
  folder?: string;
  stopCondition?: TorrentStopCondition;
}

export class TorrentClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'TorrentClientError';
  }
}

interface QbittorrentTorrent {
  hash: string;
  infohash_v1?: string;
  state: string;
  completion_on: number;
  root_path: string;
  progress: number;
  dlspeed: number;
  tags: string;
}

// Spec 181, REQ-1 NFR-1
function v1HashOf(torrent: QbittorrentTorrent): string {
  return (torrent.infohash_v1 || torrent.hash).toLowerCase();
}

interface QbittorrentTorrentFile {
  index: number;
  name: string;
  size: number;
  priority: number;
  progress: number;
}

@Injectable()
export class QbittorrentClient implements TorrentClient {
  constructor(
    private readonly settings: SettingsService,
    private readonly mediaRoots: MediaRootsService,
  ) {}

  private async baseUrl(): Promise<string> {
    const config = await this.settings.getMap();
    return `${torrentOrigin(config)}/api/v2/torrents/`;
  }

  // Spec 181, REQ-2 REQ-3 REQ-6 NFR-3 NFR-4
  private async clientIds(hashes: string | string[]): Promise<string> {
    const wanted = (Array.isArray(hashes) ? hashes : [hashes]).map((hash) =>
      hash.toLowerCase(),
    );
    const torrents = await this.fetchTorrents({});
    const ids = new Set(torrents.map((t) => t.hash.toLowerCase()));
    const idByV1 = new Map(
      torrents.map((t) => [v1HashOf(t), t.hash.toLowerCase()]),
    );
    return wanted
      .map((hash) => (ids.has(hash) ? hash : (idByV1.get(hash) ?? hash)))
      .join('|');
  }

  /**
   * Lists the active torrents in qBittorrent, optionally filtered by tag.
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#get-torrent-list
   * @param {string} tag Optional tag to filter server-side; omitted returns every torrent.
   * @param {TorrentCategory} category Optional category to filter server-side.
   * @returns Promise<TorrentClientInfo[]>
   */
  async info(
    tag?: string,
    category?: TorrentCategory,
  ): Promise<TorrentClientInfo[]> {
    const params: Record<string, string> = {};
    if (tag) params.tag = tag;
    if (category) params.category = category;
    return this.queryInfo(params);
  }

  /**
   * Reads one torrent by its v1 infohash: first through qBittorrent's `hashes`
   * filter, then in the full list, since the filter only knows qBittorrent's
   * own id and that is not the v1 infohash of a hybrid torrent.
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#get-torrent-list
   * @param {string} hash The torrent's v1 infohash, any case.
   * @returns The mapped torrent, or null when qBittorrent does not hold it.
   */
  // Spec 135, REQ-2; Spec 181, REQ-4 NFR-2
  async infoByHash(hash: string): Promise<TorrentClientInfo | null> {
    const wanted = hash.toLowerCase();
    const find = (rows: TorrentClientInfo[]) =>
      rows.find((row) => row.hash === wanted) ?? null;
    return (
      find(await this.queryInfo({ hashes: wanted })) ??
      find(await this.queryInfo({}))
    );
  }

  private async fetchTorrents(
    params: Record<string, string>,
  ): Promise<QbittorrentTorrent[]> {
    const endpoint = new URL('info', await this.baseUrl());
    for (const [name, value] of Object.entries(params)) {
      endpoint.searchParams.set(name, value);
    }

    const response = await fetch(endpoint, {
      method: HTTP_METHOD.GET,
      headers: torrentAuthHeaders(),
    });

    // Same reasoning as add(): a silent failure here would be read by the
    // caller as "no torrents", never as "qBittorrent is unreachable".
    if (!response.ok) {
      throw new TorrentClientError(
        `qBittorrent rejected the torrents query (${response.status}): ${await response.text()}`,
        response.status,
      );
    }

    return (await response.json()) as QbittorrentTorrent[];
  }

  private async queryInfo(
    params: Record<string, string>,
  ): Promise<TorrentClientInfo[]> {
    const torrents = await this.fetchTorrents(params);

    return torrents.map((t: QbittorrentTorrent) => ({
      hash: v1HashOf(t),
      state: mapTorrentState(t.state, t.completion_on),
      rawState: t.state,
      root_path: t.root_path,
      progress: t.progress,
      dlspeed: t.dlspeed,
      tags: t.tags
        ? t.tags
            .split(',')
            .map((tagName) => tagName.trim())
            .filter(Boolean)
        : [],
    }));
  }

  /**
   * Lists the per-file state of a torrent — priority and progress, the two
   * facts needed to tell a file the user deselected from one that actually
   * downloaded (052-deselected-torrent-files).
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#get-torrent-contents
   * @param {string} hash The torrent's info hash
   */
  async files(hash: string): Promise<TorrentClientFile[]> {
    const endpoint = new URL('files', await this.baseUrl());
    endpoint.searchParams.set('hash', await this.clientIds(hash));

    const response = await fetch(endpoint, {
      method: HTTP_METHOD.GET,
      headers: torrentAuthHeaders(),
    });

    // Same reasoning as info(): the caller must never mistake "qBittorrent
    // does not know this hash" for "nothing was downloaded" — both must
    // surface as a thrown error here, never as an empty array.
    if (!response.ok) {
      throw new TorrentClientError(
        `qBittorrent rejected the files query (${response.status}): ${await response.text()}`,
        response.status,
      );
    }

    const files = (await response.json()) as QbittorrentTorrentFile[];

    return files.map((f: QbittorrentTorrentFile, position: number) => ({
      index: typeof f.index === 'number' ? f.index : position,
      name: f.name,
      size: typeof f.size === 'number' ? f.size : 0,
      priority: f.priority,
      progress: f.progress,
    }));
  }

  /**
   * Add a torrent to qbittorrent
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#add-new-torrent
   * @param {string[]} urls Array of URLs (magnet links or torrent HTTP URLs) to add
   * @param {string[]} tags Optional tags, applied inline on add — no second call, no untagged window.
   * @param {string} category Optional qBittorrent category naming the content type (movie, short, show, music). qBittorrent creates an unknown category on add; the savepath stays explicit, so the category never decides where files land.
   * @param {TorrentAddOptions} options `folder`: save folder relative to the downloads path, replacing the default hash-of-URL folder; it must stay inside the downloads path. `stopCondition`: qBittorrent stops the torrent once it is met (`MetadataReceived` holds a magnet before any payload byte).
   */
  async add(
    urls: string[],
    tags?: string[],
    category?: TorrentCategory,
    options: TorrentAddOptions = {},
  ): Promise<string> {
    const config = await this.settings.getMap();
    const basePath = await this.mediaRoots.resolveFromRoot(
      'downloads',
      config.path_downloads ?? '.',
    );
    const endpoint = new URL('add', await this.baseUrl());

    const firstUrl = urls[0] ?? '';
    const folder =
      options.folder ??
      crypto
        .createHash('sha256')
        .update(firstUrl)
        .digest('hex')
        .substring(0, 16);

    const savepath = join(basePath, folder);
    const fromBase = relative(basePath, savepath);
    if (
      isAbsolute(folder) ||
      fromBase === '' ||
      fromBase.startsWith('..') ||
      isAbsolute(fromBase)
    ) {
      throw new Error(`Torrent folder escapes the downloads path: ${folder}`);
    }

    const body: Record<string, string> = {
      urls: urls.join('\n'),
      savepath,
    };
    // Spec 022, REQ-5
    if (tags && tags.length > 0) body.tags = tags.join(',');
    if (category) body.category = category;
    // Spec 131, REQ-6
    if (options.stopCondition) body.stopCondition = options.stopCondition;

    const response = await fetch(endpoint, {
      method: HTTP_METHOD.POST,
      headers: torrentAuthHeaders(),
      body: new URLSearchParams(body),
    });

    if (!response.ok) {
      throw new TorrentClientError(
        `qBittorrent rejected the torrent (${response.status}): ${await response.text()}`,
        response.status,
      );
    }

    return savepath;
  }

  /**
   * Start (resume) a torrent in qbittorrent. Plain resume — not a force start,
   * which is a distinct torrent state deliberately out of scope here.
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#start-torrents
   * @param {string} hashes The info hashes of the torrents to start
   */
  async start(hashes: string | string[]) {
    const endpoint = new URL('start', await this.baseUrl());

    const response = await fetch(endpoint, {
      method: HTTP_METHOD.POST,
      headers: torrentAuthHeaders(),
      body: new URLSearchParams({
        hashes: await this.clientIds(hashes),
      }),
    });

    if (!response.ok) {
      throw new TorrentClientError(
        `qBittorrent rejected the start (${response.status}): ${await response.text()}`,
        response.status,
      );
    }
  }

  /**
   * Sets the download priority of some of a torrent's files, addressed by
   * their index in the `files()` response. qBittorrent answers 409 when an
   * index does not exist, so a stale index list throws instead of silently
   * downloading the wrong file. An empty index list sends nothing.
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#set-file-priority
   * @param {string} hash The torrent's info hash
   * @param {number[]} indexes File indexes, as listed by files()
   * @param {TorrentFilePriority} priority 0 = do not download, 1 = normal, 6 = high, 7 = maximal
   */
  async setFilePriority(
    hash: string,
    indexes: number[],
    priority: TorrentFilePriority,
  ): Promise<void> {
    if (indexes.length === 0) return;

    const endpoint = new URL('filePrio', await this.baseUrl());

    const response = await fetch(endpoint, {
      method: HTTP_METHOD.POST,
      headers: torrentAuthHeaders(),
      body: new URLSearchParams({
        hash: await this.clientIds(hash),
        id: indexes.join('|'),
        priority: priority.toString(),
      }),
    });

    if (!response.ok) {
      throw new TorrentClientError(
        `qBittorrent rejected the file priority (${response.status}): ${await response.text()}`,
        response.status,
      );
    }
  }

  /**
   * Stop a torrent from qbittorrent
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#stop-torrents
   * @param {string} hashes The info hashes of the torrents to stop
   */
  async stop(hashes: string | string[]) {
    const endpoint = new URL('stop', await this.baseUrl());

    const response = await fetch(endpoint, {
      method: HTTP_METHOD.POST,
      headers: torrentAuthHeaders(),
      body: new URLSearchParams({
        hashes: await this.clientIds(hashes),
      }),
    });

    // Spec 022, NFR-6
    if (!response.ok) {
      throw new TorrentClientError(
        `qBittorrent rejected the stop (${response.status}): ${await response.text()}`,
        response.status,
      );
    }
  }

  /**
   * Remove a torrent from qbittorrent
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#delete-torrents
   * @param {string} hashes The info hashes of the torrents to remove
   * @param {boolean} deleteFiles Whether to delete the downloaded files (default: true)
   */
  async remove(hashes: string | string[], deleteFiles: boolean = true) {
    const endpoint = new URL('delete', await this.baseUrl());

    const response = await fetch(endpoint, {
      method: HTTP_METHOD.POST,
      headers: torrentAuthHeaders(),
      body: new URLSearchParams({
        hashes: await this.clientIds(hashes),
        deleteFiles: deleteFiles.toString(),
      }),
    });

    // Spec 022, NFR-6
    if (!response.ok) {
      throw new TorrentClientError(
        `qBittorrent rejected the delete (${response.status}): ${await response.text()}`,
        response.status,
      );
    }
  }

  /**
   * Changes qBittorrent's download folder (save path).
   * https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)#set-application-preferences
   * @param {string} path Absolute path, inside qBittorrent's own container
   */
  async setSavePath(path: string): Promise<void> {
    const endpoint = new URL('../app/setPreferences', await this.baseUrl());

    await fetch(endpoint, {
      method: HTTP_METHOD.POST,
      headers: torrentAuthHeaders(),
      body: new URLSearchParams({
        json: JSON.stringify({
          save_path: path,
          temp_path: `${path}/incomplete`,
        }),
      }),
    });
  }
}
