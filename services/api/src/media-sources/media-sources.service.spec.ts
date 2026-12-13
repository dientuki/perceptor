import { Test, TestingModule } from '@nestjs/testing';
import { MediaSourcesService } from './media-sources.service';
import { PrismaService } from '@/prisma/prisma.service';
import { EncodeQueueService } from '@/queue/encode-queue.service';
import {
  QbittorrentClient,
  TorrentClientError,
} from '@/clients/torrent/client';
import { SourceFileInput } from './dto/source-file.input';
import { ScannedMatchInput } from './dto/scanned-match.input';
import { TitleStatusService } from '@/title-status/title-status.service';
import { Prisma } from '@prisma/client';

// This suite exists because sourceScanned's per-match episode resolution is
// the only place a season pack's files get filed under a row in the
// database, and every way it can go wrong is silent: no exception, no failed
// job, just a wrong or missing database write.
//
// - A file resolved to the WRONG episode: right show, right season, off-by-one
//   (or worse, an index into `season.episodes` instead of a lookup by
//   `episodeNumber`) files S02E05's video under S02E04's row. Both
//   ProcessJobs report COMPLETED; the library plays the wrong episode under
//   the wrong title.
// - `hasUnmatchedFiles` computed over every reported file instead of only the
//   video ones: a torrent's `.nfo`/`.srt` siblings would permanently set the
//   flag, `deleteDownloadPath` (computed downstream in ProcessJobsService)
//   would never fire again, and disk fills with no error anywhere.
// - Two files racing for the same episode: Spec 013, REQ-5 makes the worker's
//   `select-matches.ts` respsonsible for keeping one match per episode, but
//   if a bug ever let two matches for the same `episodeNumber` reach this
//   service, both must still resolve to the SAME correct episode id — not to
//   two different ids because of stale/shared state in the resolution loop,
//   which would file the two competing encodes under two different wrong
//   episodes instead of the one right one.
describe('MediaSourcesService — sourceScanned fan-out', () => {
  let service: MediaSourcesService;
  let prisma: {
    mediaSource: { findUnique: jest.Mock };
    processJob: { updateMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let tx: {
    mediaSource: { findUnique: jest.Mock; update: jest.Mock };
    movie: { update: jest.Mock };
    episode: { update: jest.Mock };
    sourceFile: { upsert: jest.Mock };
    processJob: { findUnique: jest.Mock; create: jest.Mock };
  };
  let encodeQueue: { addEncode: jest.Mock };
  let torrentClient: { files: jest.Mock };
  let titleStatus: { recomputeMovie: jest.Mock; recomputeEpisode: jest.Mock };

  // Spec 052, REQ-6 REQ-7 REQ-4
  const videoFile = (
    filePath: string,
    isDownloaded = true,
  ): SourceFileInput => ({
    filePath,
    fileName: filePath,
    isVideo: true,
    isDownloaded,
  });
  const sidecarFile = (filePath: string): SourceFileInput => ({
    filePath,
    fileName: filePath,
    isVideo: false,
    isDownloaded: true,
  });
  const match = (
    filePath: string,
    seasonNumber: number | null = null,
    episodeNumber: number | null = null,
  ): ScannedMatchInput =>
    ({ filePath, seasonNumber, episodeNumber }) as ScannedMatchInput;

  beforeEach(async () => {
    tx = {
      mediaSource: { findUnique: jest.fn(), update: jest.fn() },
      movie: { update: jest.fn() },
      episode: { update: jest.fn() },
      sourceFile: { upsert: jest.fn() },
      processJob: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };

    prisma = {
      mediaSource: {
        findUnique: jest.fn().mockResolvedValue({ id: 0, movie: null }),
      },
      processJob: { updateMany: jest.fn() },
      $transaction: jest.fn(async (callback: (tx: unknown) => Promise<void>) =>
        callback(tx),
      ),
    };

    encodeQueue = { addEncode: jest.fn() };
    torrentClient = { files: jest.fn() };
    titleStatus = { recomputeMovie: jest.fn(), recomputeEpisode: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MediaSourcesService,
        { provide: PrismaService, useValue: prisma },
        { provide: EncodeQueueService, useValue: encodeQueue },
        { provide: QbittorrentClient, useValue: torrentClient },
        { provide: TitleStatusService, useValue: titleStatus },
      ],
    }).compile();

    service = module.get<MediaSourcesService>(MediaSourcesService);
  });

  // A unique row id per created SourceFile, indexed by the order sourceFile.upsert is called in.
  const wireSourceFileUpsert = () => {
    let nextId = 900;
    tx.sourceFile.upsert.mockImplementation(async () => ({ id: nextId++ }));
  };

  const wireProcessJobCreate = () => {
    let nextId = 9000;
    tx.processJob.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: nextId++,
        ...data,
      }),
    );
  };

  // Spec 116, REQ-3 REQ-4 REQ-5 — MariaDB aborts a transaction that touched a row changed
  // after its snapshot (error 1020). These cases exist because without a bounded retry the
  // scan fails with no ProcessJob and no log beyond the worker's report; a retry that keeps
  // state from the rolled-back attempt would enqueue a job that never committed or enqueue
  // one twice; an unbounded or over-eager retry hides real errors or loops forever.
  describe('write conflict retry', () => {
    const conflict = () =>
      new Prisma.PrismaClientKnownRequestError(
        'Record has changed since last read',
        {
          code: 'P2039',
          clientVersion: 'test',
          meta: { driverAdapterError: { cause: { originalCode: '1020' } } },
        },
      );

    const wireSeasonSource = () => {
      wireSourceFileUpsert();
      wireProcessJobCreate();
      tx.mediaSource.findUnique.mockResolvedValue({
        id: 30,
        status: 'ENCODING',
        episodeId: null,
        movie: null,
        season: {
          seasonNumber: 2,
          episodes: [
            { id: 301, episodeNumber: 1 },
            { id: 302, episodeNumber: 2 },
          ],
        },
      });
    };
    const files = [videoFile('S02E01.mkv'), videoFile('S02E02.mkv')];
    const matches = [match('S02E01.mkv', 2, 1), match('S02E02.mkv', 2, 2)];

    it('commits on the second attempt after a 1020 and enqueues only the committed jobs, once each', async () => {
      wireSeasonSource();
      let calls = 0;
      prisma.$transaction.mockImplementation(
        async (callback: (tx: unknown) => Promise<unknown>) => {
          calls++;
          const result = await callback(tx);
          if (calls === 1) throw conflict();
          return result;
        },
      );

      await service.sourceScanned(30, files, matches);

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(tx.processJob.create).toHaveBeenCalledTimes(4);
      expect(encodeQueue.addEncode.mock.calls.map((c) => c[0])).toEqual([
        { processJobId: 9002 },
        { processJobId: 9003 },
      ]);
      expect(titleStatus.recomputeEpisode).toHaveBeenCalledTimes(2);
      expect(prisma.processJob.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [9002, 9003] } },
        data: { status: 'QUEUED' },
      });
    });

    it('makes exactly 3 attempts when every one conflicts, rethrows, and enqueues nothing', async () => {
      wireSeasonSource();
      const error = conflict();
      prisma.$transaction.mockImplementation(
        async (callback: (tx: unknown) => Promise<unknown>) => {
          await callback(tx);
          throw error;
        },
      );

      await expect(service.sourceScanned(30, files, matches)).rejects.toBe(
        error,
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
      expect(encodeQueue.addEncode).not.toHaveBeenCalled();
      expect(titleStatus.recomputeEpisode).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
    });

    it('does not retry an error that is not a write conflict', async () => {
      wireSeasonSource();
      const other = new Prisma.PrismaClientKnownRequestError('other', {
        code: 'P2039',
        clientVersion: 'test',
        meta: { driverAdapterError: { cause: { originalCode: '1213' } } },
      });
      prisma.$transaction.mockRejectedValue(other);

      await expect(service.sourceScanned(30, files, matches)).rejects.toBe(
        other,
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('refuses a match that was not reported on the first attempt, with no retry', async () => {
      wireSeasonSource();

      await expect(
        service.sourceScanned(30, files, [match('missing.mkv', 2, 1)]),
      ).rejects.toMatchObject({
        response: { i18n: { key: 'error.source.match_not_reported' } },
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  it('a single-episode source resolves matches to mediaSource.episodeId regardless of parsed numbers', async () => {
    wireSourceFileUpsert();
    wireProcessJobCreate();
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 10,
      status: 'ENCODING',
      episodeId: 555,
      movie: null,
      season: null,
    });

    const files = [videoFile('Show.S02E01.mkv')];
    const matches = [match('Show.S02E01.mkv')];

    await service.sourceScanned(10, files, matches);

    expect(tx.sourceFile.upsert).toHaveBeenCalledWith({
      where: {
        mediaSourceId_filePath: {
          mediaSourceId: 10,
          filePath: 'Show.S02E01.mkv',
        },
      },
      create: {
        mediaSourceId: 10,
        filePath: 'Show.S02E01.mkv',
        movieId: null,
        episodeId: 555,
      },
      update: { movieId: null, episodeId: 555 },
    });
    expect(tx.processJob.create).toHaveBeenCalledWith({
      data: {
        sourceFileId: 900,
        movieId: null,
        episodeId: 555,
        status: 'WAITING',
      },
    });
    expect(tx.episode.update).not.toHaveBeenCalled();
    expect(titleStatus.recomputeEpisode).toHaveBeenCalledWith(555);
    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: {
        status: 'SCANNED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        hasUnmatchedFiles: false,
      },
    });
    expect(encodeQueue.addEncode).toHaveBeenCalledWith({ processJobId: 9000 });
  });

  it('a season pack resolves every match by episodeNumber, not by its position in season.episodes', async () => {
    wireSourceFileUpsert();
    wireProcessJobCreate();
    // Deliberately out of numeric order: an implementation that indexed into
    // this array by match position instead of looking episodeNumber up in a
    // map would file every one of these three files under the wrong episode.
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 20,
      status: 'ENCODING',
      episodeId: null,
      movie: null,
      season: {
        seasonNumber: 2,
        episodes: [
          { id: 302, episodeNumber: 2 },
          { id: 303, episodeNumber: 3 },
          { id: 301, episodeNumber: 1 },
        ],
      },
    });

    const files = [
      videoFile('Show.S02E01.mkv'),
      videoFile('Show.S02E02.mkv'),
      videoFile('Show.S02E03.mkv'),
    ];
    const matches = [
      match('Show.S02E01.mkv', 2, 1),
      match('Show.S02E02.mkv', 2, 2),
      match('Show.S02E03.mkv', 2, 3),
    ];

    await service.sourceScanned(20, files, matches);

    expect(tx.sourceFile.upsert).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        create: expect.objectContaining({
          filePath: 'Show.S02E01.mkv',
          episodeId: 301,
        }),
      }),
    );
    expect(tx.sourceFile.upsert).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        create: expect.objectContaining({
          filePath: 'Show.S02E02.mkv',
          episodeId: 302,
        }),
      }),
    );
    expect(tx.sourceFile.upsert).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        create: expect.objectContaining({
          filePath: 'Show.S02E03.mkv',
          episodeId: 303,
        }),
      }),
    );
    expect(tx.episode.update).not.toHaveBeenCalled();
    expect(titleStatus.recomputeEpisode).toHaveBeenCalledWith(301);
    expect(titleStatus.recomputeEpisode).toHaveBeenCalledWith(302);
    expect(titleStatus.recomputeEpisode).toHaveBeenCalledWith(303);
    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 20 },
      data: {
        status: 'SCANNED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        hasUnmatchedFiles: false,
      },
    });
  });

  it('a match whose seasonNumber differs from the season is skipped and counted as unmatched', async () => {
    wireSourceFileUpsert();
    wireProcessJobCreate();
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 30,
      status: 'ENCODING',
      episodeId: null,
      movie: null,
      season: { seasonNumber: 2, episodes: [{ id: 401, episodeNumber: 1 }] },
    });

    const files = [videoFile('Show.S02E01.mkv'), videoFile('Show.S03E01.mkv')];
    const matches = [
      match('Show.S02E01.mkv', 2, 1),
      match('Show.S03E01.mkv', 3, 1),
    ];

    await service.sourceScanned(30, files, matches);

    // Only the correctly-scoped match produced a row.
    expect(tx.sourceFile.upsert).toHaveBeenCalledTimes(1);
    expect(tx.sourceFile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          filePath: 'Show.S02E01.mkv',
          episodeId: 401,
        }),
      }),
    );
    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 30 },
      data: {
        status: 'SCANNED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        hasUnmatchedFiles: true,
      },
    });
  });

  it('a match whose episodeNumber is not in the season is skipped and counted as unmatched', async () => {
    wireSourceFileUpsert();
    wireProcessJobCreate();
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 40,
      status: 'ENCODING',
      episodeId: null,
      movie: null,
      season: {
        seasonNumber: 2,
        episodes: [
          { id: 401, episodeNumber: 1 },
          { id: 402, episodeNumber: 2 },
        ],
      },
    });

    const files = [videoFile('Show.S02E01.mkv'), videoFile('Show.S02E09.mkv')];
    const matches = [
      match('Show.S02E01.mkv', 2, 1),
      match('Show.S02E09.mkv', 2, 9),
    ];

    await service.sourceScanned(40, files, matches);

    expect(tx.sourceFile.upsert).toHaveBeenCalledTimes(1);
    expect(tx.sourceFile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          filePath: 'Show.S02E01.mkv',
          episodeId: 401,
        }),
      }),
    );
    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 40 },
      data: {
        status: 'SCANNED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        hasUnmatchedFiles: true,
      },
    });
  });

  it('a non-video sidecar left out of matches does not trip hasUnmatchedFiles', async () => {
    wireSourceFileUpsert();
    wireProcessJobCreate();
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 50,
      status: 'ENCODING',
      episodeId: 700,
      movie: null,
      season: null,
    });

    // The .nfo is part of `files` (a complete inventory) but never appears in
    // `matches` — exactly what the worker sends for a sidecar it never
    // considered a candidate.
    const files = [videoFile('Movie.mkv'), sidecarFile('Movie.nfo')];
    const matches = [match('Movie.mkv')];

    await service.sourceScanned(50, files, matches);

    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 50 },
      data: {
        status: 'SCANNED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        hasUnmatchedFiles: false,
      },
    });
  });

  it('a skipped video file trips hasUnmatchedFiles, unlike a sidecar', async () => {
    wireSourceFileUpsert();
    wireProcessJobCreate();
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 60,
      status: 'ENCODING',
      episodeId: null,
      movie: null,
      season: { seasonNumber: 1, episodes: [{ id: 801, episodeNumber: 1 }] },
    });

    // "sample.mkv" is video but the worker's filename parse could not resolve
    // it to any episode number, so it never appears in `matches` at all.
    const files = [videoFile('Show.S01E01.mkv'), videoFile('sample.mkv')];
    const matches = [match('Show.S01E01.mkv', 1, 1)];

    await service.sourceScanned(60, files, matches);

    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 60 },
      data: {
        status: 'SCANNED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        hasUnmatchedFiles: true,
      },
    });
  });

  it('matches: [] takes the existing ERROR branch and creates no ProcessJob', async () => {
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 70,
      status: 'ENCODING',
      episodeId: null,
      movie: { id: 900 },
      season: null,
    });

    await service.sourceScanned(70, [], []);

    expect(tx.sourceFile.upsert).not.toHaveBeenCalled();
    expect(tx.processJob.create).not.toHaveBeenCalled();
    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 70 },
      data: {
        status: 'ERROR',
        errorMessage: 'Scan found no main video file: empty folder or no video',
        errorKey: 'error.source.scan_no_video',
        errorParams: null,
        hasUnmatchedFiles: false,
      },
    });
    expect(tx.movie.update).not.toHaveBeenCalled();
    expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(900);
    expect(encodeQueue.addEncode).not.toHaveBeenCalled();
  });

  it('two files racing for the same episode both resolve to that one correct episode, not two different ones', async () => {
    wireSourceFileUpsert();
    wireProcessJobCreate();
    // Spec 013, REQ-5
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 80,
      status: 'ENCODING',
      episodeId: null,
      movie: null,
      season: { seasonNumber: 1, episodes: [{ id: 401, episodeNumber: 1 }] },
    });

    const files = [
      videoFile('Show.S01E01.mkv'),
      videoFile('Show.S01E01.sample.mkv'),
    ];
    const matches = [
      match('Show.S01E01.mkv', 1, 1),
      match('Show.S01E01.sample.mkv', 1, 1),
    ];

    await service.sourceScanned(80, files, matches);

    expect(tx.sourceFile.upsert).toHaveBeenCalledTimes(2);
    expect(tx.sourceFile.upsert).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        create: expect.objectContaining({
          filePath: 'Show.S01E01.mkv',
          episodeId: 401,
        }),
      }),
    );
    expect(tx.sourceFile.upsert).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        create: expect.objectContaining({
          filePath: 'Show.S01E01.sample.mkv',
          episodeId: 401,
        }),
      }),
    );
  });
});

// This suite exists because Spec 052 hinges on a single
// contract nobody else checks: `[]` and `null` from downloadedFiles() must
// never be confused with each other. Collapsing an outage or an unknown hash
// into `[]` would make Spec 052, REQ-7 fail a scan that should have succeeded (a stopped
// qBittorrent container turning every in-flight torrent scan into a hard
// error); collapsing an upload's real `null` into `[]` would make Spec 052, REQ-4 treat
// a tus import as an empty torrent, again failing it with no error anywhere.
describe('MediaSourcesService — downloadedFiles', () => {
  let service: MediaSourcesService;
  let torrentClient: { files: jest.Mock };

  beforeEach(async () => {
    torrentClient = { files: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MediaSourcesService,
        { provide: PrismaService, useValue: {} },
        { provide: EncodeQueueService, useValue: {} },
        { provide: QbittorrentClient, useValue: torrentClient },
        {
          provide: TitleStatusService,
          useValue: { recomputeMovie: jest.fn(), recomputeEpisode: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<MediaSourcesService>(MediaSourcesService);
  });

  it('returns null for a source with no infoHash, without calling the client', async () => {
    const result = await service.downloadedFiles({ infoHash: null });

    expect(result).toBeNull();
    expect(torrentClient.files).not.toHaveBeenCalled();
  });

  it('returns null, not a rethrow, when the client throws (a stopped torrent container)', async () => {
    torrentClient.files.mockRejectedValue(new TorrentClientError('offline', 0));

    await expect(
      service.downloadedFiles({ infoHash: 'ABCDEF' }),
    ).resolves.toBeNull();
  });

  it('drops a deselected (priority 0) file and an incomplete one, keeping the rest', async () => {
    torrentClient.files.mockResolvedValue([
      { name: 'A.mkv', priority: 1, progress: 1 },
      { name: 'B.mkv', priority: 0, progress: 1 }, // deselected in the client
      { name: 'C.mkv', priority: 1, progress: 0.4 }, // selected but not finished
    ]);

    const result = await service.downloadedFiles({ infoHash: 'ABCDEF' });

    expect(result).toEqual(['A.mkv']);
  });

  it('passes the stored infoHash through unchanged to the client', async () => {
    torrentClient.files.mockResolvedValue([]);

    await service.downloadedFiles({
      infoHash: 'D8AE740F029C118B43F6C7A87F4F3D6325E94249',
    });

    expect(torrentClient.files).toHaveBeenCalledWith(
      'D8AE740F029C118B43F6C7A87F4F3D6325E94249',
    );
  });
});

// This suite exists because both Spec 052, REQ-6 REQ-7 hinge on `isDownloaded`
// actually gating the two rules it was added for — a wrong wiring here either
// suppresses download-folder cleanup forever (Spec 052, REQ-6) or fails a scan for the
// wrong stated reason, indistinguishable downstream from a genuinely corrupt
// file (Spec 052, REQ-7).
describe('MediaSourcesService — sourceScanned narrowing by isDownloaded', () => {
  let service: MediaSourcesService;
  let prisma: {
    mediaSource: { findUnique: jest.Mock };
    processJob: { updateMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let tx: {
    mediaSource: { findUnique: jest.Mock; update: jest.Mock };
    movie: { update: jest.Mock };
    episode: { update: jest.Mock };
    sourceFile: { upsert: jest.Mock };
    processJob: { findUnique: jest.Mock; create: jest.Mock };
  };
  let encodeQueue: { addEncode: jest.Mock };

  beforeEach(async () => {
    tx = {
      mediaSource: { findUnique: jest.fn(), update: jest.fn() },
      movie: { update: jest.fn() },
      episode: { update: jest.fn() },
      sourceFile: { upsert: jest.fn().mockResolvedValue({ id: 900 }) },
      processJob: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 9000 }),
      },
    };
    prisma = {
      mediaSource: {
        findUnique: jest.fn().mockResolvedValue({ id: 0, movie: null }),
      },
      processJob: { updateMany: jest.fn() },
      $transaction: jest.fn(async (callback: (tx: unknown) => Promise<void>) =>
        callback(tx),
      ),
    };
    encodeQueue = { addEncode: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MediaSourcesService,
        { provide: PrismaService, useValue: prisma },
        { provide: EncodeQueueService, useValue: encodeQueue },
        { provide: QbittorrentClient, useValue: { files: jest.fn() } },
        {
          provide: TitleStatusService,
          useValue: { recomputeMovie: jest.fn(), recomputeEpisode: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<MediaSourcesService>(MediaSourcesService);
  });

  const file = (
    filePath: string,
    isVideo: boolean,
    isDownloaded: boolean,
  ): SourceFileInput => ({
    filePath,
    fileName: filePath,
    isVideo,
    isDownloaded,
  });
  const match = (
    filePath: string,
    seasonNumber: number | null = null,
    episodeNumber: number | null = null,
  ): ScannedMatchInput =>
    ({ filePath, seasonNumber, episodeNumber }) as ScannedMatchInput;

  it('a matched video with a deselected sibling still writes hasUnmatchedFiles: false (REQ-6)', async () => {
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 90,
      status: 'ENCODING',
      episodeId: null,
      movie: { id: 111 },
      season: null,
    });

    const files = [file('A.mkv', true, true), file('B.mkv', true, false)];
    const matches = [match('A.mkv')];

    await service.sourceScanned(90, files, matches);

    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 90 },
      data: {
        status: 'SCANNED',
        errorMessage: null,
        errorKey: null,
        errorParams: null,
        hasUnmatchedFiles: false,
      },
    });
  });

  it('zero matches with a not-downloaded video writes scan_no_downloaded_video (REQ-7)', async () => {
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 91,
      status: 'ENCODING',
      episodeId: null,
      movie: { id: 112 },
      season: null,
    });

    const files = [file('B.mkv', true, false)];

    await service.sourceScanned(91, files, []);

    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 91 },
      data: {
        status: 'ERROR',
        errorMessage:
          'No video file in this download has any content — check which files are selected in the torrent client',
        errorKey: 'error.source.scan_no_downloaded_video',
        errorParams: null,
        hasUnmatchedFiles: false,
      },
    });
  });

  it('zero matches with every video downloaded still writes the generic scan_no_video key', async () => {
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 92,
      status: 'ENCODING',
      episodeId: null,
      movie: { id: 113 },
      season: null,
    });

    // No match resolved even though the video was downloaded — e.g. a season
    // source whose parsed episodeNumber matched nothing in the season.
    const files = [file('B.mkv', true, true)];

    await service.sourceScanned(92, files, []);

    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 92 },
      data: {
        status: 'ERROR',
        errorMessage: 'Scan found no main video file: empty folder or no video',
        errorKey: 'error.source.scan_no_video',
        errorParams: null,
        hasUnmatchedFiles: true,
      },
    });
  });
});

// This suite exists because sourceScanFailed is a worker report that can arrive late or twice: an unguarded write
// would flip a source that already reached SCANNED (and whose jobs are encoding) back to ERROR, and its movie or
// episode with it, with no error anywhere.
describe('MediaSourcesService — sourceScanFailed', () => {
  let service: MediaSourcesService;
  let tx: {
    mediaSource: { findUnique: jest.Mock; update: jest.Mock };
    movie: { update: jest.Mock };
    episode: { update: jest.Mock };
  };
  let titleStatus: { recomputeMovie: jest.Mock; recomputeEpisode: jest.Mock };

  beforeEach(async () => {
    tx = {
      mediaSource: { findUnique: jest.fn(), update: jest.fn() },
      movie: { update: jest.fn() },
      episode: { update: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (tx: unknown) => Promise<void>) =>
        callback(tx),
      ),
    };
    titleStatus = { recomputeMovie: jest.fn(), recomputeEpisode: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MediaSourcesService,
        { provide: PrismaService, useValue: prisma },
        { provide: EncodeQueueService, useValue: {} },
        { provide: QbittorrentClient, useValue: {} },
        { provide: TitleStatusService, useValue: titleStatus },
      ],
    }).compile();
    service = module.get<MediaSourcesService>(MediaSourcesService);
  });

  it('a READY source becomes ERROR with the given key and its movie is recomputed through TitleStatusService', async () => {
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 5,
      status: 'READY',
      episodeId: null,
      movie: { id: 40 },
    });

    await expect(
      service.sourceScanFailed(
        5,
        'error.source.scan_failed',
        '{"detail":"boom"}',
        'The download could not be read: boom',
      ),
    ).resolves.toBe(true);

    expect(tx.mediaSource.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: {
        status: 'ERROR',
        errorMessage: 'The download could not be read: boom',
        errorKey: 'error.source.scan_failed',
        errorParams: '{"detail":"boom"}',
      },
    });
    expect(tx.movie.update).not.toHaveBeenCalled();
    expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(40);
    expect(titleStatus.recomputeEpisode).not.toHaveBeenCalled();
  });

  it('a READY episode source recomputes its episode through TitleStatusService', async () => {
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 6,
      status: 'READY',
      episodeId: 77,
      movie: null,
    });

    await service.sourceScanFailed(6, 'error.source.scan_failed', null, 'x');

    expect(tx.episode.update).not.toHaveBeenCalled();
    expect(titleStatus.recomputeEpisode).toHaveBeenCalledWith(77);
    expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
  });

  it('a SCANNED source is left unchanged and true is returned', async () => {
    tx.mediaSource.findUnique.mockResolvedValue({
      id: 5,
      status: 'SCANNED',
      episodeId: null,
      movie: { id: 40 },
    });

    await expect(service.sourceScanFailed(5, 'k', null, 'm')).resolves.toBe(
      true,
    );

    expect(tx.mediaSource.update).not.toHaveBeenCalled();
    expect(tx.movie.update).not.toHaveBeenCalled();
    expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
  });

  it('a missing source returns true and writes nothing', async () => {
    tx.mediaSource.findUnique.mockResolvedValue(null);

    await expect(service.sourceScanFailed(9, 'k', null, 'm')).resolves.toBe(
      true,
    );

    expect(tx.mediaSource.update).not.toHaveBeenCalled();
  });
});
