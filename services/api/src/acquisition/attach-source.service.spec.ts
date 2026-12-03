import { HttpException } from '@nestjs/common';
import { TorrentClientError } from '@/clients/torrent/client';
import { AttachSourceService, AttachInput } from './attach-source.service';
import { AttachTarget } from './attach-target';
import { ERROR_KEYS, ErrorKey } from '@/i18n/error-keys';
import { SourceKind, SourceStatus } from '@prisma/client';
import {
  ACTIVE_EMBED_STATUSES,
  ActiveEmbedGuard,
} from '@/subtitle-embed/active-embed.guard';

// This suite exists because two bugs in the pre-088 three-copy attach path
// produced no error anywhere, in any log, and no failure in any existing
// test: (1) a MediaSource could be written with two target columns set
// (movieId *and* seasonId, for example) because only SeasonsService checked
// the season column before writing — every downstream consumer reads one
// target only (worker's source-ready.job.ts reads movieId alone,
// DownloadsService.resolveRace takes the first non-null of the three,
// MediaSourcesService.sourceScanned resolves a single target), so the row
// silently mis-routes with a success response and nothing to notice; (2) a
// cross-target collision — the same infoHash already attached to a film, an
// episode or a season other than the one being attached to now — was
// accepted instead of refused, which is exactly how (1) happens. This suite
// drives AttachSourceService.attach() directly, with a fake AttachTarget per
// case, and asserts both that the refusal is thrown and that no write
// (create/update) and no qBittorrent add() is ever reached once a collision
// is detected.
describe('AttachSourceService — cross-target collisions (Spec 088, REQ-2 REQ-3 REQ-4 REQ-9)', () => {
  let prisma: {
    musicTorrent: { findFirst: jest.Mock };
    mediaSource: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
  };
  let qbittorrent: {
    add: jest.Mock;
    info: jest.Mock;
    start: jest.Mock;
  };
  let downloads: {
    demoteDeliveredSources: jest.Mock;
    handleTorrentCompleted: jest.Mock;
  };
  let service: AttachSourceService;

  beforeEach(() => {
    prisma = {
      musicTorrent: { findFirst: jest.fn().mockResolvedValue(null) },
      mediaSource: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    qbittorrent = {
      add: jest.fn(),
      info: jest.fn(),
      start: jest.fn(),
    };
    downloads = {
      demoteDeliveredSources: jest.fn(),
      handleTorrentCompleted: jest.fn(),
    };

    service = new AttachSourceService(
      prisma as never,
      qbittorrent as never,
      downloads as never,
      { assertNoActiveEmbed: jest.fn().mockResolvedValue(undefined) } as never,
    );
  });

  function buildTarget(
    column: 'movieId' | 'episodeId' | 'seasonId',
    id = 99,
  ): AttachTarget<{ id: number }> & { refuse: jest.Mock } {
    return {
      resolve: jest.fn().mockResolvedValue({ id }),
      refuse: jest.fn().mockResolvedValue(undefined),
      labels: jest.fn().mockReturnValue({ tags: [], category: 'movie' }),
      column,
    };
  }

  function buildInput(overrides: Partial<AttachInput> = {}): AttachInput {
    return {
      kind: SourceKind.TORRENT_SEARCH,
      infoHash: '5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c',
      urls: [],
      releaseTitle: null,
      force: false,
      ...overrides,
    };
  }

  // Since 018-ui-i18n, api throw sites carry an i18n key, not a Spanish
  // sentence; assert on the key and params rather than on message
  // substrings.
  async function expectI18nConflict(
    fn: () => Promise<unknown>,
    key: ErrorKey,
    params: Record<string, string | number>,
  ): Promise<void> {
    let thrown: unknown;
    try {
      await fn();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HttpException);
    const response = (thrown as HttpException).getResponse() as {
      i18n?: { key: string; params?: Record<string, unknown> };
    };
    expect(response.i18n?.key).toBe(key);
    expect(response.i18n?.params).toEqual(params);
  }

  function assertNothingWritten(): void {
    expect(prisma.mediaSource.create).not.toHaveBeenCalled();
    expect(prisma.mediaSource.update).not.toHaveBeenCalled();
    expect(qbittorrent.add).not.toHaveBeenCalled();
    expect(downloads.demoteDeliveredSources).not.toHaveBeenCalled();
  }

  it('refuses a film target whose infoHash already holds a different episode', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue({
      id: 1,
      status: SourceStatus.QUEUED,
      movie: null,
      season: null,
      episode: {
        episodeNumber: 5,
        season: { seasonNumber: 2, show: { title: 'Breaking Bad' } },
      },
    });
    const target = buildTarget('movieId');

    await expectI18nConflict(
      () => service.attach(target, buildInput(), 'user-1'),
      ERROR_KEYS.MAGNET_ALREADY_ATTACHED,
      { title: 'Breaking Bad S02E05' },
    );
    expect(target.refuse).not.toHaveBeenCalled();
    assertNothingWritten();
  });

  it('refuses a film target whose infoHash already holds a season pack', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue({
      id: 1,
      status: SourceStatus.QUEUED,
      movie: null,
      episode: null,
      season: { seasonNumber: 3, show: { title: 'The Wire' } },
    });
    const target = buildTarget('movieId');

    await expectI18nConflict(
      () => service.attach(target, buildInput(), 'user-1'),
      ERROR_KEYS.MAGNET_ALREADY_ATTACHED_SEASON,
      { show: 'The Wire', number: 3 },
    );
    assertNothingWritten();
  });

  it('refuses an episode target whose infoHash already holds a film', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue({
      id: 1,
      status: SourceStatus.QUEUED,
      movie: { title: 'Dune' },
      episode: null,
      season: null,
    });
    const target = buildTarget('episodeId');

    await expectI18nConflict(
      () => service.attach(target, buildInput(), 'user-1'),
      ERROR_KEYS.MAGNET_ALREADY_ATTACHED,
      { title: 'Dune' },
    );
    assertNothingWritten();
  });

  it('refuses an episode target whose infoHash already holds a season pack', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue({
      id: 1,
      status: SourceStatus.QUEUED,
      movie: null,
      episode: null,
      season: { seasonNumber: 1, show: { title: 'Severance' } },
    });
    const target = buildTarget('episodeId');

    await expectI18nConflict(
      () => service.attach(target, buildInput(), 'user-1'),
      ERROR_KEYS.MAGNET_ALREADY_ATTACHED_SEASON,
      { show: 'Severance', number: 1 },
    );
    assertNothingWritten();
  });

  it('refuses a season target whose infoHash already holds a film', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue({
      id: 1,
      status: SourceStatus.QUEUED,
      movie: { title: 'Dune' },
      episode: null,
      season: null,
    });
    const target = buildTarget('seasonId');

    await expectI18nConflict(
      () => service.attach(target, buildInput(), 'user-1'),
      ERROR_KEYS.MAGNET_ALREADY_ATTACHED,
      { title: 'Dune' },
    );
    assertNothingWritten();
  });

  it('refuses a season target whose infoHash already holds a different episode', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue({
      id: 1,
      status: SourceStatus.QUEUED,
      movie: null,
      season: null,
      episode: {
        episodeNumber: 1,
        season: { seasonNumber: 3, show: { title: 'Severance' } },
      },
    });
    const target = buildTarget('seasonId');

    await expectI18nConflict(
      () => service.attach(target, buildInput(), 'user-1'),
      ERROR_KEYS.MAGNET_ALREADY_ATTACHED,
      { title: 'Severance S03E01' },
    );
    assertNothingWritten();
  });

  // The conflict check never consults the holder's own status (spec.md's
  // deliberate asymmetry). An implementer "fixing" this while unifying the
  // three copies is exactly the regression this test pins against — an
  // ERROR holder must refuse a cross-target collision exactly as a healthy
  // one does.
  it('still refuses a cross-target collision when the holding source is in ERROR', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue({
      id: 1,
      status: SourceStatus.ERROR,
      movie: { title: 'Dune' },
      episode: null,
      season: null,
    });
    const target = buildTarget('episodeId');

    await expectI18nConflict(
      () => service.attach(target, buildInput(), 'user-1'),
      ERROR_KEYS.MAGNET_ALREADY_ATTACHED,
      { title: 'Dune' },
    );
    assertNothingWritten();
  });
});

// This suite exists because treating a retired row like any other healthy
// row would make re-adding its own infoHash answer UNCHANGED (Spec 090,
// REQ-6) — a silent no-op that leaves the title permanently stuck on the
// bad, replaced source with no path back to re-acquiring it. And if the
// reactivation write sets status QUEUED without also clearing retiredAt in
// the same write (Spec 090, NFR-3), the row goes live again while still
// being excluded from its own race by isRaceWinner/isDeliveredSource — the
// same "no error anywhere" stall, from the other direction.
describe('AttachSourceService — reactivating a retired source (Spec 090, REQ-6 NFR-3)', () => {
  let prisma: {
    musicTorrent: { findFirst: jest.Mock };
    mediaSource: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
  };
  let qbittorrent: {
    add: jest.Mock;
    info: jest.Mock;
    start: jest.Mock;
  };
  let downloads: {
    demoteDeliveredSources: jest.Mock;
    handleTorrentCompleted: jest.Mock;
  };
  let service: AttachSourceService;

  beforeEach(() => {
    prisma = {
      musicTorrent: { findFirst: jest.fn().mockResolvedValue(null) },
      mediaSource: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    qbittorrent = {
      add: jest.fn(),
      info: jest.fn(),
      start: jest.fn(),
    };
    downloads = {
      demoteDeliveredSources: jest.fn(),
      handleTorrentCompleted: jest.fn(),
    };

    service = new AttachSourceService(
      prisma as never,
      qbittorrent as never,
      downloads as never,
      { assertNoActiveEmbed: jest.fn().mockResolvedValue(undefined) } as never,
    );
  });

  function buildTarget(
    column: 'movieId' | 'episodeId' | 'seasonId',
    id = 42,
  ): AttachTarget<{ id: number }> & { refuse: jest.Mock } {
    return {
      resolve: jest.fn().mockResolvedValue({ id }),
      refuse: jest.fn().mockResolvedValue(undefined),
      labels: jest.fn().mockReturnValue({ tags: [], category: 'movie' }),
      column,
    };
  }

  function buildInput(overrides: Partial<AttachInput> = {}): AttachInput {
    return {
      kind: SourceKind.TORRENT_SEARCH,
      infoHash: '5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c',
      urls: [],
      releaseTitle: null,
      force: false,
      ...overrides,
    };
  }

  const retiredSource = {
    id: 7,
    movieId: 42,
    episodeId: null,
    seasonId: null,
    status: SourceStatus.SCANNED,
    retiredAt: new Date('2026-10-01T00:00:00Z'),
    movie: { title: 'Dune' },
    episode: null,
    season: null,
  };

  it('reactivates a retired source still held by qBittorrent, rather than answering UNCHANGED', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue(retiredSource);
    qbittorrent.info.mockResolvedValue([
      {
        hash: '5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c',
        state: 'downloading',
      },
    ]);
    const target = buildTarget('movieId');

    const outcome = await service.attach(target, buildInput(), 'user-1');

    expect(outcome).toBe('ATTACHED');
    expect(qbittorrent.start).toHaveBeenCalled();
    expect(prisma.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: {
        status: 'QUEUED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        retiredAt: null,
      },
    });
  });

  it('clears retiredAt on the fallback add() path too, when qBittorrent no longer holds the torrent', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue(retiredSource);
    qbittorrent.info.mockResolvedValue([]);
    qbittorrent.add.mockResolvedValue('/downloads/dune');
    const target = buildTarget('movieId');

    const outcome = await service.attach(target, buildInput(), 'user-1');

    expect(outcome).toBe('ATTACHED');
    expect(prisma.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: expect.objectContaining({
        status: 'QUEUED',
        retiredAt: null,
        movieId: 42,
      }),
    });
  });

  it('does not return UNCHANGED for a retired source with the same infoHash and target', async () => {
    prisma.mediaSource.findUnique.mockResolvedValue(retiredSource);
    qbittorrent.info.mockResolvedValue([
      {
        hash: '5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c',
        state: 'downloading',
      },
    ]);
    const target = buildTarget('movieId');

    const outcome = await service.attach(target, buildInput(), 'user-1');

    expect(outcome).not.toBe('UNCHANGED');
    expect(prisma.mediaSource.update).toHaveBeenCalled();
  });
});

// This suite exists because a subtitle remux and a replacement encode both
// write the same library file: if an acquisition is accepted while an embed of
// its target is queued or running, whichever finishes last silently overwrites
// the other (Spec 101, REQ-16), with a success response and nothing in any log.
// It runs the real ActiveEmbedGuard over a faked Prisma so the where clause
// each target kind builds is what is under test, and asserts that nothing
// reaches qBittorrent or the database once the guard refuses.
describe('AttachSourceService — refused while a subtitle embed is active (Spec 101, REQ-16)', () => {
  let prisma: {
    musicTorrent: { findFirst: jest.Mock };
    mediaSource: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    subtitleEmbed: { count: jest.Mock };
    libraryTagMigrationItem: { count: jest.Mock };
  };
  let qbittorrent: { add: jest.Mock; info: jest.Mock; start: jest.Mock };
  let downloads: {
    demoteDeliveredSources: jest.Mock;
    handleTorrentCompleted: jest.Mock;
  };
  let service: AttachSourceService;

  beforeEach(() => {
    prisma = {
      musicTorrent: { findFirst: jest.fn().mockResolvedValue(null) },
      mediaSource: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
      },
      subtitleEmbed: { count: jest.fn().mockResolvedValue(1) },
      libraryTagMigrationItem: { count: jest.fn().mockResolvedValue(0) },
    };
    qbittorrent = { add: jest.fn(), info: jest.fn(), start: jest.fn() };
    downloads = {
      demoteDeliveredSources: jest.fn(),
      handleTorrentCompleted: jest.fn(),
    };
    service = new AttachSourceService(
      prisma as never,
      qbittorrent as never,
      downloads as never,
      new ActiveEmbedGuard(prisma as never),
    );
  });

  const input: AttachInput = {
    kind: SourceKind.TORRENT_SEARCH,
    infoHash: '5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c',
    urls: [],
    releaseTitle: null,
    force: true,
  };

  function buildTarget(column: 'movieId' | 'episodeId' | 'seasonId'): {
    target: AttachTarget<{ id: number }>;
    refuse: jest.Mock;
  } {
    const refuse = jest.fn().mockResolvedValue(undefined);
    return {
      refuse,
      target: {
        resolve: jest.fn().mockResolvedValue({ id: 5 }),
        refuse: refuse as AttachTarget<{ id: number }>['refuse'],
        labels: jest.fn().mockReturnValue({ tags: [], category: 'movie' }),
        column,
      },
    };
  }

  async function busyKey(
    target: AttachTarget<{ id: number }>,
  ): Promise<string | undefined> {
    try {
      await service.attach(target, input, 'user-1');
    } catch (error) {
      return (
        (error as HttpException).getResponse() as { i18n?: { key: string } }
      ).i18n?.key;
    }
    return undefined;
  }

  it.each([
    [
      'a film',
      'movieId',
      { status: { in: [...ACTIVE_EMBED_STATUSES] }, movieId: 5 },
    ],
    [
      'an episode',
      'episodeId',
      { status: { in: [...ACTIVE_EMBED_STATUSES] }, episodeId: 5 },
    ],
    [
      'a season, through any of its episodes',
      'seasonId',
      { status: { in: [...ACTIVE_EMBED_STATUSES] }, episode: { seasonId: 5 } },
    ],
  ] as const)(
    'refuses %s with an active embed, before refuse() and before any write',
    async (_name, column, where) => {
      const { target, refuse } = buildTarget(column);

      expect(await busyKey(target)).toBe(ERROR_KEYS.SUBTITLE_EMBED_BUSY);

      expect(prisma.subtitleEmbed.count).toHaveBeenCalledWith({ where });
      expect(refuse).not.toHaveBeenCalled();
      expect(qbittorrent.add).not.toHaveBeenCalled();
      expect(prisma.mediaSource.create).not.toHaveBeenCalled();
      expect(downloads.demoteDeliveredSources).not.toHaveBeenCalled();
    },
  );

  it('proceeds when no embed is active', async () => {
    prisma.subtitleEmbed.count.mockResolvedValue(0);
    qbittorrent.add.mockResolvedValue('/downloads/x');
    const { target, refuse } = buildTarget('movieId');

    expect(await busyKey(target)).toBeUndefined();
    expect(refuse).toHaveBeenCalled();
  });
});

// Spec 104, REQ-5 AC-8: a qBittorrent credential rejection on add() must reach
// the caller as the keyed unauthorized error and must happen before any row is
// written; otherwise the failure is either a raw 500 or a MediaSource with no
// torrent behind it, with no error pointing at TORRENT_API_KEY.
describe('AttachSourceService — torrent client credential rejection (Spec 104)', () => {
  const prisma = {
    musicTorrent: { findFirst: jest.fn() },
    mediaSource: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  };
  const qbittorrent = { add: jest.fn(), info: jest.fn(), start: jest.fn() };
  const service = new AttachSourceService(
    prisma as never,
    qbittorrent as never,
    {
      demoteDeliveredSources: jest.fn(),
      handleTorrentCompleted: jest.fn(),
    } as never,
    { assertNoActiveEmbed: jest.fn().mockResolvedValue(undefined) } as never,
  );
  const target: AttachTarget<{ id: number }> = {
    resolve: jest.fn().mockResolvedValue({ id: 1 }),
    refuse: jest.fn().mockResolvedValue(undefined),
    labels: jest.fn().mockReturnValue({ tags: [], category: 'movie' }),
    column: 'movieId',
  };
  const input: AttachInput = {
    kind: SourceKind.TORRENT_SEARCH,
    infoHash: '5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c',
    urls: [],
    releaseTitle: null,
    force: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.mediaSource.findUnique.mockResolvedValue(null);
  });

  it('rejects a 403 from add() with the unauthorized key and creates no row', async () => {
    qbittorrent.add.mockRejectedValue(new TorrentClientError('Forbidden', 403));

    let thrown: unknown;
    try {
      await service.attach(target, input, 'user-1');
    } catch (error) {
      thrown = error;
    }

    const response = (thrown as HttpException).getResponse() as {
      i18n?: { key: string };
    };
    expect(response.i18n?.key).toBe(ERROR_KEYS.TORRENT_CLIENT_UNAUTHORIZED);
    expect(prisma.mediaSource.create).not.toHaveBeenCalled();
  });
});

// This suite exists because since spec 132 a music torrent's infoHash lives on
// MusicTorrent, not on media_sources, so the mediaSource lookup above finds
// nothing for it: without this check a film, episode or season add of the
// same release would reach qBittorrent (which silently ignores a duplicate
// hash) and the title would wait forever on a torrent tagged for an album,
// with no error anywhere. The fake filters on the real where clause, so a
// lookup that forgets the lowercase or the retiredAt condition fails here.
describe('AttachSourceService — a hash held by a music torrent (Spec 132, AC-9)', () => {
  const HASH = '5d4a2f1c8e3b9a7d6c5e4f3a2b1c0d9e8f7a6b5c';

  type TorrentRow = {
    infoHash: string | null;
    retiredAt: Date | null;
    albumTitles: string[];
  };

  let torrents: TorrentRow[];
  let prisma: {
    musicTorrent: { findFirst: jest.Mock };
    mediaSource: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
  };
  let qbittorrent: { add: jest.Mock; info: jest.Mock; start: jest.Mock };
  let service: AttachSourceService;

  beforeEach(() => {
    torrents = [];
    prisma = {
      musicTorrent: {
        findFirst: jest.fn(
          async (args: { where: { infoHash: string; retiredAt: null } }) => {
            const row = torrents.find(
              (t) =>
                t.infoHash === args.where.infoHash &&
                (args.where.retiredAt !== null || t.retiredAt === null),
            );
            if (!row) return null;
            return {
              sources: row.albumTitles
                .slice(0, 1)
                .map((title) => ({ musicAlbum: { title } })),
            };
          },
        ),
      },
      mediaSource: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    qbittorrent = {
      add: jest.fn().mockResolvedValue('/downloads/x'),
      info: jest.fn(),
      start: jest.fn(),
    };
    service = new AttachSourceService(
      prisma as never,
      qbittorrent as never,
      {
        demoteDeliveredSources: jest.fn(),
        handleTorrentCompleted: jest.fn(),
      } as never,
      { assertNoActiveEmbed: jest.fn().mockResolvedValue(undefined) } as never,
    );
  });

  function target(
    column: 'movieId' | 'episodeId' | 'seasonId',
  ): AttachTarget<{ id: number }> & { refuse: jest.Mock } {
    return {
      resolve: jest.fn().mockResolvedValue({ id: 7 }),
      refuse: jest.fn().mockResolvedValue(undefined),
      labels: jest.fn().mockReturnValue({ tags: [], category: 'movie' }),
      column,
    };
  }

  function input(infoHash: string): AttachInput {
    return {
      kind: SourceKind.TORRENT_FILE,
      infoHash,
      urls: [`magnet:?xt=urn:btih:${infoHash}`],
      releaseTitle: null,
      force: false,
    };
  }

  async function refusal(fn: () => Promise<unknown>) {
    let thrown: unknown;
    try {
      await fn();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HttpException);
    return (
      (thrown as HttpException).getResponse() as {
        i18n?: { key: string; params?: Record<string, unknown> };
      }
    ).i18n;
  }

  it.each(['movieId', 'episodeId', 'seasonId'] as const)(
    'refuses a %s add of a live music-held hash, naming the album, before qBittorrent',
    async (column) => {
      torrents.push({
        infoHash: HASH,
        retiredAt: null,
        albumTitles: ['Paranoid'],
      });

      const i18n = await refusal(() =>
        service.attach(target(column), input(HASH), 'user-1'),
      );

      expect(i18n).toEqual({
        key: ERROR_KEYS.MAGNET_ALREADY_ATTACHED,
        params: { title: 'Paranoid' },
      });
      expect(qbittorrent.add).not.toHaveBeenCalled();
      expect(prisma.mediaSource.create).not.toHaveBeenCalled();
      expect(prisma.mediaSource.update).not.toHaveBeenCalled();
    },
  );

  it('matches the stored lowercase hash when the add carries it uppercase', async () => {
    torrents.push({
      infoHash: HASH,
      retiredAt: null,
      albumTitles: ['Paranoid'],
    });

    const i18n = await refusal(() =>
      service.attach(target('movieId'), input(HASH.toUpperCase()), 'user-1'),
    );

    expect(i18n?.key).toBe(ERROR_KEYS.MAGNET_ALREADY_ATTACHED);
    expect(qbittorrent.add).not.toHaveBeenCalled();
  });

  it('lets the film add through once the music torrent is retired', async () => {
    torrents.push({
      infoHash: HASH,
      retiredAt: new Date('2026-11-01T00:00:00Z'),
      albumTitles: ['Paranoid'],
    });

    await expect(
      service.attach(target('movieId'), input(HASH), 'user-1'),
    ).resolves.toBe('ATTACHED');
    expect(qbittorrent.add).toHaveBeenCalledTimes(1);
  });
});
