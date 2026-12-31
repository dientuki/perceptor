import { Prisma } from '@prisma/client';

type Row = Record<string, any>;
type Where = Record<string, any>;

const DEFAULTS: Record<string, Row> = {
  mediaSource: {
    errorKey: null,
    downloadPath: null,
    musicAlbumId: null,
    infoHash: null,
    downloadUrl: null,
    releaseTitle: null,
    // Spec 131, T003
    unmatchedFiles: null,
    unmatchedFileFacts: null,
    retiredAt: null,
    scanStartedAt: null,
    scanOrphanCount: 0,
    autoAdded: false,
    // Spec 132, T002
    musicTorrentId: null,
    // Spec 170, REQ-5
    musicTrackId: null,
    // Spec 172, T002
    musicDiscNumber: null,
  },
  youtubePlaylistRead: {
    state: 'READING',
    errorKey: null,
    errorParams: null,
    playlistId: null,
    albumId: null,
    discNumber: null,
    replacedCount: null,
  },
  musicDiscVideoDownload: {
    status: 'QUEUED',
    progress: 0,
    relativePath: null,
    container: null,
    codec: null,
    bitrateKbps: null,
    durationMs: null,
    errorKey: null,
    retryable: false,
  },
  musicTorrent: {
    infoHash: null,
    downloadUrl: null,
    releaseTitle: null,
    awaitingFileSelection: false,
    folderAlbums: null,
    retiredAt: null,
  },
  musicTrackDownload: {
    status: 'QUEUED',
    progress: 0,
    relativePath: null,
    audioContainer: null,
    audioCodec: null,
    audioBitrateKbps: null,
    durationMs: null,
    videoId: null,
    errorKey: null,
    retryable: false,
    orphanCount: 0,
    conversion: null,
    convertedAt: null,
    convertStartedAt: null,
    convertOrphanCount: 0,
    fileStartedAt: null,
    fileOrphanCount: 0,
    filedAt: null,
    matchOnly: false,
    cueTrackNumber: null,
    cueStartFrame: null,
    cueEndFrame: null,
    // Spec 162, T006
    discVideoDownloadId: null,
    segmentStartMs: null,
    segmentEndMs: null,
    // Spec 136, REQ-7
    downloadedAt: null,
    sourcePath: null,
    sourceCodec: null,
    sourceBitrateKbps: null,
    sourceBitrateMode: null,
    sourceBitDepth: null,
    sourceSampleRateHz: null,
    discardedAt: null,
  },
  musicTrack: {
    status: 'MISSING',
    youtubeVideoId: null,
    youtubeChosenByUser: false,
    youtubeFromPlaylist: false,
    youtubeSegmentStartMs: null,
    youtubeSegmentEndMs: null,
    durationMs: null,
    // Spec 154, T008
    creditedArtists: [],
    filePath: null,
    fileAdopted: false,
    // Spec 178, Data Model Changes
    loudness: null,
    // Spec 182, REQ-3
    coverSha256: null,
    coverReadAt: null,
  },
  musicAlbum: {
    status: 'MISSING',
    firstReleaseDate: null,
    libraryFolder: null,
    torrentFallbackAt: null,
    // Spec 154, T009
    compilation: false,
    retagOwedAt: null,
    retagOwedById: null,
    // Spec 163, T002
    filedWithoutIdentityAt: null,
    // Spec 178, Data Model Changes
    gainOwedAt: null,
  },
  // Spec 130, T003
  musicArtist: { logoUrl: null, thumbUrl: null, imagesCheckedAt: null },
  musicTrackCandidate: { channel: null, durationMs: null, thumbnailUrl: null },
  userMusicPlaylist: {
    source: 'SPOTIFY',
    spotifyId: null,
    youtubePlaylistId: null,
    ownerName: null,
    coverUrl: null,
    syncState: 'SYNCING',
    possiblyTruncated: false,
    lastSyncedAt: null,
    lastErrorKey: null,
  },
  userMusicPlaylistEntry: {
    spotifyTrackId: null,
    youtubeVideoId: null,
    durationMs: null,
    errorKey: null,
  },
  spotifyTrackMatch: { chosenByUser: false },
  // Spec 144, T008
  musicAlbumRetag: {
    status: 'QUEUED',
    total: 0,
    processed: 0,
    retagged: 0,
    skippedAdopted: 0,
    missing: 0,
    failed: 0,
    finishedAt: null,
    // Spec 153, T005
    coverOnly: false,
    noCover: 0,
    coverReworkId: null,
    // Spec 144, REQ-21
    renameFromTitle: null,
    renameToTitle: null,
    renameFromFolder: null,
    renameToFolder: null,
    renameOutcome: null,
    renameReasonKey: null,
    // Spec 171, Data Model Changes
    renameKind: 'TITLE',
    renameToCompilation: null,
  },
  musicAlbumRetagItem: {
    outcome: null,
    reasonKey: null,
    startedAt: null,
    orphanCount: 0,
  },
  // Spec 153, T007
  musicCoverRework: {
    status: 'QUEUED',
    albumsTotal: 0,
    albumsSkippedBusy: 0,
    finishedAt: null,
  },
  // Spec 178, T004
  musicAlbumGain: {
    status: 'QUEUED',
    outcome: null,
    written: 0,
    reasonKey: null,
    orphanCount: 0,
    startedAt: null,
    finishedAt: null,
  },
  // Spec 182, T003
  musicCoverCheck: {
    status: 'QUEUED',
    total: 0,
    finishedAt: null,
  },
  musicCoverCheckItem: { outcome: null, startedAt: null, orphanCount: 0 },
  // Spec 146, T003
  musicAlbumClean: {
    status: 'QUEUED',
    total: 0,
    processed: 0,
    deleted: 0,
    skippedAdopted: 0,
    missing: 0,
    failed: 0,
    removeAfter: false,
    removed: false,
    finishedAt: null,
    replaceSourceId: null,
    // Spec 151, T004
    switchAfter: false,
    switched: false,
    switchTarget: null,
    // Spec 161, T009
    discReplaceReadId: null,
  },
  // Spec 156, T006
  musicDevice: {
    fileCount: 0,
    totalBytes: 0n,
    rebuildOwedAt: null,
    removedAt: null,
  },
  musicDeviceRebuild: {
    state: 'QUEUED',
    linked: 0,
    removed: 0,
    errorKey: null,
    orphanCount: 0,
    startedAt: null,
    finishedAt: null,
  },
  musicAlbumCleanItem: {
    allowAdopted: false,
    outcome: null,
    reasonKey: null,
    startedAt: null,
    orphanCount: 0,
  },
};

const MODELS = [
  'mediaSource',
  'musicTorrent',
  'musicTrackDownload',
  'musicTrack',
  'musicAlbum',
  'musicArtist',
  'musicGenre',
  'musicAlbumGenre',
  'musicArtistGenre',
  'musicTrackCandidate',
  'setting',
  'userMusicAlbum',
  'userMusicArtist',
  'userMusicPlaylist',
  'userMusicPlaylistEntry',
  'spotifyTrackMatch',
  'userMusicPlaylistRemoval',
  // Spec 161, T005
  'youtubeVideoMatch',
  'userMusicPlaylistYoutubeRemoval',
  // Spec 144, T004 T008
  'musicAlbumGenreOverride',
  'musicAlbumRetag',
  'musicAlbumRetagItem',
  // Spec 153, T007
  'musicCoverRework',
  // Spec 182, T003
  'musicCoverCheck',
  'musicCoverCheckItem',
  // Spec 178, T004
  'musicAlbumGain',
  // Spec 146, T003
  'musicAlbumClean',
  'musicAlbumCleanItem',
  // Spec 156, T008
  'musicDevice',
  'musicDeviceRule',
  // Spec 156, T006
  'musicDeviceRebuild',
  // Spec 161, T003
  'youtubePlaylistRead',
  // Spec 162, T006
  'musicDiscVideoDownload',
  // Spec 168, T003
  'musicArtistCatalogLink',
  'musicAlbumEdition',
  'musicAlbumAlias',
  'musicTrackArtist',
  // Spec 173, T004
  'musicTrackArtistOverride',
  // Spec 174, T009
  'musicAlbumCoverUpload',
];

// Spec 168, T003
const UNIQUES: Record<string, string[][]> = {
  musicDeviceRule: [['deviceId', 'kind', 'targetKey']],
  userMusicArtist: [['userId', 'artistId']],
  musicArtistGenre: [['artistId', 'genreId']],
  // Spec 175, T003
  musicGenre: [['name']],
  musicAlbumGenre: [['albumId', 'genreId']],
  musicArtistCatalogLink: [
    ['artistId', 'source'],
    ['source', 'sourceId'],
  ],
};

// Spec 168, T003
const ARTIST_CHILDREN = [
  'musicAlbum',
  'musicArtistCatalogLink',
  'userMusicArtist',
  'musicArtistGenre',
  'musicDeviceRule',
  'musicTrackArtist',
];

// Spec 168, T003
function generatedKeys(model: string, row: Row): void {
  if (model === 'musicDeviceRule') {
    row.targetKey = row.artistId ?? row.albumId ?? row.playlistId ?? 0;
  }
}

const isPlainObject = (value: unknown): value is Row =>
  typeof value === 'object' &&
  value !== null &&
  !(value instanceof Date) &&
  !Array.isArray(value);

export class MusicPrismaFake {
  readonly tables: Record<string, Row[]> = Object.fromEntries(
    MODELS.map((model) => [model, []]),
  );
  readonly locks: unknown[][] = [];
  // Spec 168, T003
  rollback = false;
  private nextId = 1;
  [model: string]: any;

  constructor() {
    for (const model of MODELS) this[model] = this.delegate(model);
  }

  seed(model: string, data: Row): Row {
    const row = { id: this.nextId++, ...(DEFAULTS[model] ?? {}), ...data };
    generatedKeys(model, row);
    this.tables[model].push(row);
    return row;
  }

  rows(model: string, where: Where = {}): Row[] {
    return this.tables[model].filter((row) => this.matches(model, row, where));
  }

  $queryRaw = (strings: TemplateStringsArray, ...values: unknown[]) => {
    this.locks.push([strings.join('?'), ...values]);
    return Promise.resolve([]);
  };

  $transaction = async (arg: unknown) => {
    if (typeof arg !== 'function')
      return Promise.all(arg as Promise<unknown>[]);
    // Spec 168, T003
    if (!this.rollback) return (arg as (tx: this) => unknown)(this);
    const snapshot = Object.entries(this.tables).map(
      ([model, rows]) =>
        [model, rows.map((row) => [row, { ...row }] as [Row, Row])] as const,
    );
    try {
      return await (arg as (tx: this) => unknown)(this);
    } catch (error) {
      for (const [model, saved] of snapshot) {
        this.tables[model] = saved.map(([row, copy]) => {
          for (const key of Object.keys(row)) delete row[key];
          return Object.assign(row, copy);
        });
      }
      throw error;
    }
  };

  // Spec 168, T003
  private assertUnique(model: string, row: Row): void {
    for (const columns of UNIQUES[model] ?? []) {
      const clash = this.tables[model].some(
        (other) =>
          other !== row &&
          columns.every((column) => other[column] === row[column]),
      );
      if (clash) {
        throw new Error(
          `fake prisma: unique constraint on ${model} (${columns.join(', ')})`,
        );
      }
    }
  }

  private relations(
    model: string,
    row: Row,
    field: string,
    filter: Where,
  ): boolean | undefined {
    if (model === 'musicAlbum' && field === 'users' && 'none' in filter) {
      return (
        this.rows('userMusicAlbum', { albumId: row.id, ...filter.none })
          .length === 0
      );
    }
    if (model === 'musicAlbum' && field === 'users') {
      return (
        this.rows('userMusicAlbum', { albumId: row.id, ...filter.some })
          .length > 0
      );
    }
    // Spec 155, T004
    if (model === 'musicArtist' && field === 'users') {
      return (
        this.rows('userMusicArtist', { artistId: row.id, ...filter.some })
          .length > 0
      );
    }
    if (model === 'musicAlbum' && field === 'artist') {
      return (
        this.rows('musicArtist', { id: row.artistId, ...filter }).length > 0
      );
    }
    // Spec 147, T008
    if (model === 'mediaSource' && field === 'musicAlbum') {
      return (
        this.rows('musicAlbum', { id: row.musicAlbumId, ...filter }).length > 0
      );
    }
    // Spec 172, T003
    if (model === 'musicAlbumClean' && field === 'replaceSource') {
      return (
        this.rows('mediaSource', { id: row.replaceSourceId, ...filter })
          .length > 0
      );
    }
    if (model === 'musicAlbumClean' && field === 'items') {
      return (
        this.rows('musicAlbumCleanItem', { cleanId: row.id, ...filter.some })
          .length > 0
      );
    }
    if (model === 'musicAlbumCleanItem' && field === 'track') {
      return this.rows('musicTrack', { id: row.trackId, ...filter }).length > 0;
    }
    // Spec 131, T003
    if (model === 'musicTrackDownload' && field === 'mediaSource') {
      return (
        this.rows('mediaSource', { id: row.mediaSourceId, ...filter }).length >
        0
      );
    }
    if (model === 'musicArtist' && field === 'albums') {
      return (
        this.rows('musicAlbum', { artistId: row.id, ...filter.some }).length > 0
      );
    }
    return undefined;
  }

  private matches(model: string, row: Row, where: Where): boolean {
    return Object.entries(where).every(([field, condition]) => {
      if (field === 'OR')
        return (condition as Where[]).some((sub) =>
          this.matches(model, row, sub),
        );
      if (field === 'AND')
        return (condition as Where[]).every((sub) =>
          this.matches(model, row, sub),
        );
      if (field.includes('_') && isPlainObject(condition))
        return this.matches(model, row, condition);
      if (isPlainObject(condition)) {
        if ('some' in condition || 'none' in condition)
          return this.relations(model, row, field, condition) ?? false;
        const related = this.relations(model, row, field, condition);
        if (related !== undefined) return related;
        return Object.entries(condition).every(([op, value]) => {
          if (op === 'in') return (value as unknown[]).includes(row[field]);
          // Spec 172, T008
          if (op === 'notIn') return !(value as unknown[]).includes(row[field]);
          if (op === 'not')
            return value === null || value === Prisma.DbNull
              ? row[field] !== null
              : row[field] !== value;
          // Spec 155, T004
          if (op === 'gte')
            return row[field] !== null && row[field] >= (value as string);
          // Spec 130, T007
          if (op === 'lte' || op === 'lt') {
            if (row[field] === null || row[field] === undefined) return false;
            const left =
              row[field] instanceof Date ? row[field].getTime() : row[field];
            const right = value instanceof Date ? value.getTime() : value;
            return op === 'lte' ? left <= right : left < right;
          }
          throw new Error(`fake prisma: unsupported operator ${op}`);
        });
      }
      if (condition === undefined) return true;
      if (condition instanceof Date)
        return row[field]?.getTime?.() === condition.getTime();
      return row[field] === condition;
    });
  }

  private order(rows: Row[], orderBy: unknown): Row[] {
    const keys = (
      Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []
    ) as Row[];
    return [...rows].sort((a, b) => {
      for (const key of keys) {
        const [field, direction] = Object.entries(key)[0];
        // Spec 163, T002
        const left = a[field] instanceof Date ? a[field].getTime() : a[field];
        const right = b[field] instanceof Date ? b[field].getTime() : b[field];
        if (typeof direction !== 'string' || left === right) continue;
        const less = left === null || left < right;
        return (less ? -1 : 1) * (direction === 'desc' ? -1 : 1);
      }
      return a.id - b.id;
    });
  }

  private remove(model: string, rows: Row[]): void {
    const doomed = new Set(rows);
    this.tables[model] = this.tables[model].filter((row) => !doomed.has(row));
    if (model === 'mediaSource' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      this.remove(
        'musicTrackDownload',
        this.rows('musicTrackDownload', { mediaSourceId: { in: ids } }),
      );
    }
    // Spec 132, T002
    if (model === 'musicTorrent' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      this.rows('mediaSource', { musicTorrentId: { in: ids } }).forEach(
        (source) => {
          source.musicTorrentId = null;
        },
      );
    }
    // Spec 182, T003
    if (model === 'musicCoverCheck' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      this.remove(
        'musicCoverCheckItem',
        this.rows('musicCoverCheckItem', { checkId: { in: ids } }),
      );
    }
    // Spec 168, T003
    if (model === 'musicArtist' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      for (const child of ARTIST_CHILDREN) {
        this.remove(child, this.rows(child, { artistId: { in: ids } }));
      }
    }
    // Spec 156, T006
    if (model === 'musicDevice' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      for (const child of ['musicDeviceRule', 'musicDeviceRebuild']) {
        this.remove(child, this.rows(child, { deviceId: { in: ids } }));
      }
    }
    // Spec 129, Data Model Changes
    if (model === 'musicAlbum' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      // Spec 174, T009
      this.remove(
        'musicAlbumCoverUpload',
        this.rows('musicAlbumCoverUpload', { albumId: { in: ids } }),
      );
      // Spec 168, T003
      for (const child of ['userMusicAlbum', 'musicAlbumEdition']) {
        this.remove(child, this.rows(child, { albumId: { in: ids } }));
      }
      this.remove(
        'mediaSource',
        this.rows('mediaSource', { musicAlbumId: { in: ids } }),
      );
      this.remove(
        'musicTrack',
        this.rows('musicTrack', { albumId: { in: ids } }),
      );
      // Spec 178, Data Model Changes
      this.remove(
        'musicAlbumGain',
        this.rows('musicAlbumGain', { albumId: { in: ids } }),
      );
    }
    if (model === 'musicTrack' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      this.remove(
        'spotifyTrackMatch',
        this.rows('spotifyTrackMatch', { trackId: { in: ids } }),
      );
      this.remove(
        'youtubeVideoMatch',
        this.rows('youtubeVideoMatch', { trackId: { in: ids } }),
      );
    }
    if (model === 'userMusicPlaylist' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      this.remove(
        'userMusicPlaylistEntry',
        this.rows('userMusicPlaylistEntry', { playlistId: { in: ids } }),
      );
    }
  }

  private delegate(model: string) {
    const copy = (row: Row | undefined, select?: Row) => {
      if (!row) return null;
      const out: Row = { ...row };
      if (model === 'musicAlbum' && select?.artist)
        out.artist = copy(this.rows('musicArtist', { id: row.artistId })[0]);
      // Spec 132, T005
      if (model === 'mediaSource' && select?.musicTorrent) {
        const torrent = this.rows('musicTorrent', {
          id: row.musicTorrentId ?? -1,
        })[0];
        out.musicTorrent = torrent ? { ...torrent } : null;
      }
      // Spec 132, T012
      if (model === 'mediaSource' && select?.musicAlbum) {
        const album = this.rows('musicAlbum', {
          id: row.musicAlbumId ?? -1,
        })[0];
        out.musicAlbum = album ? { ...album } : null;
      }
      return out;
    };
    const findFirst = async ({ where = {}, orderBy, select }: Row = {}) =>
      copy(this.order(this.rows(model, where), orderBy)[0], select);
    const update = (row: Row, data: Row) => {
      const before = { ...row };
      Object.assign(row, data, { updatedAt: new Date() });
      generatedKeys(model, row);
      try {
        this.assertUnique(model, row);
      } catch (error) {
        Object.assign(row, before);
        throw error;
      }
      return row;
    };
    // Spec 151, T006
    const nulls = (data: Row) =>
      Object.fromEntries(
        Object.entries(data).map(([field, value]) => [
          field,
          value === Prisma.DbNull ? null : value,
        ]),
      );
    return {
      findUnique: async ({ where, select }: Row) =>
        (await findFirst({ where, select })) ?? null,
      findUniqueOrThrow: async ({ where, select }: Row) => {
        const row = await findFirst({ where, select });
        if (!row) throw new Error(`fake prisma: ${model} not found`);
        return row;
      },
      findFirst,
      findMany: async ({ where = {}, orderBy, select }: Row = {}) =>
        this.order(this.rows(model, where), orderBy).map((row) =>
          copy(row, select),
        ),
      count: async ({ where = {} }: Row = {}) => this.rows(model, where).length,
      create: async ({ data }: Row) =>
        this.seed(model, {
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        }),
      // Spec 175, T003
      createMany: async ({ data, skipDuplicates }: Row) => {
        let count = 0;
        for (const item of data as Row[]) {
          const clash = (UNIQUES[model] ?? []).some((columns) =>
            this.tables[model].some((other) =>
              columns.every((column) => other[column] === item[column]),
            ),
          );
          if (clash && skipDuplicates) continue;
          const row = this.seed(model, item);
          this.assertUnique(model, row);
          count++;
        }
        return { count };
      },
      update: async ({ where, data }: Row) => {
        const row = this.rows(model, where)[0];
        if (!row) throw new Error(`fake prisma: ${model} to update not found`);
        // Spec 144, T008
        const resolved = Object.fromEntries(
          Object.entries(data as Row).map(([field, value]) => [
            field,
            isPlainObject(value) && 'increment' in value
              ? row[field] + value.increment
              : value,
          ]),
        );
        return update(row, resolved);
      },
      updateMany: async ({ where = {}, data }: Row) => {
        const rows = this.rows(model, where);
        rows.forEach((row) => update(row, nulls(data)));
        return { count: rows.length };
      },
      delete: async ({ where }: Row) => {
        const row = this.rows(model, where)[0];
        if (!row) throw new Error(`fake prisma: ${model} to delete not found`);
        this.remove(model, [row]);
        return row;
      },
      deleteMany: async ({ where = {} }: Row = {}) => {
        const doomed = this.rows(model, where);
        this.remove(model, doomed);
        return { count: doomed.length };
      },
      upsert: async ({ where, update: data, create }: Row) => {
        const row = this.rows(model, where)[0];
        return row ? update(row, data) : this.seed(model, create);
      },
    };
  }
}

// Spec 131, T003
export function seedMusicTorrentSource(
  prisma: MusicPrismaFake,
  albumId: number,
  trackIds: number[],
  status: string = 'DOWNLOADING',
): { source: Row; rows: Row[]; torrent: Row } {
  const downloadPath = `${albumId}-0123456789abcdef`;
  const releaseTitle = 'Soda Stereo - Cancion Animal (1990) [FLAC]';
  // Spec 132, T005
  const torrent = prisma.seed('musicTorrent', {
    infoHash: 'a'.repeat(40),
    releaseTitle,
    downloadPath,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const source = prisma.seed('mediaSource', {
    kind: 'TORRENT_SEARCH',
    status: 'DOWNLOADING',
    musicAlbumId: albumId,
    musicTorrentId: torrent.id,
    releaseTitle,
    downloadPath,
  });
  const rows = trackIds.map((trackId) =>
    prisma.seed('musicTrackDownload', {
      mediaSourceId: source.id,
      trackId,
      status,
    }),
  );
  return { source, rows, torrent };
}
