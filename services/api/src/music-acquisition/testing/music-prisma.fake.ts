type Row = Record<string, any>;
type Where = Record<string, any>;

const DEFAULTS: Record<string, Row> = {
  mediaSource: { errorKey: null, downloadPath: null, musicAlbumId: null },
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
    discardedAt: null,
  },
  musicTrack: {
    status: 'MISSING',
    youtubeVideoId: null,
    youtubeChosenByUser: false,
    durationMs: null,
    isrcs: [],
    filePath: null,
  },
  musicAlbum: { status: 'MISSING', firstReleaseDate: null, libraryFolder: null },
  // Spec 130, T003
  musicArtist: { logoUrl: null, thumbUrl: null, imagesCheckedAt: null },
  musicTrackCandidate: { channel: null, durationMs: null, thumbnailUrl: null },
  userMusicPlaylist: {
    ownerName: null,
    coverUrl: null,
    syncState: 'SYNCING',
    possiblyTruncated: false,
    lastSyncedAt: null,
    lastErrorKey: null,
  },
  userMusicPlaylistEntry: { durationMs: null, errorKey: null },
  spotifyTrackMatch: { chosenByUser: false },
};

const MODELS = [
  'mediaSource',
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
  'userMusicPlaylist',
  'userMusicPlaylistEntry',
  'spotifyTrackMatch',
  'userMusicPlaylistRemoval',
];

const isPlainObject = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !(value instanceof Date) && !Array.isArray(value);

export class MusicPrismaFake {
  readonly tables: Record<string, Row[]> = Object.fromEntries(MODELS.map((model) => [model, []]));
  readonly locks: unknown[][] = [];
  private nextId = 1;
  [model: string]: any;

  constructor() {
    for (const model of MODELS) this[model] = this.delegate(model);
  }

  seed(model: string, data: Row): Row {
    const row = { id: this.nextId++, ...(DEFAULTS[model] ?? {}), ...data };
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
    if (typeof arg === 'function') return (arg as (tx: this) => unknown)(this);
    return Promise.all(arg as Promise<unknown>[]);
  };

  private relations(model: string, row: Row, field: string, filter: Where): boolean | undefined {
    if (model === 'musicAlbum' && field === 'users' && 'none' in filter) {
      return this.rows('userMusicAlbum', { albumId: row.id, ...filter.none }).length === 0;
    }
    if (model === 'musicAlbum' && field === 'users') {
      return this.rows('userMusicAlbum', { albumId: row.id, ...filter.some }).length > 0;
    }
    if (model === 'musicArtist' && field === 'users') return false;
    if (model === 'musicArtist' && field === 'albums') {
      return this.rows('musicAlbum', { artistId: row.id, ...filter.some }).length > 0;
    }
    return undefined;
  }

  private matches(model: string, row: Row, where: Where): boolean {
    return Object.entries(where).every(([field, condition]) => {
      if (field === 'OR') return (condition as Where[]).some((sub) => this.matches(model, row, sub));
      if (field === 'AND') return (condition as Where[]).every((sub) => this.matches(model, row, sub));
      if (field.includes('_') && isPlainObject(condition)) return this.matches(model, row, condition);
      if (isPlainObject(condition)) {
        if ('some' in condition || 'none' in condition) return this.relations(model, row, field, condition) ?? false;
        return Object.entries(condition).every(([op, value]) => {
          if (op === 'in') return (value as unknown[]).includes(row[field]);
          if (op === 'not') return value === null ? row[field] !== null : row[field] !== value;
          // Spec 130, T007
          if (op === 'lte' || op === 'lt') {
            if (row[field] === null || row[field] === undefined) return false;
            const left = row[field] instanceof Date ? row[field].getTime() : row[field];
            const right = value instanceof Date ? value.getTime() : value;
            return op === 'lte' ? left <= right : left < right;
          }
          throw new Error(`fake prisma: unsupported operator ${op}`);
        });
      }
      if (condition === undefined) return true;
      if (condition instanceof Date) return row[field]?.getTime?.() === condition.getTime();
      return row[field] === condition;
    });
  }

  private order(rows: Row[], orderBy: unknown): Row[] {
    const keys = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Row[];
    return [...rows].sort((a, b) => {
      for (const key of keys) {
        const [field, direction] = Object.entries(key)[0];
        if (typeof direction !== 'string' || a[field] === b[field]) continue;
        const less = a[field] === null || a[field] < b[field];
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
      this.remove('musicTrackDownload', this.rows('musicTrackDownload', { mediaSourceId: { in: ids } }));
    }
    // Spec 129, Data Model Changes
    if (model === 'musicAlbum' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      this.remove(
        'musicTrack',
        this.rows('musicTrack', { albumId: { in: ids } }),
      );
    }
    if (model === 'musicTrack' && rows.length > 0) {
      const ids = rows.map((row) => row.id);
      this.remove(
        'spotifyTrackMatch',
        this.rows('spotifyTrackMatch', { trackId: { in: ids } }),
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
      if (model === 'musicAlbum' && select?.artist) out.artist = copy(this.rows('musicArtist', { id: row.artistId })[0]);
      return out;
    };
    const findFirst = async ({ where = {}, orderBy, select }: Row = {}) =>
      copy(this.order(this.rows(model, where), orderBy)[0], select);
    const update = (row: Row, data: Row) => Object.assign(row, data, { updatedAt: new Date() });
    return {
      findUnique: async ({ where, select }: Row) => (await findFirst({ where, select })) ?? null,
      findUniqueOrThrow: async ({ where, select }: Row) => {
        const row = await findFirst({ where, select });
        if (!row) throw new Error(`fake prisma: ${model} not found`);
        return row;
      },
      findFirst,
      findMany: async ({ where = {}, orderBy }: Row = {}) =>
        this.order(this.rows(model, where), orderBy).map((row) => ({ ...row })),
      count: async ({ where = {} }: Row = {}) => this.rows(model, where).length,
      create: async ({ data }: Row) => this.seed(model, { createdAt: new Date(), ...data }),
      createMany: async ({ data }: Row) => {
        (data as Row[]).forEach((item) => this.seed(model, item));
        return { count: data.length };
      },
      update: async ({ where, data }: Row) => {
        const row = this.rows(model, where)[0];
        if (!row) throw new Error(`fake prisma: ${model} to update not found`);
        return update(row, data);
      },
      updateMany: async ({ where = {}, data }: Row) => {
        const rows = this.rows(model, where);
        rows.forEach((row) => update(row, data));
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
