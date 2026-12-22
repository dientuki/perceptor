import { Test, TestingModule } from '@nestjs/testing';
import { rm, rmdir } from 'node:fs/promises';
import { SourceStatus } from '@prisma/client';
import { DownloadsService } from './downloads.service';
import { PrismaService } from '@/prisma/prisma.service';
import { ProcessQueueService } from '@/queue/process-queue.service';
import { EncodeQueueService } from '@/queue/encode-queue.service';
import {
  QbittorrentClient,
  TorrentClientError,
  mapTorrentState,
} from '@/clients/torrent/client';
import { SettingsService } from '@/settings/settings.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicTorrentService } from '@/music-acquisition/music-torrent.service';
import {
  MusicPrismaFake,
  seedMusicTorrentSource,
} from '@/music-acquisition/testing/music-prisma.fake';
import {
  createMusicServices,
  OWNER,
  seedMusicAlbum,
  STRANGER,
} from '@/music-acquisition/testing/music-harness';

jest.mock('node:fs/promises', () => ({
  rm: jest.fn().mockResolvedValue(undefined),
  rmdir: jest.fn().mockResolvedValue(undefined),
}));

// This suite exists because two failure classes here produce no error
// anywhere (Spec 022, NFR-5):
//
//  - a loser's torrentCompleted arriving after the winner already reached
//    READY still marking that loser READY and enqueuing a second
//    bull:process — the target ends up with two ProcessJobs writing the
//    same output path, and nothing logs a problem (Spec 022, REQ-13);
//  - the global downloads list reading `owned: true` for a title the caller
//    never added, which makes the page offer controls the mutations then
//    refuse, and the sidebar badge counting sources or paused work instead
//    of titles in flight, so it silently disagrees with the page beside it;
//  - the race arbiter stopping the *winner* along with its siblings, or
//    writing a paused loser's status as ERROR instead of PAUSED — either
//    would be silently read by this very function as "superseded, ignore"
//    on the next completion notice, indistinguishable from a legitimately
//    discarded source (Spec 022, REQ-12 NFR-7).
//
// The arbiter (resolveRace) is covered once here, directly, rather than a
// second near-identical suite driving it through UploadsService — both
// entry points call the exact same method (api/plan.md § Existing code to
// reuse), so a bug in the shared logic shows up regardless of which
// caller's test exercises it.
//
// A music source (Spec 126, REQ-7 REQ-8) is a MediaSource with no movie, episode or season:
// an unfiltered reader projects it as an empty, unowned row and findOwnedSource answers
// source.not_found to its owner, so the album shows blank in /downloads and Stop/Delete silently
// fail. Those cases run against the real MusicAcquisitionService over its in-memory Prisma fake.
// A music torrent (Spec 131, REQ-11) has an infoHash and a TORRENT_* kind like a film's: a video
// reader that still excludes music by `kind` projects it twice, once as a blank video row, and the
// live-state write-back overwrites the status the music lifecycle owns.
// A music torrent's hash lives on MusicTorrent, not on its sources (Spec 132, REQ-7): a
// completion matched only against MediaSource.infoHash takes the unknown-hash branch, is ignored
// by design, and the albums never scan.
describe('DownloadsService', () => {
  let service: DownloadsService;
  let musicTorrentService: { completedTorrent: jest.Mock };
  let prisma: {
    mediaSource: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      delete: jest.Mock;
    };
    musicTorrent: { findUnique: jest.Mock };
    movie: { update: jest.Mock; findFirst: jest.Mock; findUnique: jest.Mock };
    show: { findFirst: jest.Mock };
    episode: { update: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock };
    processJob: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      updateMany: jest.Mock;
    };
    setting: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let queue: { addSourceReady: jest.Mock; removeSourceReady: jest.Mock };
  let encodeQueue: {
    publishCancel: jest.Mock;
    removeEncode: jest.Mock;
    addEncode: jest.Mock;
    isEncodePending: jest.Mock;
  };
  let qbittorrent: {
    stop: jest.Mock;
    start: jest.Mock;
    info: jest.Mock;
    infoByHash: jest.Mock;
    remove: jest.Mock;
  };
  let settings: { getMap: jest.Mock };
  let mediaRoots: { resolveFromRoot: jest.Mock; isInsideRoot: jest.Mock };
  let music: { isMusicSource: jest.Mock; downloadsForMusic: jest.Mock };
  let titleStatus: {
    recomputeMovie: jest.Mock;
    recomputeEpisode: jest.Mock;
    recomputeSeason: jest.Mock;
    recomputeShow: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      musicTorrent: { findUnique: jest.fn().mockResolvedValue(null) },
      mediaSource: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        delete: jest.fn(),
      },
      movie: { update: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn() },
      show: { findFirst: jest.fn() },
      episode: {
        update: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      processJob: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      setting: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<void>) =>
        cb(prisma),
      ),
    };
    queue = { addSourceReady: jest.fn(), removeSourceReady: jest.fn() };
    encodeQueue = {
      publishCancel: jest.fn(),
      removeEncode: jest.fn().mockResolvedValue(true),
      addEncode: jest.fn(),
      isEncodePending: jest.fn().mockResolvedValue(true),
    };
    qbittorrent = {
      stop: jest.fn().mockResolvedValue(undefined),
      start: jest.fn().mockResolvedValue(undefined),
      info: jest.fn().mockResolvedValue([]),
      infoByHash: jest.fn().mockResolvedValue(null),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    settings = { getMap: jest.fn().mockResolvedValue({}) };
    mediaRoots = {
      resolveFromRoot: jest.fn().mockResolvedValue('/media/downloads'),
      isInsideRoot: jest.fn().mockResolvedValue(true),
    };
    titleStatus = {
      recomputeMovie: jest.fn().mockResolvedValue(undefined),
      recomputeEpisode: jest.fn().mockResolvedValue(undefined),
      recomputeSeason: jest.fn().mockResolvedValue(undefined),
      recomputeShow: jest.fn().mockResolvedValue(undefined),
    };

    music = {
      isMusicSource: jest.fn().mockResolvedValue(false),
      downloadsForMusic: jest.fn().mockResolvedValue([]),
    };

    (rm as jest.Mock).mockClear().mockResolvedValue(undefined);
    (rmdir as jest.Mock).mockClear().mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DownloadsService,
        { provide: PrismaService, useValue: prisma },
        { provide: ProcessQueueService, useValue: queue },
        { provide: EncodeQueueService, useValue: encodeQueue },
        { provide: QbittorrentClient, useValue: qbittorrent },
        { provide: SettingsService, useValue: settings },
        { provide: MediaRootsService, useValue: mediaRoots },
        { provide: TitleStatusService, useValue: titleStatus },
        { provide: MusicAcquisitionService, useValue: music },
        {
          provide: MusicTorrentService,
          useValue: { completedTorrent: jest.fn() },
        },
      ],
    }).compile();

    musicTorrentService = module.get(MusicTorrentService);

    service = module.get<DownloadsService>(DownloadsService);
  });

  describe('music sources (Spec 126, REQ-7 REQ-8)', () => {
    let fake: MusicPrismaFake;
    let musicService: DownloadsService;
    let albumId: number;
    let sourceId: number;
    let services: ReturnType<typeof createMusicServices>;

    beforeEach(async () => {
      fake = new MusicPrismaFake();
      const roots = {
        resolveFromRoot: jest.fn(async (_root: string, relative: string) =>
          `/media/downloads/${relative}`.replace(/\/\.$/, ''),
        ),
        isInsideRoot: jest.fn().mockResolvedValue(true),
      } as unknown as MediaRootsService;
      services = createMusicServices(fake, roots);
      const { album } = seedMusicAlbum(fake);
      albumId = album.id;
      await services.acquisition.acquireAlbum(albumId, OWNER);
      sourceId = fake.rows('mediaSource')[0].id;
      musicService = new DownloadsService(
        prisma as unknown as PrismaService,
        queue as unknown as ProcessQueueService,
        encodeQueue as unknown as EncodeQueueService,
        qbittorrent as unknown as QbittorrentClient,
        settings as unknown as SettingsService,
        mediaRoots as unknown as MediaRootsService,
        titleStatus as unknown as TitleStatusService,
        services.acquisition,
        services.torrents,
      );
    });

    it('excludes music rows from the video query and appends them labelled and owned per caller', async () => {
      const [mine] = await musicService.downloads(OWNER);
      const [theirs] = await musicService.downloads(STRANGER);

      expect(prisma.mediaSource.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { musicAlbumId: null } }),
      );
      expect(mine).toMatchObject({
        mediaSourceId: sourceId,
        label: 'Soda Stereo — Canción animal',
        owned: true,
        jobs: [],
      });
      expect(mine.musicTracks).toHaveLength(3);
      expect(theirs).toMatchObject({
        label: 'Soda Stereo — Canción animal',
        owned: false,
      });
    });

    // Spec 131, T003
    it('never projects a music torrent as a video row, nor writes its live torrent state back', async () => {
      const other = fake.seed('musicAlbum', {
        artistId: fake.rows('musicArtist')[0].id,
        title: 'Signos',
      });
      const track = fake.seed('musicTrack', {
        albumId: other.id,
        discNumber: 1,
        position: 1,
        title: 'Signos',
      });
      fake.seed('userMusicAlbum', { userId: OWNER, albumId: other.id });
      const { source: torrent, torrent: torrentRow } = seedMusicTorrentSource(
        fake,
        other.id,
        [track.id],
        'QUEUED',
      );
      torrent.status = 'PENDING';
      prisma.mediaSource.findMany.mockImplementation(
        (args: { where: object }) => fake.mediaSource.findMany(args),
      );
      prisma.mediaSource.updateMany.mockImplementation(
        (args: { where: object; data: object }) =>
          fake.mediaSource.updateMany(args),
      );
      qbittorrent.info.mockResolvedValue([
        {
          hash: torrentRow.infoHash,
          state: 'PAUSED',
          rawState: 'stoppedDL',
          progress: 0,
          dlspeed: 0,
          tags: [],
        },
      ]);

      const rows = await musicService.downloads(OWNER);

      expect(
        rows.map((row) => [row.mediaSourceId, row.kind, row.musicAlbumId]),
      ).toEqual([
        [torrent.id, 'TORRENT_SEARCH', other.id],
        [sourceId, 'YOUTUBE_MUSIC', albumId],
      ]);
      expect(torrent.status).toBe('PENDING');
    });

    // Spec 131, REQ-7; Spec 132, REQ-7
    it('completes a music torrent through the music branch, never the video race', async () => {
      const other = fake.seed('musicAlbum', {
        artistId: fake.rows('musicArtist')[0].id,
        title: 'Signos',
      });
      const track = fake.seed('musicTrack', {
        albumId: other.id,
        discNumber: 1,
        position: 1,
        title: 'Signos',
      });
      const { source, torrent } = seedMusicTorrentSource(fake, other.id, [
        track.id,
      ]);
      prisma.musicTorrent.findUnique.mockImplementation(
        (args: { where: object }) => fake.musicTorrent.findUnique(args),
      );
      const completedTorrent = jest.spyOn(
        services.torrents,
        'completedTorrent',
      );

      await musicService.handleTorrentCompleted(torrent.infoHash.toUpperCase());

      expect(completedTorrent).toHaveBeenCalledWith(torrent.id);
      expect(source.status).toBe('READY');
      expect(services.convertQueue.enqueueScan).toHaveBeenCalledWith(source.id);
      expect(services.torrent.stop).toHaveBeenCalledWith(torrent.infoHash);
      expect(queue.addSourceReady).not.toHaveBeenCalled();
      expect(prisma.mediaSource.findUnique).not.toHaveBeenCalled();
      expect(prisma.mediaSource.findMany).not.toHaveBeenCalled();
      expect(prisma.mediaSource.update).not.toHaveBeenCalled();
    });

    // Spec 132, REQ-7
    it('still ignores a hash that is neither a music torrent nor a source', async () => {
      prisma.musicTorrent.findUnique.mockImplementation(
        (args: { where: object }) => fake.musicTorrent.findUnique(args),
      );
      prisma.mediaSource.findUnique.mockResolvedValue(null);
      const completedTorrent = jest.spyOn(
        services.torrents,
        'completedTorrent',
      );

      const outcome = await musicService.handleTorrentCompleted('c'.repeat(40));

      expect(outcome).toMatch(/^ignorado/);
      expect(completedTorrent).not.toHaveBeenCalled();
      expect(services.torrent.stop).not.toHaveBeenCalled();
      expect(services.convertQueue.enqueueScan).not.toHaveBeenCalled();
      expect(queue.addSourceReady).not.toHaveBeenCalled();
    });

    it('counts an album with an active music source as one title', async () => {
      expect(await musicService.activeDownloadCount(OWNER)).toBe(1);
    });

    it('deletes a music source for its owner without touching the torrent path', async () => {
      await expect(musicService.downloadDelete(sourceId, OWNER)).resolves.toBe(
        true,
      );

      expect(fake.rows('mediaSource')).toHaveLength(0);
      expect(rm).toHaveBeenCalledWith(`/media/downloads/music/${albumId}`, {
        recursive: true,
        force: true,
      });
      expect(prisma.mediaSource.findUnique).not.toHaveBeenCalled();
      expect(qbittorrent.remove).not.toHaveBeenCalled();
    });

    it('refuses a music Delete or Stop from a caller who does not hold the album with source.not_found', async () => {
      await expect(
        musicService.downloadDelete(sourceId, STRANGER),
      ).rejects.toMatchObject({
        response: { i18n: { key: 'error.source.not_found' } },
      });
      await expect(
        musicService.downloadStop(sourceId, STRANGER),
      ).rejects.toMatchObject({
        response: { i18n: { key: 'error.source.not_found' } },
      });
      expect(fake.rows('mediaSource')).toHaveLength(1);
    });

    it('routes Stop and Start of a music source to the music rows', async () => {
      const stopped = await musicService.downloadStop(sourceId, OWNER);
      expect(stopped.status).toBe('PAUSED');
      const started = await musicService.downloadStart(sourceId, OWNER);
      expect(started.status).toBe('QUEUED');
      expect(qbittorrent.stop).not.toHaveBeenCalled();
      expect(qbittorrent.start).not.toHaveBeenCalled();
    });
  });

  describe('resolveRace', () => {
    it('pauses every other non-terminal sibling and leaves the winner alone', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        status: 'DOWNLOADING',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 2, status: 'DOWNLOADING', infoHash: 'loser-hash-1' },
        { id: 3, status: 'PAUSED', infoHash: 'loser-hash-2' },
      ]);

      const result = await service.resolveRace(1);

      expect(result.outcome).toBe('WON');
      expect(result.message).toMatch(/^ganador/);
      // The winner (mediaSource 1) must never be touched here — its own
      // status transition belongs to the caller (handleTorrentCompleted /
      // UploadsService.onUploadFinish), not to the arbiter.
      expect(prisma.mediaSource.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 1 } }),
      );
      // Every non-terminal sibling is stopped in the client and moved to
      // PAUSED — never ERROR, which handleTorrentCompleted itself reads as
      // "superseded, ignore".
      expect(qbittorrent.stop).toHaveBeenCalledWith('loser-hash-1');
      expect(qbittorrent.stop).toHaveBeenCalledWith('loser-hash-2');
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: { status: 'PAUSED' },
      });
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 3 },
        data: { status: 'PAUSED' },
      });
    });

    // Spec 022, REQ-13

    // Spec 087, REQ-5
    it('reports SUPERSEDED, stops its own torrent (when it has one) and records the loss, pausing no sibling', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 2,
        status: 'DOWNLOADING',
        infoHash: 'loser-own-hash',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 1, status: 'READY', infoHash: 'winner-hash' },
      ]);

      const result = await service.resolveRace(2);

      expect(result.outcome).toBe('SUPERSEDED');
      expect(result.message).toMatch(/^ignorado/);
      expect(qbittorrent.stop).toHaveBeenCalledWith('loser-own-hash');
      // The winner (mediaSource 1) must never be touched by this branch.
      expect(prisma.mediaSource.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 1 } }),
      );
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: {
          status: 'ERROR',
          errorKey: 'error.source.superseded',
          errorMessage: expect.any(String),
          errorParams: null,
        },
      });
    });

    it('records a superseded source with no infoHash without calling stop', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 2,
        status: 'DOWNLOADING',
        infoHash: null,
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 1, status: 'READY', infoHash: 'winner-hash' },
      ]);

      const result = await service.resolveRace(2);

      expect(result.outcome).toBe('SUPERSEDED');
      expect(qbittorrent.stop).not.toHaveBeenCalled();
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: {
          status: 'ERROR',
          errorKey: 'error.source.superseded',
          errorMessage: expect.any(String),
          errorParams: null,
        },
      });
    });

    it('still reports SUPERSEDED and records the loss when stopping the torrent throws', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 2,
        status: 'DOWNLOADING',
        infoHash: 'loser-own-hash',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 1, status: 'READY', infoHash: 'winner-hash' },
      ]);
      qbittorrent.stop.mockRejectedValueOnce(
        new Error('qBittorrent unreachable'),
      );
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      const result = await service.resolveRace(2);

      expect(result.outcome).toBe('SUPERSEDED');
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: {
          status: 'ERROR',
          errorKey: 'error.source.superseded',
          errorMessage: expect.any(String),
          errorParams: null,
        },
      });
    });

    // Spec 065, REQ-13
    it('does not let a SCANNED sibling whose only job is ERROR block the race', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 2,
        status: 'DOWNLOADING',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 1, status: 'SCANNED', infoHash: 'failed-hash' },
      ]);
      prisma.processJob.findMany.mockResolvedValue([
        {
          id: 10,
          status: 'ERROR',
          progress: 0,
          encodeSpeed: null,
          errorKey: 'error.encode.unexpected',
          errorParams: null,
          errorMessage: 'boom',
          updatedAt: new Date(),
          sourceFile: { mediaSourceId: 1 },
        },
      ]);

      const result = await service.resolveRace(2);

      expect(result.outcome).toBe('WON');
      expect(result.message).toMatch(/^ganador/);
    });

    it('does not treat an already-ERROR source as a valid winner', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 5,
        status: 'ERROR',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });

      const result = await service.resolveRace(5);

      expect(result.outcome).toBe('IGNORED');
      expect(result.message).toMatch(/^ignorado/);
      expect(prisma.mediaSource.findMany).not.toHaveBeenCalled();
      expect(qbittorrent.stop).not.toHaveBeenCalled();
    });

    it('never pauses a sibling whose stop the torrent client rejected, and never writes PAUSED for it', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        status: 'DOWNLOADING',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 2, status: 'DOWNLOADING', infoHash: 'unreachable-hash' },
      ]);
      qbittorrent.stop.mockRejectedValueOnce(
        new Error('qBittorrent unreachable'),
      );

      const result = await service.resolveRace(1);

      // Spec 022, NFR-6
      expect(prisma.mediaSource.update).not.toHaveBeenCalled();
      expect(result.outcome).toBe('WON');
      expect(result.message).toMatch(/^ganador.*0 pausado/);
    });
  });

  describe('handleTorrentCompleted — REQ-13 one-winner guard', () => {
    // Fault injection: comment out the resolveRace call in
    // handleTorrentCompleted (or move it after the READY-marking
    // transaction) and this case starts asserting a second
    // bull:process job and a status change that must never happen. A
    // late-arriving loser is no longer left untouched — it is written to
    // ERROR/error.source.superseded, but the movie must still never be
    // touched and nothing is enqueued for it.

    // Spec 087, REQ-5 AC-6
    it('records a late-arriving loser as superseded and enqueues nothing when a sibling already reached READY', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 2,
        infoHash: 'loser-hash',
        status: 'DOWNLOADING',
        downloadPath: '/media/downloads/abc123',
        movieId: 7,
        episodeId: null,
        seasonId: null,
        movie: { id: 7 },
        episode: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 1, status: 'READY', infoHash: 'winner-hash' },
      ]);

      const result = await service.handleTorrentCompleted('loser-hash');

      expect(result).toMatch(/^ignorado/);
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: {
          status: 'ERROR',
          errorKey: 'error.source.superseded',
          errorMessage: expect.any(String),
          errorParams: null,
        },
      });
      expect(prisma.movie.update).not.toHaveBeenCalled();
      expect(queue.addSourceReady).not.toHaveBeenCalled();
    });

    it('marks READY, recomputes the movie by identity and enqueues once when there is no competing winner', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        infoHash: 'winner-hash',
        status: 'DOWNLOADING',
        downloadPath: '/media/downloads/abc123',
        movieId: 7,
        episodeId: null,
        seasonId: null,
        movie: { id: 7 },
        episode: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([]); // no siblings at all

      const result = await service.handleTorrentCompleted('winner-hash');

      expect(result).toMatch(/^encolado/);
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { status: 'READY' },
      });
      // Spec 089, REQ-1
      expect(prisma.movie.update).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(7);
      expect(titleStatus.recomputeEpisode).not.toHaveBeenCalled();
      expect(queue.addSourceReady).toHaveBeenCalledWith({ mediaSourceId: 1 });
    });

    it('recomputes the episode by identity instead of the movie when the source targets an episode', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        infoHash: 'winner-hash',
        status: 'DOWNLOADING',
        downloadPath: '/media/downloads/abc123',
        movieId: null,
        episodeId: 42,
        seasonId: null,
        movie: null,
        episode: { id: 42 },
      });
      prisma.mediaSource.findMany.mockResolvedValue([]);

      await service.handleTorrentCompleted('winner-hash');

      expect(titleStatus.recomputeEpisode).toHaveBeenCalledWith(42);
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
      expect(prisma.episode.update).not.toHaveBeenCalled();
    });
  });

  describe('handleTorrentCompleted — a torrent-client error the torrent recovered from', () => {
    // Fault injection: drop the errorKey test in handleTorrentCompleted's
    // ERROR rung and the first case stops enqueuing — the torrent finished,
    // the file is on disk, and nothing ever scans it. Widen it to every
    // ERROR and the second case starts enqueuing a source the race already
    // discarded.
    const errored = (errorKey: string) => ({
      id: 1,
      infoHash: 'hash-1',
      status: 'ERROR',
      errorKey,
      downloadPath: '/media/downloads/abc123',
      movieId: 7,
      episodeId: null,
      seasonId: null,
      movie: { id: 7 },
      episode: null,
    });

    it('clears a torrent-client error and enqueues the scan once the torrent completes', async () => {
      prisma.mediaSource.findUnique
        .mockResolvedValueOnce(errored('error.download.torrent_client_error'))
        .mockResolvedValue({
          ...errored('error.download.torrent_client_error'),
          status: 'DOWNLOADING',
          errorKey: null,
        });
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.handleTorrentCompleted('hash-1');

      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: {
          id: 1,
          status: 'ERROR',
          errorKey: 'error.download.torrent_client_error',
        },
        data: {
          status: 'DOWNLOADING',
          errorKey: null,
          errorParams: null,
          errorMessage: null,
        },
      });
      expect(result).toMatch(/^encolado/);
      expect(queue.addSourceReady).toHaveBeenCalledWith({ mediaSourceId: 1 });
    });

    it.each(['error.source.superseded', 'error.source.replaced'])(
      'still ignores a %s source',
      async (errorKey) => {
        prisma.mediaSource.findUnique.mockResolvedValue(errored(errorKey));

        const result = await service.handleTorrentCompleted('hash-1');

        expect(result).toMatch(/^ignorado/);
        expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
        expect(queue.addSourceReady).not.toHaveBeenCalled();
      },
    );
  });

  describe('downloadStart/downloadStop — REQ-7 guarded write', () => {
    // ../plan.md § Approach decision 2: the write must be an `updateMany`
    // guarded on non-terminal statuses in its `where`, never a
    // read-then-write. Fault injection: replace the guarded updateMany with
    // an unconditional `mediaSource.update({ data: { status: 'QUEUED' } })`
    // and this case starts asserting QUEUED for a READY source — the title
    // would then walk backwards from DOWNLOADED to QUEUED on a click that
    // was supposed to be a no-op on an already-finished (seeding) torrent.
    it('downloadStart on a READY source leaves it READY', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        kind: 'TORRENT_SEARCH',
        status: 'READY',
        infoHash: 'seeding-hash',
        releaseTitle: null,
        movieId: 7,
        seasonId: null,
        episodeId: null,
        movie: { id: 7, title: 'Ya Terminada', users: [{ userId: 'user-1' }] },
        episode: null,
        season: null,
      });
      prisma.movie.findUnique.mockResolvedValue({ title: 'Ya Terminada' });

      const download = await service.downloadStart(1, 'user-1');

      // The guarded updateMany is attempted (never a plain `update`), but
      // its `where` excludes READY, so the Prisma layer would not match any
      // row — modelled here by the mock's default `{ count: 0 }`.
      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: {
          id: 1,
          status: { in: ['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED'] },
        },
        data: { status: 'QUEUED' },
      });
      expect(prisma.mediaSource.update).not.toHaveBeenCalled();
      expect(download.status).toBe('DOWNLOADED');
    });

    it('downloadStart on a QUEUED source writes QUEUED (a no-op in value, but exercises the matching branch)', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 2,
        kind: 'TORRENT_SEARCH',
        status: 'PENDING',
        infoHash: 'pending-hash',
        releaseTitle: null,
        movieId: 8,
        seasonId: null,
        episodeId: null,
        movie: {
          id: 8,
          title: 'Recien Agregada',
          users: [{ userId: 'user-1' }],
        },
        episode: null,
        season: null,
      });
      prisma.movie.findUnique.mockResolvedValue({ title: 'Recien Agregada' });
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      const download = await service.downloadStart(2, 'user-1');

      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: {
          id: 2,
          status: { in: ['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED'] },
        },
        data: { status: 'QUEUED' },
      });
      expect(download.status).toBe('QUEUED');
    });

    it('downloadStop writes PAUSED on a downloading source', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 3,
        kind: 'TORRENT_SEARCH',
        status: 'DOWNLOADING',
        infoHash: 'downloading-hash',
        releaseTitle: null,
        movieId: 9,
        seasonId: null,
        episodeId: null,
        movie: { id: 9, title: 'Bajando', users: [{ userId: 'user-1' }] },
        episode: null,
        season: null,
      });
      prisma.movie.findUnique.mockResolvedValue({ title: 'Bajando' });
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      const download = await service.downloadStop(3, 'user-1');

      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: {
          id: 3,
          status: { in: ['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED'] },
        },
        data: { status: 'PAUSED' },
      });
      expect(download.status).toBe('PAUSED');
    });

    it('the write happens after the torrent client call, never before', async () => {
      const order: string[] = [];
      qbittorrent.start.mockImplementation(async () => {
        order.push('client');
      });
      prisma.mediaSource.updateMany.mockImplementation(async () => {
        order.push('db');
        return { count: 1 };
      });
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 4,
        kind: 'TORRENT_SEARCH',
        status: 'PAUSED',
        infoHash: 'paused-hash',
        releaseTitle: null,
        movieId: 10,
        seasonId: null,
        episodeId: null,
        movie: { id: 10, title: 'Pausada', users: [{ userId: 'user-1' }] },
        episode: null,
        season: null,
      });
      prisma.movie.findUnique.mockResolvedValue({ title: 'Pausada' });

      await service.downloadStart(4, 'user-1');

      expect(order).toEqual(['client', 'db']);
    });
  });

  // Spec 091, REQ-6: placement is load-bearing — this guard sits after the
  // ERROR branch's own refusal (deriveResume's more specific
  // error.download.retry_replaced for a 090 replaced source), never ahead
  // of it, or both 409s would collapse onto the wrong message with no
  // other symptom.
  describe('downloadStart — REQ-6 refuses a loser once its target has a winner', () => {
    it('refuses a PAUSED source whose sibling is READY, writing nothing and calling nothing', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 5,
        kind: 'TORRENT_SEARCH',
        status: 'PAUSED',
        infoHash: 'loser-hash',
        releaseTitle: null,
        movieId: 11,
        seasonId: null,
        episodeId: null,
        movie: { id: 11, title: 'Perdedora', users: [{ userId: 'user-1' }] },
        episode: null,
        season: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 6,
          status: 'READY',
          movieId: 11,
          seasonId: null,
          episodeId: null,
        },
      ]);

      await expect(service.downloadStart(5, 'user-1')).rejects.toMatchObject({
        response: { i18n: { key: 'error.download.retry_superseded' } },
        status: 409,
      });

      expect(qbittorrent.start).not.toHaveBeenCalled();
      expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
    });

    it('still answers retry_replaced for an ERROR source demoted by 090, even with a winning sibling', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        kind: 'TORRENT_SEARCH',
        status: 'ERROR',
        infoHash: 'hash-1',
        releaseTitle: null,
        downloadPath: '/downloads/x',
        errorKey: 'error.source.replaced',
        errorParams: null,
        errorMessage: 'reemplazada',
        updatedAt: new Date('2026-10-01T00:00:00Z'),
        movieId: 7,
        seasonId: null,
        episodeId: null,
        movie: { id: 7, title: 'Film', users: [{ userId: 'user-1' }] },
        episode: null,
        season: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 2, status: 'READY', movieId: 7, seasonId: null, episodeId: null },
      ]);

      await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
        response: { i18n: { key: 'error.download.retry_replaced' } },
        status: 409,
      });

      expect(qbittorrent.start).not.toHaveBeenCalled();
    });

    it('starts a PAUSED source normally, lostRace false, when its only sibling is a SCANNED source whose encode failed', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 5,
        kind: 'TORRENT_SEARCH',
        status: 'PAUSED',
        infoHash: 'loser-hash',
        releaseTitle: null,
        movieId: 11,
        seasonId: null,
        episodeId: null,
        movie: { id: 11, title: 'Perdedora', users: [{ userId: 'user-1' }] },
        episode: null,
        season: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 6,
          status: 'SCANNED',
          movieId: 11,
          seasonId: null,
          episodeId: null,
        },
      ]);
      prisma.processJob.findMany.mockResolvedValue([
        { id: 60, status: 'ERROR', sourceFile: { mediaSourceId: 6 } },
      ]);
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });
      prisma.movie.findUnique.mockResolvedValue({ title: 'Perdedora' });

      const download = await service.downloadStart(5, 'user-1');

      expect(qbittorrent.start).toHaveBeenCalledWith('loser-hash');
      expect(download.lostRace).toBe(false);
    });
  });

  // 063-downloads-panel-filters: this suite exists because a wrong order
  // (or a dropped sort) renders a valid panel with no error anywhere — the
  // row that just changed sits at the bottom. Fault injection: ignore the
  // job timestamp in byLastActivity and the first case fails.
  describe('movieDownloads/showDownloads — last-activity order', () => {
    const row = (id: number, updatedAt: string) => ({
      id,
      kind: 'TORRENT_SEARCH',
      status: 'SCANNED',
      infoHash: `hash-${id}`,
      releaseTitle: null,
      movieId: 7,
      seasonId: null,
      episodeId: null,
      updatedAt: new Date(updatedAt),
    });

    beforeEach(() => {
      prisma.movie.findFirst.mockResolvedValue({ id: 7, title: 'Orden' });
    });

    it('puts an older source whose encode job just changed above a newer idle source', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        row(2, '2026-09-19T10:00:00Z'),
        row(1, '2026-09-18T10:00:00Z'),
      ]);
      prisma.processJob.findMany.mockResolvedValue([
        {
          status: 'ENCODING',
          progress: 10,
          encodeSpeed: null,
          updatedAt: new Date('2026-09-19T11:00:00Z'),
          sourceFile: { mediaSourceId: 1 },
        },
      ]);

      const downloads = await service.movieDownloads(7, 'user-1');

      expect(downloads.map((d) => d.mediaSourceId)).toEqual([1, 2]);
    });

    it('orders by the source updatedAt, newest first, when there are no jobs', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        row(1, '2026-09-18T10:00:00Z'),
        row(2, '2026-09-19T10:00:00Z'),
      ]);

      const downloads = await service.movieDownloads(7, 'user-1');

      expect(downloads.map((d) => d.mediaSourceId)).toEqual([2, 1]);
    });

    it('breaks an activity tie with the higher source id first', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        row(1, '2026-09-19T10:00:00Z'),
        row(2, '2026-09-19T10:00:00Z'),
      ]);

      const downloads = await service.movieDownloads(7, 'user-1');

      expect(downloads.map((d) => d.mediaSourceId)).toEqual([2, 1]);
    });

    it('showDownloads orders the same way and labels a season row with its number', async () => {
      const show = { id: 9, title: 'Reacher' };
      prisma.show.findFirst.mockResolvedValue(show);
      const base = {
        kind: 'TORRENT_SEARCH',
        status: 'SCANNED',
        infoHash: null,
        releaseTitle: null,
        movieId: null,
      };
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          ...base,
          id: 2,
          seasonId: 30,
          episodeId: null,
          updatedAt: new Date('2026-09-19T10:00:00Z'),
          season: {
            id: 30,
            seasonNumber: 3,
            show: { ...show, users: [{ userId: 'user-1' }] },
          },
          episode: null,
        },
        {
          ...base,
          id: 1,
          seasonId: null,
          episodeId: 55,
          updatedAt: new Date('2026-09-19T11:00:00Z'),
          season: null,
          episode: {
            episodeNumber: 8,
            season: {
              seasonNumber: 3,
              show: { ...show, users: [{ userId: 'user-1' }] },
            },
          },
        },
      ]);

      const downloads = await service.showDownloads(9, 'user-1');

      expect(downloads.map((d) => d.mediaSourceId)).toEqual([1, 2]);
      expect(downloads[0].label).toBe('Reacher S03E08');
      expect(downloads[0].seasonNumber).toBeUndefined();
      expect(downloads[1].label).toBe('Reacher S03');
      expect(downloads[1].seasonNumber).toBe(3);
      expect(downloads.map((d) => d.showTitle)).toEqual(['Reacher', 'Reacher']);
      expect(downloads.map((d) => d.showId)).toEqual([9, 9]);
      expect(downloads.every((d) => d.owned)).toBe(true);
    });
  });

  describe('movieDownloads — ownership fields', () => {
    it('reports owned true and no show on a film row', async () => {
      prisma.movie.findFirst.mockResolvedValue({ id: 7, title: 'Peli' });
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 1,
          kind: 'TORRENT_SEARCH',
          status: 'SCANNED',
          infoHash: null,
          releaseTitle: null,
          movieId: 7,
          seasonId: null,
          episodeId: null,
          updatedAt: new Date(0),
          movie: { id: 7, title: 'Peli', users: [{ userId: 'user-1' }] },
        },
      ]);

      const [download] = await service.movieDownloads(7, 'user-1');

      expect(download.owned).toBe(true);
      expect(download.showId).toBeUndefined();
      expect(download.showTitle).toBeUndefined();
    });
  });

  describe('downloads / activeDownloadCount — installation-wide', () => {
    const mine = [{ userId: 'user-1' }];
    const base = {
      kind: 'TORRENT_SEARCH',
      releaseTitle: null,
      updatedAt: new Date(0),
    };
    const filmSource = (
      id: number,
      movieId: number,
      status: string,
      users = mine,
    ) => ({
      ...base,
      id,
      status,
      infoHash: `hash-${id}`,
      movieId,
      seasonId: null,
      episodeId: null,
      seasonNumber: undefined,
      movie: { id: movieId, title: `Film ${movieId}`, users },
      season: null,
      episode: null,
    });
    const show = { id: 9, title: 'Reacher', users: mine };
    const packSource = (id: number, status: string) => ({
      ...base,
      id,
      status,
      infoHash: `hash-${id}`,
      movieId: null,
      seasonId: 30,
      episodeId: null,
      movie: null,
      season: { seasonNumber: 2, show },
      episode: null,
    });
    const episodeSource = (id: number, status: string) => ({
      ...base,
      id,
      status,
      infoHash: `hash-${id}`,
      movieId: null,
      seasonId: null,
      episodeId: 50 + id,
      movie: null,
      season: null,
      episode: { episodeNumber: id, season: { seasonNumber: 1, show } },
    });

    it('reads owned per caller for the same source', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        filmSource(1, 7, 'DOWNLOADING', []),
      ]);
      const [foreign] = await service.downloads('user-2');
      prisma.mediaSource.findMany.mockResolvedValue([
        filmSource(1, 7, 'DOWNLOADING', mine),
      ]);
      const [own] = await service.downloads('user-1');

      expect(foreign.owned).toBe(false);
      expect(own.owned).toBe(true);
      expect(prisma.mediaSource.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { musicAlbumId: null } }),
      );
    });

    // Spec 177, REQ-15
    it('turns compressionEnabled off for marked titles only, film, episode and season', async () => {
      const marked = { ...show, id: 10, skipEncode: true };
      const film = filmSource(5, 8, 'DOWNLOADING');
      prisma.mediaSource.findMany.mockResolvedValue([
        filmSource(1, 7, 'DOWNLOADING'),
        { ...film, movie: { ...film.movie, skipEncode: true } },
        packSource(2, 'DOWNLOADING'),
        {
          ...packSource(3, 'DOWNLOADING'),
          season: { seasonNumber: 1, show: marked },
        },
        episodeSource(4, 'DOWNLOADING'),
        {
          ...episodeSource(6, 'DOWNLOADING'),
          episode: {
            episodeNumber: 6,
            season: { seasonNumber: 1, show: marked },
          },
        },
      ]);

      const downloads = await service.downloads('user-1');

      expect(
        Object.fromEntries(
          downloads.map((d) => [d.mediaSourceId, d.compressionEnabled]),
        ),
      ).toEqual({ 1: true, 2: true, 3: false, 4: true, 5: false, 6: false });
    });

    it('carries showId and showTitle on a season-pack row', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        packSource(1, 'DOWNLOADING'),
      ]);

      const [download] = await service.downloads('user-1');

      expect(download.showId).toBe(9);
      expect(download.showTitle).toBe('Reacher');
      expect(download.seasonNumber).toBe(2);
    });

    it('makes one untagged qbittorrent call and one job query across many titles', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        filmSource(1, 7, 'QUEUED'),
        filmSource(2, 8, 'QUEUED'),
        packSource(3, 'QUEUED'),
      ]);

      await service.downloads('user-1');

      expect(qbittorrent.info).toHaveBeenCalledTimes(1);
      expect(qbittorrent.info).toHaveBeenCalledWith(undefined);
      expect(prisma.processJob.findMany).toHaveBeenCalledTimes(1);
    });

    it('returns rows with no live fields when the torrent client rejects', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        filmSource(1, 7, 'DOWNLOADING'),
      ]);
      qbittorrent.info.mockRejectedValue(new Error('down'));
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      const [download] = await service.downloads('user-1');

      expect(download.downloadSpeed).toBeUndefined();
      expect(download.downloadProgress).toBeUndefined();
    });

    it('counts three films with two active sources each as 3', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        filmSource(1, 1, 'DOWNLOADING'),
        filmSource(2, 1, 'QUEUED'),
        filmSource(3, 2, 'DOWNLOADING'),
        filmSource(4, 2, 'QUEUED'),
        filmSource(5, 3, 'DOWNLOADING'),
        filmSource(6, 3, 'QUEUED'),
      ]);

      expect(await service.activeDownloadCount('user-1')).toBe(3);
    });

    it('counts one show with an active pack and two active episodes as 1', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        packSource(1, 'DOWNLOADING'),
        episodeSource(2, 'QUEUED'),
        episodeSource(3, 'DOWNLOADING'),
      ]);

      expect(await service.activeDownloadCount('user-1')).toBe(1);
    });

    it('does not count a film whose only source is paused', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        filmSource(1, 7, 'PAUSED'),
      ]);

      expect(await service.activeDownloadCount('user-1')).toBe(0);
    });

    it('does not count titles whose sources are only COMPLETED or ERROR', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        filmSource(1, 7, 'SCANNED'),
        filmSource(2, 8, 'ERROR'),
      ]);
      prisma.processJob.findMany.mockResolvedValue([
        {
          status: 'COMPLETED',
          progress: 100,
          encodeSpeed: null,
          updatedAt: new Date(0),
          sourceFile: { mediaSourceId: 1 },
        },
      ]);

      expect(await service.activeDownloadCount('user-1')).toBe(0);
    });
  });

  describe('movieDownloads — job grouping', () => {
    // Spec 043, T003
    it('derives each source from only its own jobs, never a sibling source on the same title', async () => {
      prisma.movie.findFirst.mockResolvedValue({ id: 7, title: 'Dos Fuentes' });
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 1,
          kind: 'TORRENT_SEARCH',
          status: 'SCANNED',
          infoHash: 'hash-1',
          releaseTitle: null,
          movieId: 7,
          seasonId: null,
          episodeId: null,
          updatedAt: new Date(0),
        },
        {
          id: 2,
          kind: 'TORRENT_SEARCH',
          status: 'SCANNED',
          infoHash: 'hash-2',
          releaseTitle: null,
          movieId: 7,
          seasonId: null,
          episodeId: null,
          updatedAt: new Date(0),
        },
      ]);
      // Source 1's job is COMPLETED; source 2's job is still ENCODING.
      // Pooling them would make either row report the other's status.
      prisma.processJob.findMany.mockResolvedValue([
        {
          status: 'COMPLETED',
          progress: 100,
          sourceFile: { mediaSourceId: 1 },
        },
        { status: 'ENCODING', progress: 30, sourceFile: { mediaSourceId: 2 } },
      ]);
      qbittorrent.info.mockResolvedValue([]);

      const downloads = await service.movieDownloads(7, 'user-1');

      const first = downloads.find((d) => d.mediaSourceId === 1);
      const second = downloads.find((d) => d.mediaSourceId === 2);

      expect(first!.status).toBe('COMPLETED');
      expect(first!.encodeProgress).toBe(100);
      expect(second!.status).toBe('ENCODING');
      expect(second!.encodeProgress).toBe(30);
    });
  });

  // 053-downloads-panel-repair: this suite exists because an indexer-sourced
  // MediaSource.infoHash is stored uppercase while qBittorrent reports (and
  // is keyed here) lowercase — a raw `live.get(source.infoHash)` misses the
  // join silently: no error anywhere, the row just renders with
  // downloadProgress/downloadSpeed null and its last-written status, next to
  // a magnet-sourced row that joins fine. MariaDB's case-insensitive
  // collation hides this from every SQL check, which is why it has to be
  // pinned here, in-memory. Both movieDownloads and showDownloads are
  // covered — they are structural twins, and fixing one without the other
  // is the named risk in ../plan.md. Fault injection: revert liveFor's
  // `.toLowerCase()` (on either side) and both cases below start asserting
  // a null downloadProgress/downloadSpeed and the stale DB status.
  describe('movieDownloads/showDownloads — case-insensitive infoHash join (REQ-2/REQ-4)', () => {
    it("movieDownloads joins an uppercase-stored infoHash to qBittorrent's lowercase report", async () => {
      prisma.movie.findFirst.mockResolvedValue({ id: 7, title: 'Mayúscula' });
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 1,
          kind: 'TORRENT_SEARCH',
          status: 'QUEUED',
          infoHash: 'ABCDEF0123456789ABCDEF0123456789ABCDEF01',
          releaseTitle: null,
          movieId: 7,
          seasonId: null,
          episodeId: null,
        },
      ]);
      qbittorrent.info.mockResolvedValue([
        {
          hash: 'abcdef0123456789abcdef0123456789abcdef01',
          state: 'DOWNLOADING',
          rawState: 'downloading',
          progress: 0.42,
          dlspeed: 1234,
        },
      ]);

      const [download] = await service.movieDownloads(7, 'user-1');

      expect(download.downloadProgress).toBe(42);
      expect(download.downloadSpeed).toBe(1234);
      expect(download.status).toBe('DOWNLOADING');
    });

    it("showDownloads joins an uppercase-stored infoHash to qBittorrent's lowercase report", async () => {
      const show = {
        id: 9,
        title: 'Serie Mayúscula',
        users: [{ userId: 'user-1' }],
      };
      prisma.show.findFirst.mockResolvedValue(show);
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 2,
          kind: 'TORRENT_SEARCH',
          status: 'QUEUED',
          infoHash: 'FEDCBA9876543210FEDCBA9876543210FEDCBA98',
          releaseTitle: null,
          movieId: null,
          seasonId: null,
          episodeId: 55,
          episode: { episodeNumber: 3, season: { seasonNumber: 1, show } },
          season: null,
        },
      ]);
      qbittorrent.info.mockResolvedValue([
        {
          hash: 'fedcba9876543210fedcba9876543210fedcba98',
          state: 'DOWNLOADING',
          rawState: 'downloading',
          progress: 0.75,
          dlspeed: 5678,
        },
      ]);

      const [download] = await service.showDownloads(9, 'user-1');

      expect(download.downloadProgress).toBe(75);
      expect(download.downloadSpeed).toBe(5678);
      expect(download.status).toBe('DOWNLOADING');
    });
  });

  // 047-source-deletion: this suite exists because a wrong step order here
  // reports `true` while leaving real work behind — a torrent still
  // downloading in qBittorrent, an encode still running in the worker, or a
  // folder still on disk — with no error anywhere to say so (../plan.md §
  // Risks). Every case below is a fault-injection case: reordering the
  // steps in `downloadDelete` (per `api/plan.md` § Steps 6) makes at least
  // one of them fail.
  describe('downloadDelete — deletion orchestration', () => {
    function ownedTorrentSource(overrides: Record<string, unknown> = {}) {
      return {
        id: 1,
        kind: 'TORRENT_SEARCH',
        status: 'DOWNLOADING',
        infoHash: 'hash-1',
        releaseTitle: null,
        downloadPath: '/media/downloads/abc123',
        movieId: 7,
        seasonId: null,
        episodeId: null,
        movie: { id: 7, users: [{ userId: 'user-1' }] },
        episode: null,
        season: null,
        ...overrides,
      };
    }

    beforeEach(() => {
      prisma.movie.findUnique.mockResolvedValue({
        filePath: null,
        mediaSources: [],
        processJobs: [],
      });
    });

    it('accepts an upload with no infoHash instead of refusing it (REQ-1)', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(
        ownedTorrentSource({
          infoHash: null,
          downloadPath: null,
          kind: 'LOCAL_FILE',
        }),
      );

      const result = await service.downloadDelete(1, 'user-1');

      expect(result).toBe(true);
      expect(qbittorrent.remove).not.toHaveBeenCalled();
      expect(prisma.mediaSource.delete).toHaveBeenCalledWith({
        where: { id: 1 },
      });
    });

    it('calls the torrent client before any Prisma delete or any disk removal, and a rejection leaves everything untouched', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(ownedTorrentSource());
      prisma.processJob.findMany.mockResolvedValue([{ id: 101 }]);
      qbittorrent.remove.mockRejectedValue(
        new Error('qBittorrent unreachable'),
      );

      await expect(service.downloadDelete(1, 'user-1')).rejects.toThrow();

      expect(prisma.mediaSource.delete).not.toHaveBeenCalled();
      expect(rm).not.toHaveBeenCalled();
      expect(rmdir).not.toHaveBeenCalled();
      expect(encodeQueue.publishCancel).not.toHaveBeenCalled();
      expect(encodeQueue.removeEncode).not.toHaveBeenCalled();
      expect(queue.removeSourceReady).not.toHaveBeenCalled();
    });

    it('runs every step in order: torrent client, then queue withdrawal, then disk, then the row', async () => {
      const order: string[] = [];
      prisma.mediaSource.findUnique.mockResolvedValue(ownedTorrentSource());
      prisma.processJob.findMany.mockResolvedValue([{ id: 101 }]);
      qbittorrent.remove.mockImplementation(async () => {
        order.push('torrent-client');
      });
      encodeQueue.publishCancel.mockImplementation(async () => {
        order.push('publish-cancel');
      });
      encodeQueue.removeEncode.mockImplementation(async () => {
        order.push('remove-encode');
      });
      queue.removeSourceReady.mockImplementation(async () => {
        order.push('remove-source-ready');
      });
      (rm as jest.Mock).mockImplementation(async () => {
        order.push('rm');
      });
      prisma.mediaSource.delete.mockImplementation(async () => {
        order.push('db-delete');
        return {};
      });

      await service.downloadDelete(1, 'user-1');

      expect(order).toEqual([
        'torrent-client',
        'publish-cancel',
        'remove-encode',
        'remove-source-ready',
        'rm',
        'db-delete',
      ]);
    });

    it('cancels and withdraws exactly one entry per ProcessJob of this source, none belonging to another source', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(ownedTorrentSource());
      prisma.processJob.findMany.mockResolvedValue([
        { id: 101 },
        { id: 102 },
        { id: 103 },
      ]);

      await service.downloadDelete(1, 'user-1');

      expect(prisma.processJob.findMany).toHaveBeenCalledWith({
        where: { sourceFile: { mediaSourceId: 1 } },
        select: { id: true },
      });
      expect(encodeQueue.publishCancel).toHaveBeenCalledTimes(3);
      expect(encodeQueue.removeEncode).toHaveBeenCalledTimes(3);
      for (const id of [101, 102, 103]) {
        expect(encodeQueue.publishCancel).toHaveBeenCalledWith(id);
        expect(encodeQueue.removeEncode).toHaveBeenCalledWith(id);
      }
      expect(encodeQueue.publishCancel).not.toHaveBeenCalledWith(999);
      expect(encodeQueue.removeEncode).not.toHaveBeenCalledWith(999);
    });

    it('withdraws the process-ready entry exactly once', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(ownedTorrentSource());

      await service.downloadDelete(1, 'user-1');

      expect(queue.removeSourceReady).toHaveBeenCalledTimes(1);
      expect(queue.removeSourceReady).toHaveBeenCalledWith(1);
    });

    it('deletes nothing on disk for a downloadPath outside the downloads root, but still deletes the row (AC-10)', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(
        ownedTorrentSource({ downloadPath: '/etc' }),
      );
      mediaRoots.isInsideRoot.mockResolvedValue(false);

      const result = await service.downloadDelete(1, 'user-1');

      expect(result).toBe(true);
      expect(rm).not.toHaveBeenCalled();
      expect(rmdir).not.toHaveBeenCalled();
      expect(prisma.mediaSource.delete).toHaveBeenCalledWith({
        where: { id: 1 },
      });
    });
  });
  // 065-pipeline-error-resume: this suite exists because a resume that
  // enqueues without first withdrawing the retained BullMQ id is a silent
  // no-op (the job never runs again, nothing logs it), and one that flips a
  // row out of ERROR before the enqueue succeeds leaves it wedged in
  // WAITING/READY forever. Fault injection: swap removeEncode/addEncode and
  // the ordering cases fail; drop the restore in the catch and the
  // enqueue-failure cases fail.
  // This block exists because unwinding a whole title (067) fails silently in
  // three ways: a source shape missed when collecting a series' sources
  // (its torrent keeps seeding forever, invisible once the row is gone), a
  // dropped publishCancel (the worker keeps encoding into nothing), and a
  // torrent removal split per source (a rejection halfway leaves some
  // torrents gone and the title still listed). It also pins that a residue
  // failure on one source never stops the others.
  describe('unwindSourcesForTitle — title-scoped unwind', () => {
    const src = (id: number, infoHash: string | null, extra: object = {}) => ({
      id,
      infoHash,
      downloadPath: `/media/downloads/s${id}`,
      kind: 'TORRENT_SEARCH',
      movieId: null,
      seasonId: null,
      episodeId: null,
      ...extra,
    });

    it('sends every hash of a movie/season/episode-shaped set in ONE remove() call, then unwinds each source in order', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        src(1, 'aaa', { movieId: 9 }),
        src(2, 'bbb', { seasonId: 4 }),
        src(3, 'ccc', { episodeId: 5 }),
        src(4, null),
      ]);
      prisma.processJob.findMany.mockImplementation(
        async ({
          where,
        }: {
          where: { sourceFile: { mediaSourceId: number } };
        }) => (where.sourceFile.mediaSourceId === 2 ? [{ id: 20 }] : []),
      );

      await service.unwindSourcesForTitle({ showId: 3 });

      expect(qbittorrent.remove).toHaveBeenCalledTimes(1);
      expect(qbittorrent.remove).toHaveBeenCalledWith(
        ['aaa', 'bbb', 'ccc'],
        true,
      );
      expect(encodeQueue.publishCancel).toHaveBeenCalledWith(20);
      expect(encodeQueue.removeEncode).toHaveBeenCalledWith(20);
      expect(queue.removeSourceReady.mock.calls.map((c) => c[0])).toEqual([
        1, 2, 3, 4,
      ]);
      expect(
        prisma.mediaSource.delete.mock.calls.map((c) => c[0].where.id),
      ).toEqual([1, 2, 3, 4]);
      expect(rm).toHaveBeenCalledTimes(4);
      // The series query must reach both season packs and episode singles.
      const where = prisma.mediaSource.findMany.mock.calls[0][0].where;
      expect(JSON.stringify(where)).toContain('"season":{"showId":3}');
      expect(JSON.stringify(where)).toContain(
        '"episode":{"season":{"showId":3}}',
      );
    });

    it('leaves the database, disk and queues untouched when the torrent client rejects', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        src(1, 'aaa', { movieId: 9 }),
      ]);
      qbittorrent.remove.mockRejectedValue(new Error('down'));

      await expect(
        service.unwindSourcesForTitle({ movieId: 9 }),
      ).rejects.toBeDefined();

      expect(prisma.mediaSource.delete).not.toHaveBeenCalled();
      expect(rm).not.toHaveBeenCalled();
      expect(encodeQueue.publishCancel).not.toHaveBeenCalled();
      expect(queue.removeSourceReady).not.toHaveBeenCalled();
    });

    it('keeps unwinding the remaining sources when residue deletion throws on one', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        src(1, 'aaa', { movieId: 9 }),
        src(2, 'bbb', { movieId: 9 }),
      ]);
      (rm as jest.Mock).mockRejectedValueOnce(new Error('EACCES'));
      const spy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      await expect(
        service.unwindSourcesForTitle({ movieId: 9 }),
      ).resolves.toBeUndefined();

      spy.mockRestore();
      expect(prisma.mediaSource.delete).toHaveBeenCalledTimes(2);
      expect(rm).toHaveBeenCalledTimes(2);
    });

    it('does not call the torrent client for a title with only uploads', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        src(1, null, { movieId: 9, kind: 'LOCAL_FILE' }),
      ]);
      await service.unwindSourcesForTitle({ movieId: 9 });
      expect(qbittorrent.remove).not.toHaveBeenCalled();
      expect(prisma.mediaSource.delete).toHaveBeenCalledTimes(1);
    });
  });

  // This suite exists because the loser sweep this feature moves (Spec 091,
  // REQ-2) used to delete every sibling of the winner with no test of what
  // that sibling was — defensible before Spec 090, wrong once a replaced
  // source can be retired on purpose. A status-shaped filter
  // (`status !== 'SCANNED'`) would pass a one-loser case and still delete a
  // retired row or keep a SCANNED-but-failed sibling forever, both silent.
  describe('unwindLosingSiblings — REQ-2/REQ-3/REQ-4/REQ-5 loser sweep', () => {
    const sibling = (
      id: number,
      status: SourceStatus,
      infoHash: string | null,
      over: Record<string, unknown> = {},
    ) => ({
      id,
      status,
      infoHash,
      downloadPath: `/media/downloads/s${id}`,
      kind: 'TORRENT_SEARCH',
      movieId: 9,
      seasonId: null,
      episodeId: null,
      retiredAt: null,
      ...over,
    });
    const job = (id: number, mediaSourceId: number, status: string) => ({
      id,
      status,
      sourceFile: { mediaSourceId },
    });

    it('purges only the siblings that actually lost, recomputing the target once', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        sibling(11, 'PAUSED', 'paused-hash'),
        sibling(12, 'SCANNED', 'scan-error-hash'),
        sibling(13, 'SCANNED', 'delivered-hash'),
        sibling(14, 'SCANNED', 'retired-hash', {
          retiredAt: new Date('2026-10-01T00:00:00Z'),
        }),
      ]);
      prisma.processJob.findMany.mockResolvedValue([
        job(120, 12, 'ERROR'),
        job(130, 13, 'COMPLETED'),
        job(140, 14, 'COMPLETED'),
      ]);

      await service.unwindLosingSiblings({
        id: 10,
        movieId: 9,
        episodeId: null,
        seasonId: null,
      });

      expect(prisma.mediaSource.findMany).toHaveBeenCalledWith({
        where: { movieId: 9, id: { not: 10 } },
      });
      expect(qbittorrent.remove).toHaveBeenCalledTimes(1);
      expect(qbittorrent.remove).toHaveBeenCalledWith(
        ['paused-hash', 'scan-error-hash'],
        true,
      );
      expect(
        prisma.mediaSource.delete.mock.calls.map((c) => c[0].where.id).sort(),
      ).toEqual([11, 12]);
      expect(titleStatus.recomputeMovie).toHaveBeenCalledTimes(1);
      expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(9);
    });

    it('still deletes every loser row and its residue when the torrent client rejects', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([
        sibling(11, 'PAUSED', 'paused-hash'),
        sibling(12, 'PAUSED', 'paused-hash-2'),
      ]);
      qbittorrent.remove.mockRejectedValue(
        new Error('torrent container is down'),
      );
      const spy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      await service.unwindLosingSiblings({
        id: 10,
        movieId: 9,
        episodeId: null,
        seasonId: null,
      });

      spy.mockRestore();
      expect(
        prisma.mediaSource.delete.mock.calls.map((c) => c[0].where.id).sort(),
      ).toEqual([11, 12]);
      expect(rm).toHaveBeenCalledTimes(2);
      expect(titleStatus.recomputeMovie).toHaveBeenCalledTimes(1);
    });

    it('is a no-op when the winner has no target', async () => {
      await service.unwindLosingSiblings({
        id: 10,
        movieId: null,
        episodeId: null,
        seasonId: null,
      });

      expect(prisma.mediaSource.findMany).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });

    it('is a no-op (NFR-3) when no sibling remains', async () => {
      prisma.mediaSource.findMany.mockResolvedValue([]);

      await service.unwindLosingSiblings({
        id: 10,
        movieId: 9,
        episodeId: null,
        seasonId: null,
      });

      expect(qbittorrent.remove).not.toHaveBeenCalled();
      expect(prisma.mediaSource.delete).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });
  });

  describe('downloadStart on an ERROR source — resume', () => {
    const at = new Date('2026-09-19T10:00:00Z');
    const sourceRow = (over: Record<string, unknown> = {}) => ({
      id: 1,
      kind: 'TORRENT_SEARCH',
      status: 'SCANNED',
      infoHash: 'hash-1',
      releaseTitle: null,
      downloadPath: '/downloads/x',
      errorKey: null,
      errorParams: null,
      errorMessage: null,
      updatedAt: at,
      movieId: 7,
      seasonId: null,
      episodeId: null,
      movie: { id: 7, title: 'Film', users: [{ userId: 'user-1' }] },
      episode: null,
      season: null,
      ...over,
    });
    const jobRow = (id: number, over: Record<string, unknown> = {}) => ({
      id,
      status: 'ERROR',
      progress: 40,
      encodeSpeed: 1.2,
      errorKey: 'error.encode.unexpected',
      errorParams: '{"detail":"boom"}',
      errorMessage: 'boom',
      updatedAt: at,
      sourceFile: { mediaSourceId: 1 },
      ...over,
    });
    const jobWrites = () =>
      prisma.processJob.updateMany.mock.calls.map((c) => c[0]);

    beforeEach(() => {
      prisma.processJob.updateMany.mockResolvedValue({ count: 1 });
      prisma.movie.findUnique.mockResolvedValue({
        filePath: null,
        mediaSources: [],
        processJobs: [],
      });
    });

    it('withdraws each encode before re-adding it and ends QUEUED', async () => {
      const order: string[] = [];
      encodeQueue.removeEncode.mockImplementation(async (id: number) => {
        order.push(`remove:${id}`);
        return true;
      });
      encodeQueue.addEncode.mockImplementation(
        async ({ processJobId }: { processJobId: number }) => {
          order.push(`add:${processJobId}`);
        },
      );
      prisma.mediaSource.findUnique.mockResolvedValue(sourceRow());
      prisma.processJob.findMany.mockResolvedValue([jobRow(11), jobRow(12)]);

      await service.downloadStart(1, 'user-1');

      expect(order).toEqual(['remove:11', 'add:11', 'remove:12', 'add:12']);
      const writes = jobWrites();
      expect(writes[0].data).toMatchObject({
        status: 'WAITING',
        progress: 0,
        encodeSpeed: null,
        recoveryCount: 0,
        errorKey: null,
      });
      expect(writes[writes.length - 1]).toEqual({
        where: { id: { in: [11, 12] }, status: 'WAITING' },
        data: { status: 'QUEUED' },
      });
    });

    // Fault injection: map error.download.torrent_client_error back to the
    // SCAN stage in stageOf and this case enqueues a scan of a half-written
    // torrent instead of restarting it.
    it('restarts the torrent and clears a torrent-client error instead of scanning', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(
        sourceRow({
          status: 'ERROR',
          errorKey: 'error.download.torrent_client_error',
          errorParams: '{"state":"error"}',
          errorMessage: 'stopped',
        }),
      );
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      await service.downloadStart(1, 'user-1');

      expect(qbittorrent.start).toHaveBeenCalledWith('hash-1');
      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: {
          id: 1,
          status: 'ERROR',
          errorKey: 'error.download.torrent_client_error',
        },
        data: {
          status: 'QUEUED',
          errorKey: null,
          errorParams: null,
          errorMessage: null,
        },
      });
      expect(queue.addSourceReady).not.toHaveBeenCalled();
    });

    it('withdraws the scan entry before re-adding it', async () => {
      const order: string[] = [];
      queue.removeSourceReady.mockImplementation(
        async () => void order.push('remove'),
      );
      queue.addSourceReady.mockImplementation(
        async () => void order.push('add'),
      );
      // The first findUnique is the ERROR lookup downloadStart/resumeErroredSource
      // reads; resolveRace re-reads the row afterward, by which point the
      // guarded updateMany below has already flipped it to READY in the real
      // DB — a static mock would otherwise make resolveRace see a source
      // still ERROR and (correctly, per this feature's fix) refuse to treat it
      // as a winner, which is a mocking gap, not a behaviour this test means
      // to cover.
      prisma.mediaSource.findUnique
        .mockResolvedValueOnce(
          sourceRow({
            status: 'ERROR',
            errorKey: 'error.source.scan_no_video',
            errorMessage: 'none',
          }),
        )
        .mockResolvedValue(
          sourceRow({ status: 'READY', errorKey: null, errorMessage: null }),
        );
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      await service.downloadStart(1, 'user-1');

      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: { id: 1, status: 'ERROR' },
        data: { status: 'READY' },
      });
      expect(order).toEqual(['remove', 'add']);
    });

    // Spec 116, REQ-1 REQ-2
    it('recomputes the season before re-enqueueing the scan, and not again afterwards', async () => {
      const order: string[] = [];
      queue.removeSourceReady.mockImplementation(
        async () => void order.push('remove'),
      );
      queue.addSourceReady.mockImplementation(
        async () => void order.push('add'),
      );
      titleStatus.recomputeSeason.mockImplementation(
        async () => void order.push('recompute'),
      );
      const seasonSource = (over: Record<string, unknown>) =>
        sourceRow({
          kind: 'LOCAL_FOLDER',
          infoHash: null,
          movieId: null,
          movie: null,
          seasonId: 42,
          season: {
            seasonNumber: 2,
            show: { id: 3, title: 'Show', users: [{ userId: 'user-1' }] },
          },
          ...over,
        });
      prisma.mediaSource.findUnique
        .mockResolvedValueOnce(
          seasonSource({
            status: 'ERROR',
            errorKey: 'error.source.scan_failed',
            errorMessage: 'boom',
          }),
        )
        .mockResolvedValue(
          seasonSource({ status: 'READY', errorKey: null, errorMessage: null }),
        );
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      await service.downloadStart(1, 'user-1');

      expect(titleStatus.recomputeSeason).toHaveBeenCalledWith(42);
      expect(order).toEqual(['remove', 'recompute', 'add']);
    });

    it('restores the jobs to ERROR with their original error when the encode enqueue fails', async () => {
      encodeQueue.addEncode.mockRejectedValue(new Error('redis down'));
      prisma.mediaSource.findUnique.mockResolvedValue(sourceRow());
      prisma.processJob.findMany.mockResolvedValue([jobRow(11)]);

      await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
        response: { i18n: { key: 'error.download.retry_enqueue_failed' } },
      });

      expect(jobWrites()).toContainEqual({
        where: { id: 11, status: 'WAITING' },
        data: {
          status: 'ERROR',
          errorKey: 'error.encode.unexpected',
          errorParams: '{"detail":"boom"}',
          errorMessage: 'boom',
        },
      });
      expect(jobWrites()).not.toContainEqual(
        expect.objectContaining({ data: { status: 'QUEUED' } }),
      );
    });

    it('restores the source to ERROR when the scan enqueue fails', async () => {
      queue.addSourceReady.mockRejectedValue(new Error('redis down'));
      // Same mocking gap as the previous case: resolveRace's own re-read must
      // see the row the guarded updateMany below already flipped to READY.
      prisma.mediaSource.findUnique
        .mockResolvedValueOnce(
          sourceRow({
            status: 'ERROR',
            errorKey: 'error.source.scan_no_video',
            errorMessage: 'none',
          }),
        )
        .mockResolvedValue(
          sourceRow({ status: 'READY', errorKey: null, errorMessage: null }),
        );
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
        response: { i18n: { key: 'error.download.retry_enqueue_failed' } },
      });

      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: { id: 1, status: 'READY' },
        data: { status: 'ERROR' },
      });
    });

    it('enqueues nothing when the guarded write matched no row', async () => {
      prisma.processJob.updateMany.mockResolvedValue({ count: 0 });
      prisma.mediaSource.findUnique.mockResolvedValue(sourceRow());
      prisma.processJob.findMany.mockResolvedValue([jobRow(11)]);

      await service.downloadStart(1, 'user-1');

      expect(encodeQueue.removeEncode).not.toHaveBeenCalled();
      expect(encodeQueue.addEncode).not.toHaveBeenCalled();
    });

    it.each([
      ['error.source.replaced', 'error.download.retry_replaced', 409],
      [
        'error.source.no_download_path',
        'error.download.retry_unavailable',
        400,
      ],
    ])(
      'refuses a %s source with %s before any write',
      async (errorKey, expected, status) => {
        prisma.mediaSource.findUnique.mockResolvedValue(
          sourceRow({ status: 'ERROR', errorKey, errorMessage: 'x' }),
        );

        await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
          response: { i18n: { key: expected } },
          status,
        });

        expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
        expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
        expect(qbittorrent.start).not.toHaveBeenCalled();
      },
    );

    it('refuses with retry_superseded when a sibling already won, before any write', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(
        sourceRow({
          status: 'ERROR',
          errorKey: 'error.source.scan_no_video',
          errorMessage: 'none',
        }),
      );
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 2, status: 'READY', movieId: 7, seasonId: null, episodeId: null },
      ]);

      await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
        response: { i18n: { key: 'error.download.retry_superseded' } },
        status: 409,
      });

      expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
    });

    // siblingsOf's select used to omit retiredAt and siblingsIn never mapped
    // it, so every ResumeSibling built here carried retiredAt: undefined —
    // deriveResume's `?? null` then made a retired sibling read as a live
    // race winner and wrongly refused the retry.
    it('does not refuse retry_superseded against a sibling that is merely retired', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(
        sourceRow({ status: 'SCANNED', errorKey: null, errorMessage: null }),
      );
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 2,
          status: 'SCANNED',
          movieId: 7,
          seasonId: null,
          episodeId: null,
          retiredAt: at,
        },
      ]);
      prisma.processJob.findMany.mockImplementation(
        async ({
          where,
        }: {
          where: { sourceFile: { mediaSourceId: { in: number[] } } };
        }) => {
          const ids = where.sourceFile.mediaSourceId.in;
          if (ids.includes(1)) return [jobRow(11)];
          if (ids.includes(2)) {
            return [
              {
                id: 21,
                status: 'COMPLETED',
                progress: 100,
                encodeSpeed: null,
                errorKey: null,
                errorParams: null,
                errorMessage: null,
                updatedAt: at,
                sourceFile: { mediaSourceId: 2 },
              },
            ];
          }
          return [];
        },
      );

      await service.downloadStart(1, 'user-1');

      expect(encodeQueue.addEncode).toHaveBeenCalled();
    });

    it('still refuses a non-ERROR upload with not_a_torrent', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(
        sourceRow({ kind: 'LOCAL_FILE', infoHash: null, status: 'READY' }),
      );

      await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
        response: { i18n: { key: 'error.download.not_a_torrent' } },
      });
      expect(qbittorrent.start).not.toHaveBeenCalled();
    });

    // Spec 090, REQ-5
    it('refuses a retired source with retry_replaced, before touching the torrent client', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(
        sourceRow({
          status: 'SCANNED',
          retiredAt: new Date('2026-10-09T00:00:00Z'),
        }),
      );

      await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
        response: { i18n: { key: 'error.download.retry_replaced' } },
        status: 409,
      });

      expect(qbittorrent.start).not.toHaveBeenCalled();
      expect(qbittorrent.info).not.toHaveBeenCalled();
      expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
      expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
    });
  });

  // Spec 087, REQ-2 REQ-3 REQ-9: this suite exists because a force-replacement that fails to tell
  // a delivered sibling from one still working either reintroduces the stall described in
  // spec.md's § Context & Goal (a target never offered the warning, so the pipeline never
  // demotes the stale source and the replacement sits DOWNLOADING forever) or kills a sibling
  // download in flight with no error anywhere, the collateral-damage regression this feature forbids.
  describe('hasDeliveredSource / demoteDeliveredSources', () => {
    const jobRow = (
      id: number,
      mediaSourceId: number,
      status: string,
      over: Record<string, unknown> = {},
    ) => ({
      id,
      status,
      progress: 100,
      encodeSpeed: null,
      errorKey: null,
      errorParams: null,
      errorMessage: null,
      updatedAt: new Date('2026-10-01T00:00:00Z'),
      sourceFile: { mediaSourceId },
      ...over,
    });

    describe('hasDeliveredSource', () => {
      it('is false when the target holds no SCANNED source', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([]);

        await expect(service.hasDeliveredSource({ movieId: 7 })).resolves.toBe(
          false,
        );
        expect(prisma.processJob.findMany).not.toHaveBeenCalled();
      });

      it('is true when a SCANNED source has a COMPLETED job and none active', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([{ id: 1 }]);
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 1, 'COMPLETED'),
        ]);

        await expect(
          service.hasDeliveredSource({ episodeId: 5 }),
        ).resolves.toBe(true);
        expect(prisma.mediaSource.findMany).toHaveBeenCalledWith({
          where: { episodeId: 5, status: 'SCANNED', retiredAt: null },
          select: { id: true },
        });
      });

      it('is false when the SCANNED source still has an ENCODING job — a download in flight is not a delivery', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([{ id: 1 }]);
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 1, 'ENCODING'),
        ]);

        await expect(service.hasDeliveredSource({ seasonId: 3 })).resolves.toBe(
          false,
        );
      });
    });

    describe('demoteDeliveredSources', () => {
      it('demotes only the delivered source, closing none of its jobs since none are active', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([{ id: 1 }]);
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 1, 'COMPLETED'),
        ]);
        prisma.processJob.updateMany.mockResolvedValue({ count: 0 });

        await expect(
          service.demoteDeliveredSources({ movieId: 7 }, 'force-replace'),
        ).resolves.toBe(1);

        expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
          where: { id: { in: [1] } },
          data: { retiredAt: expect.any(Date) },
        });
        expect(prisma.processJob.updateMany).toHaveBeenCalledWith({
          where: {
            sourceFile: { mediaSourceId: { in: [1] } },
            status: { in: ['WAITING', 'QUEUED', 'ENCODING', 'STOPPED'] },
          },
          data: expect.objectContaining({
            status: 'ERROR',
            errorKey: 'error.source.replaced',
          }),
        });
      });

      // Spec 090, REQ-1
      it('retires the delivered source (retiredAt set) and writes no status or error field', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([{ id: 1 }]);
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 1, 'COMPLETED'),
        ]);
        prisma.processJob.updateMany.mockResolvedValue({ count: 0 });

        await expect(
          service.demoteDeliveredSources({ movieId: 7 }, 'force-replace'),
        ).resolves.toBe(1);

        expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
          where: { id: { in: [1] } },
          data: { retiredAt: expect.any(Date) },
        });
        const writtenData = prisma.mediaSource.updateMany.mock.calls[0][0].data;
        expect(writtenData.status).toBeUndefined();
        expect(writtenData.errorKey).toBeUndefined();
        expect(writtenData.errorMessage).toBeUndefined();
        expect(writtenData.errorParams).toBeUndefined();
      });

      it('does not demote a SCANNED sibling whose encode is still active, and writes nothing', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([{ id: 1 }]);
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 1, 'ENCODING'),
        ]);

        await expect(
          service.demoteDeliveredSources({ movieId: 7 }, 'force-replace'),
        ).resolves.toBe(0);

        expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
        expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
      });

      it('leaves a non-SCANNED sibling (e.g. DOWNLOADING at 50%) untouched — it is never selected at all', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([]);

        await expect(
          service.demoteDeliveredSources({ episodeId: 5 }, 'force-replace'),
        ).resolves.toBe(0);

        expect(prisma.mediaSource.findMany).toHaveBeenCalledWith({
          where: { episodeId: 5, status: 'SCANNED', retiredAt: null },
          select: { id: true },
        });
        expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
      });

      it('writes no Movie/Episode/Season column — only MediaSource and ProcessJob', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([{ id: 1 }]);
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 1, 'COMPLETED'),
        ]);

        await service.demoteDeliveredSources({ movieId: 7 }, 'force-replace');

        expect(prisma.movie.update).not.toHaveBeenCalled();
        expect(prisma.episode.update).not.toHaveBeenCalled();
      });
    });
  });

  // Spec 087, REQ-5 REQ-6: this suite exists because the arbiter used to
  // answer a superseded source with a log line and nothing else — the
  // source never left its pre-arbitration status, so a film whose
  // replacement reached 100% while a sibling had already won sat frozen in
  // DOWNLOADING with no error anywhere (spec.md § Context & Goal). It also
  // guards the one regression this feature must not introduce: a WON
  // outcome must still pause its in-flight losers exactly as 022 specifies.
  describe('resolveRace — outcome typing and the superseded write (REQ-5/REQ-6)', () => {
    it('comes back SUPERSEDED, writes ERROR/error.source.superseded and stops the torrent for its own hash', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 9,
        status: 'DOWNLOADING',
        infoHash: 'superseded-hash',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 1, status: 'SCANNED', infoHash: 'winner-hash' },
      ]);
      prisma.processJob.findMany.mockResolvedValue([
        {
          id: 20,
          status: 'COMPLETED',
          progress: 100,
          encodeSpeed: null,
          errorKey: null,
          errorParams: null,
          errorMessage: null,
          updatedAt: new Date(),
          sourceFile: { mediaSourceId: 1 },
        },
      ]);

      const result = await service.resolveRace(9);

      expect(result).toEqual({
        outcome: 'SUPERSEDED',
        message: expect.stringContaining('ignorado'),
      });
      expect(qbittorrent.stop).toHaveBeenCalledWith('superseded-hash');
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 9 },
        data: {
          status: 'ERROR',
          errorKey: 'error.source.superseded',
          errorMessage: expect.any(String),
          errorParams: null,
        },
      });
    });

    it('still comes back SUPERSEDED and records the loss when qbittorrent.stop throws', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 9,
        status: 'DOWNLOADING',
        infoHash: 'superseded-hash',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 1, status: 'READY', infoHash: 'winner-hash' },
      ]);
      qbittorrent.stop.mockRejectedValueOnce(
        new Error('qBittorrent unreachable'),
      );
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(service.resolveRace(9)).resolves.toEqual({
        outcome: 'SUPERSEDED',
        message: expect.any(String),
      });
      expect(prisma.mediaSource.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 9 },
          data: expect.objectContaining({ status: 'ERROR' }),
        }),
      );
    });

    it('records a superseded source with no infoHash as a loss without calling stop', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 9,
        status: 'DOWNLOADING',
        infoHash: null,
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 1, status: 'READY', infoHash: 'winner-hash' },
      ]);

      const result = await service.resolveRace(9);

      expect(result.outcome).toBe('SUPERSEDED');
      expect(qbittorrent.stop).not.toHaveBeenCalled();
      expect(prisma.mediaSource.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 9 },
          data: expect.objectContaining({ status: 'ERROR' }),
        }),
      );
    });

    it('a WON outcome still pauses every in-flight loser, unaffected by the SUPERSEDED branch', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        status: 'DOWNLOADING',
        infoHash: 'winner-hash',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        { id: 2, status: 'DOWNLOADING', infoHash: 'loser-hash' },
      ]);

      const result = await service.resolveRace(1);

      expect(result.outcome).toBe('WON');
      expect(qbittorrent.stop).toHaveBeenCalledWith('loser-hash');
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: { status: 'PAUSED' },
      });
      // The winner itself is never written by resolveRace.
      expect(prisma.mediaSource.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 1 } }),
      );
    });

    // Spec 090, REQ-3
    it('a retired delivered sibling never blocks the new source from winning its race', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        status: 'DOWNLOADING',
        infoHash: 'winner-hash',
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 2,
          status: 'SCANNED',
          infoHash: 'retired-hash',
          retiredAt: new Date(),
        },
      ]);
      prisma.processJob.findMany.mockResolvedValue([
        {
          id: 21,
          status: 'COMPLETED',
          progress: 100,
          encodeSpeed: null,
          errorKey: null,
          errorParams: null,
          errorMessage: null,
          updatedAt: new Date(),
          sourceFile: { mediaSourceId: 2 },
        },
      ]);

      const result = await service.resolveRace(1);

      expect(result.outcome).toBe('WON');
      expect(qbittorrent.stop).not.toHaveBeenCalledWith('winner-hash');
      expect(prisma.mediaSource.update).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 1 },
          data: expect.objectContaining({
            status: 'ERROR',
            errorKey: 'error.source.superseded',
          }),
        }),
      );
    });
  });

  // Spec 089, REQ-7 REQ-8 NFR-1 NFR-4: this suite exists because a live
  // read's write-back has two ways to fail with no error anywhere — writing
  // only the row the caller happened to ask about (the plausible wrong
  // implementation: fifty downloads, one stopped, one promoted from queued
  // to downloading in the same info() call, and the promoted row's stored
  // status silently stays stale), and writing over a terminal source whose
  // torrent is still present in the client (a SCANNED source with its
  // episodes encoding would be demoted to READY, corrupting isRaceWinner's
  // "READY is an unconditional winner" rule). The third case pins the other
  // failure mode: an unreachable torrent client must write nothing, not
  // "every source is gone".
  describe('live-read write-back', () => {
    const liveRow = (hash: string, state: string, rawState: string) => ({
      hash,
      state,
      rawState,
      progress: 0.5,
      dlspeed: 100,
    });

    beforeEach(() => {
      prisma.movie.findFirst.mockResolvedValue({
        id: 7,
        title: 'Cincuenta Descargas',
      });
    });

    it('persists every row the live read returned, not only the one the caller asked about (AC-7)', async () => {
      // Three sources share one title: one DOWNLOADING (about to be
      // stopped by the caller elsewhere), and — in the very same info()
      // call — a second one qBittorrent has just promoted out of its
      // queue, plus a third still waiting. Only movieDownloads' tag-scoped
      // read is exercised here; the point is that all three rows land in
      // the DB from the one call, not just whichever the test's main
      // assertion is about.
      prisma.mediaSource.findMany
        .mockResolvedValueOnce([
          {
            id: 1,
            kind: 'TORRENT_SEARCH',
            status: 'DOWNLOADING',
            infoHash: 'hash-1',
            releaseTitle: null,
            movieId: 7,
            seasonId: null,
            episodeId: null,
            updatedAt: new Date(0),
          },
          {
            id: 2,
            kind: 'TORRENT_SEARCH',
            status: 'QUEUED',
            infoHash: 'hash-2',
            releaseTitle: null,
            movieId: 7,
            seasonId: null,
            episodeId: null,
            updatedAt: new Date(0),
          },
          {
            id: 3,
            kind: 'TORRENT_SEARCH',
            status: 'QUEUED',
            infoHash: 'hash-3',
            releaseTitle: null,
            movieId: 7,
            seasonId: null,
            episodeId: null,
            updatedAt: new Date(0),
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 1,
            infoHash: 'hash-1',
            status: 'DOWNLOADING',
            movieId: 7,
            episodeId: null,
            seasonId: null,
          },
          {
            id: 2,
            infoHash: 'hash-2',
            status: 'QUEUED',
            movieId: 7,
            episodeId: null,
            seasonId: null,
          },
          {
            id: 3,
            infoHash: 'hash-3',
            status: 'QUEUED',
            movieId: 7,
            episodeId: null,
            seasonId: null,
          },
        ]);
      qbittorrent.info.mockResolvedValue([
        liveRow('hash-1', 'DOWNLOADING', 'downloading'),
        liveRow('hash-2', 'DOWNLOADING', 'downloading'), // just promoted out of the queue
        liveRow('hash-3', 'QUEUED', 'queuedDL'), // still waiting, unchanged
      ]);
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      await service.movieDownloads(7, 'user-1');

      // The caller's own target (source 1) is untouched — already DOWNLOADING.
      // Source 2, promoted QUEUED -> DOWNLOADING, must be written even though
      // nobody asked about it directly.
      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: {
          id: 2,
          status: { in: ['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED'] },
        },
        data: { status: 'DOWNLOADING' },
      });
      // Source 3's live state matches its stored status already — skipped,
      // not re-written.
      expect(prisma.mediaSource.updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 3 }) }),
      );
      expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(7);
    });

    it('never demotes a SCANNED source whose torrent is still seeding (AC-4)', async () => {
      prisma.mediaSource.findMany
        .mockResolvedValueOnce([
          {
            id: 1,
            kind: 'TORRENT_SEARCH',
            status: 'SCANNED',
            infoHash: 'hash-1',
            releaseTitle: null,
            movieId: 7,
            seasonId: null,
            episodeId: null,
            updatedAt: new Date(0),
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 1,
            infoHash: 'hash-1',
            status: 'SCANNED',
            movieId: 7,
            episodeId: null,
            seasonId: null,
          },
        ]);
      // uploading -> READY per mapTorrentState's COMPLETED_STATES.
      qbittorrent.info.mockResolvedValue([
        liveRow('hash-1', 'READY', 'uploading'),
      ]);

      await service.movieDownloads(7, 'user-1');

      // The attempted write is guarded to the non-terminal statuses, which
      // excludes SCANNED by construction — matched here by the mock's
      // default { count: 0 }, i.e. no row actually changed — so no
      // recompute follows. If the guard were ever bypassed (a bare
      // `update` instead of this guarded `updateMany`), this is the call
      // that would demote the source straight to READY.
      const call = prisma.mediaSource.updateMany.mock.calls.find(
        (c) => c[0].where.id === 1,
      );
      expect(call?.[0].where.status.in).not.toContain('SCANNED');
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });

    const sourceList = (status: string) => [
      {
        id: 1,
        kind: 'TORRENT_SEARCH',
        status,
        infoHash: 'hash-1',
        releaseTitle: null,
        movieId: 7,
        seasonId: null,
        episodeId: null,
        updatedAt: new Date(0),
      },
    ];
    const writeBackRow = (status: string, errorKey: string | null) => [
      {
        id: 1,
        infoHash: 'hash-1',
        status,
        errorKey,
        movieId: 7,
        episodeId: null,
        seasonId: null,
      },
    ];

    // Fault injection: write a live ERROR through writeStatusIfNonTerminal
    // (status only) and the row loses the one marker that lets it recover —
    // Play then reads it as a failed scan.
    it('records a torrent-client error with its key and the raw state', async () => {
      prisma.mediaSource.findMany
        .mockResolvedValueOnce(sourceList('DOWNLOADING'))
        .mockResolvedValueOnce(writeBackRow('DOWNLOADING', null));
      qbittorrent.info.mockResolvedValue([liveRow('hash-1', 'ERROR', 'error')]);
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      await service.movieDownloads(7, 'user-1');

      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: {
          id: 1,
          status: { in: ['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED'] },
        },
        data: {
          status: 'ERROR',
          errorKey: 'error.download.torrent_client_error',
          errorParams: '{"state":"error"}',
          errorMessage: expect.stringContaining('(error)'),
        },
      });
    });

    // Fault injection: drop the errorKey condition and this case starts
    // writing DOWNLOADING over a superseded source; drop the recovery branch
    // and the first case leaves a downloading torrent reading ERROR forever.
    it('clears a torrent-client error once the torrent is downloading again', async () => {
      prisma.mediaSource.findMany
        .mockResolvedValueOnce(sourceList('ERROR'))
        .mockResolvedValueOnce(
          writeBackRow('ERROR', 'error.download.torrent_client_error'),
        );
      qbittorrent.info.mockResolvedValue([
        liveRow('hash-1', 'DOWNLOADING', 'downloading'),
      ]);
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      await service.movieDownloads(7, 'user-1');

      expect(prisma.mediaSource.updateMany).toHaveBeenCalledWith({
        where: {
          id: 1,
          status: 'ERROR',
          errorKey: 'error.download.torrent_client_error',
        },
        data: {
          status: 'DOWNLOADING',
          errorKey: null,
          errorParams: null,
          errorMessage: null,
        },
      });
      expect(titleStatus.recomputeMovie).toHaveBeenCalledWith(7);
    });

    it.each(['error.source.superseded', 'error.source.replaced', null])(
      'never lifts a %s ERROR source on a live reading',
      async (errorKey) => {
        prisma.mediaSource.findMany
          .mockResolvedValueOnce(sourceList('ERROR'))
          .mockResolvedValueOnce(writeBackRow('ERROR', errorKey));
        qbittorrent.info.mockResolvedValue([
          liveRow('hash-1', 'DOWNLOADING', 'downloading'),
        ]);

        await service.movieDownloads(7, 'user-1');

        expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
        expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
      },
    );

    it('hands a torrent that recovered and finished to the completion path', async () => {
      prisma.mediaSource.findMany
        .mockResolvedValueOnce(sourceList('ERROR'))
        .mockResolvedValueOnce(
          writeBackRow('ERROR', 'error.download.torrent_client_error'),
        )
        .mockResolvedValue([]);
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        infoHash: 'hash-1',
        status: 'DOWNLOADING',
        errorKey: null,
        downloadPath: '/media/downloads/abc123',
        movieId: 7,
        episodeId: null,
        seasonId: null,
        movie: { id: 7 },
        episode: null,
      });
      qbittorrent.info.mockResolvedValue([
        liveRow('hash-1', 'READY', 'stalledUP'),
      ]);
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });

      await service.movieDownloads(7, 'user-1');

      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { status: 'READY' },
      });
      expect(queue.addSourceReady).toHaveBeenCalledWith({ mediaSourceId: 1 });
    });

    it('writes nothing when the torrent client is unreachable (AC-5)', async () => {
      prisma.mediaSource.findMany.mockResolvedValueOnce([
        {
          id: 1,
          kind: 'TORRENT_SEARCH',
          status: 'DOWNLOADING',
          infoHash: 'hash-1',
          releaseTitle: null,
          movieId: 7,
          seasonId: null,
          episodeId: null,
          updatedAt: new Date(0),
        },
      ]);
      qbittorrent.info.mockRejectedValue(new Error('connection refused'));
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      await service.movieDownloads(7, 'user-1');

      expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });
  });
  // Spec 095: a multi-file source is one MediaSource with many jobs, and the
  // failure classes below are silent: a retry that re-queues every failed
  // sibling instead of the named one, an enqueue that BullMQ silently
  // ignored (the job id still exists) leaving the row QUEUED forever, a
  // discard deleting a file outside the downloads root, and a discard that
  // finishes the source without ever removing the torrent or its folder.
  describe('Download.jobs — order and label (Spec 095, REQ-4 REQ-5)', () => {
    it('lists episode jobs by season then episode number, labelled S01E02 · title, with a film job labelled by its title', async () => {
      const at = new Date('2026-10-17T10:00:00Z');
      prisma.movie.findFirst.mockResolvedValue({ id: 7, title: 'Film' });
      prisma.mediaSource.findMany.mockResolvedValue([
        {
          id: 1,
          kind: 'TORRENT_SEARCH',
          status: 'SCANNED',
          infoHash: null,
          releaseTitle: null,
          movieId: 7,
          seasonId: null,
          episodeId: null,
          updatedAt: at,
        },
      ]);
      const ep = (
        id: number,
        season: number,
        episode: number,
        title: string | null,
      ) => ({
        id,
        status: 'ENCODING',
        progress: 10,
        encodeSpeed: 1.5,
        errorKey: null,
        errorParams: null,
        errorMessage: null,
        updatedAt: at,
        sourceFile: {
          mediaSourceId: 1,
          episode: {
            id: id * 10,
            episodeNumber: episode,
            title,
            season: { seasonNumber: season },
          },
          movie: null,
        },
      });
      prisma.processJob.findMany.mockResolvedValue([
        ep(3, 1, 10, 'Ten'),
        ep(1, 1, 2, 'Two'),
        ep(2, 1, 1, null),
        {
          id: 4,
          status: 'WAITING',
          progress: 0,
          encodeSpeed: 9,
          errorKey: null,
          errorParams: null,
          errorMessage: null,
          updatedAt: at,
          sourceFile: {
            mediaSourceId: 1,
            episode: null,
            movie: { title: 'Film' },
          },
        },
      ]);

      const [download] = await service.movieDownloads(7, 'user-1');

      expect(download.jobs.map((j) => j.label)).toEqual([
        'S01E01 · ',
        'S01E02 · Two',
        'S01E10 · Ten',
        'Film',
      ]);
      expect(download.jobs.map((j) => j.processJobId)).toEqual([2, 1, 3, 4]);
      expect(download.jobs[1]).toMatchObject({
        episodeId: 10,
        seasonNumber: 1,
        episodeNumber: 2,
        status: 'ENCODING',
        encodeSpeed: 1.5,
      });
      expect(download.jobs[3]).toMatchObject({
        status: 'QUEUED',
        encodeSpeed: undefined,
      });
    });
  });

  describe('encodeJobStart / encodeJobDiscard (Spec 095, REQ-11 REQ-12 REQ-16 REQ-18)', () => {
    const at = new Date('2026-10-17T10:00:00Z');
    const sourceRow = (over: Record<string, unknown> = {}) => ({
      id: 1,
      kind: 'TORRENT_SEARCH',
      status: 'SCANNED',
      infoHash: 'hash-1',
      releaseTitle: null,
      downloadPath: '/media/downloads/pack',
      hasUnmatchedFiles: false,
      errorKey: null,
      errorParams: null,
      errorMessage: null,
      updatedAt: at,
      movieId: null,
      seasonId: 30,
      episodeId: null,
      retiredAt: null,
      movie: null,
      episode: null,
      season: {
        id: 30,
        seasonNumber: 1,
        show: { id: 9, title: 'Show', users: [{ userId: 'user-1' }] },
      },
      ...over,
    });
    const jobRow = (
      id: number,
      status: string,
      over: Record<string, unknown> = {},
    ) => ({
      id,
      status,
      progress: 40,
      encodeSpeed: null,
      errorKey: status === 'ERROR' ? 'error.encode.unexpected' : null,
      errorParams: status === 'ERROR' ? '{"detail":"boom"}' : null,
      errorMessage: status === 'ERROR' ? 'boom' : null,
      updatedAt: at,
      sourceFile: { mediaSourceId: 1, episode: null, movie: null },
      ...over,
    });
    const writes = () =>
      prisma.processJob.updateMany.mock.calls.map((c) => c[0]);

    beforeEach(() => {
      prisma.processJob.findUnique.mockResolvedValue({
        sourceFile: {
          mediaSourceId: 1,
          filePath: '/media/downloads/pack/e2.mkv',
        },
      });
      prisma.mediaSource.findUnique.mockResolvedValue(sourceRow());
      prisma.processJob.updateMany.mockResolvedValue({ count: 1 });
    });

    describe('gates', () => {
      it.each([['encodeJobStart'], ['encodeJobDiscard']] as const)(
        '%s answers process-job not_found, never source.not_found, for a source the caller does not own',
        async (method) => {
          prisma.mediaSource.findUnique.mockResolvedValue(
            sourceRow({
              season: {
                id: 30,
                seasonNumber: 1,
                show: { id: 9, title: 'Show', users: [] },
              },
            }),
          );
          prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'ERROR')]);

          await expect(service[method](11, 'user-1')).rejects.toMatchObject({
            response: { i18n: { key: 'error.processJob.not_found' } },
          });
          expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
        },
      );

      it.each([['encodeJobStart'], ['encodeJobDiscard']] as const)(
        '%s answers not_found for a missing job',
        async (method) => {
          prisma.processJob.findUnique.mockResolvedValue(null);
          await expect(service[method](11, 'user-1')).rejects.toMatchObject({
            response: { i18n: { key: 'error.processJob.not_found' } },
          });
        },
      );

      it.each([['encodeJobStart'], ['encodeJobDiscard']] as const)(
        '%s answers retry_replaced for a retired source before any write',
        async (method) => {
          prisma.mediaSource.findUnique.mockResolvedValue(
            sourceRow({ retiredAt: at }),
          );
          prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'ERROR')]);
          await expect(service[method](11, 'user-1')).rejects.toMatchObject({
            response: { i18n: { key: 'error.download.retry_replaced' } },
          });
          expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
        },
      );

      it.each([['encodeJobStart'], ['encodeJobDiscard']] as const)(
        '%s answers retry_superseded when a sibling already won',
        async (method) => {
          prisma.mediaSource.findMany.mockResolvedValue([
            {
              id: 2,
              status: 'READY',
              movieId: null,
              seasonId: 30,
              episodeId: null,
              retiredAt: null,
            },
          ]);
          prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'ERROR')]);
          await expect(service[method](11, 'user-1')).rejects.toMatchObject({
            response: { i18n: { key: 'error.download.retry_superseded' } },
          });
          expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
        },
      );
    });

    describe('encodeJobStart', () => {
      beforeEach(() => {
        prisma.processJob.findUnique.mockResolvedValue({
          sourceFile: { mediaSourceId: 1, filePath: '/x' },
        });
      });

      // Fault injection: pass `jobs` instead of `[job]` to resumeEncodeStage
      // and episode 12 is silently re-queued too.
      it('retries only the named job and leaves a sibling ERROR job ERROR', async () => {
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'ERROR'),
          jobRow(12, 'ERROR'),
        ]);

        await service.encodeJobStart(11, 'user-1');

        expect(encodeQueue.addEncode).toHaveBeenCalledTimes(1);
        expect(encodeQueue.addEncode).toHaveBeenCalledWith({
          processJobId: 11,
        });
        expect(writes()).not.toContainEqual(
          expect.objectContaining({
            where: expect.objectContaining({ id: 12 }),
          }),
        );
        expect(titleStatus.recomputeSeason).toHaveBeenCalledWith(30);
      });

      // Fault injection: drop the isEncodePending check and the row stays
      // QUEUED with nothing in BullMQ, no error anywhere.
      it('rolls back to ERROR with the original error fields when the enqueue does not land', async () => {
        encodeQueue.isEncodePending.mockResolvedValue(false);
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'ERROR')]);

        await expect(
          service.encodeJobStart(11, 'user-1'),
        ).rejects.toMatchObject({
          response: { i18n: { key: 'error.download.retry_enqueue_failed' } },
        });

        expect(writes()).toContainEqual({
          where: { id: 11, status: 'WAITING' },
          data: {
            status: 'ERROR',
            errorKey: 'error.encode.unexpected',
            errorParams: '{"detail":"boom"}',
            errorMessage: 'boom',
          },
        });
        expect(writes()).not.toContainEqual(
          expect.objectContaining({ data: { status: 'QUEUED' } }),
        );
      });

      it.each(['COMPLETED', 'QUEUED', 'DISCARDED'])(
        'refuses a %s job with not_resumable and writes nothing',
        async (status) => {
          prisma.processJob.findMany.mockResolvedValue([jobRow(11, status)]);
          await expect(
            service.encodeJobStart(11, 'user-1'),
          ).rejects.toMatchObject({
            response: { i18n: { key: 'error.processJob.not_resumable' } },
          });
          expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
          expect(encodeQueue.addEncode).not.toHaveBeenCalled();
        },
      );
    });

    describe('encodeJobDiscard', () => {
      it('cancels, withdraws and deletes the input file, in that order of intent', async () => {
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'QUEUED'),
          jobRow(12, 'QUEUED'),
        ]);

        await service.encodeJobDiscard(11, 'user-1');

        expect(prisma.processJob.updateMany).toHaveBeenCalledWith({
          where: {
            id: 11,
            status: {
              in: ['WAITING', 'QUEUED', 'ENCODING', 'ERROR', 'STOPPED'],
            },
          },
          data: { status: 'DISCARDED', encodeSpeed: null },
        });
        expect(encodeQueue.publishCancel).toHaveBeenCalledWith(11);
        expect(encodeQueue.removeEncode).toHaveBeenCalledWith(11);
        expect(rm).toHaveBeenCalledWith('/media/downloads/pack/e2.mkv', {
          force: true,
        });
      });

      // Fault injection: remove the isInsideRoot guard and rm runs on
      // whatever path a SourceFile row names.
      it('never deletes an input file outside the downloads root', async () => {
        mediaRoots.isInsideRoot.mockResolvedValue(false);
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'QUEUED'),
          jobRow(12, 'QUEUED'),
        ]);

        await service.encodeJobDiscard(11, 'user-1');

        expect(rm).not.toHaveBeenCalled();
        expect(prisma.processJob.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: { status: 'DISCARDED', encodeSpeed: null },
          }),
        );
      });

      it.each(['COMPLETED', 'DISCARDED'])(
        'refuses a %s job with not_discardable',
        async (status) => {
          prisma.processJob.findMany.mockResolvedValue([jobRow(11, status)]);
          await expect(
            service.encodeJobDiscard(11, 'user-1'),
          ).rejects.toMatchObject({
            response: { i18n: { key: 'error.processJob.not_discardable' } },
          });
          expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
          expect(encodeQueue.publishCancel).not.toHaveBeenCalled();
          expect(rm).not.toHaveBeenCalled();
        },
      );

      it('refuses when a concurrent completion won the guarded write', async () => {
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'ENCODING')]);
        prisma.processJob.updateMany.mockResolvedValue({ count: 0 });
        await expect(
          service.encodeJobDiscard(11, 'user-1'),
        ).rejects.toMatchObject({
          response: { i18n: { key: 'error.processJob.not_discardable' } },
        });
        expect(rm).not.toHaveBeenCalled();
      });

      // Fault injection: skip the cleanupDecision call after the discard and
      // the pack's torrent and folder stay on disk with nothing left to encode.
      it('removes the torrent without its files and deletes the download folder when the discard finishes the source', async () => {
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'ENCODING'),
          jobRow(12, 'COMPLETED'),
        ]);

        await service.encodeJobDiscard(11, 'user-1');

        expect(qbittorrent.remove).toHaveBeenCalledWith('hash-1', false);
        expect(rm).toHaveBeenCalledWith('/media/downloads/pack', {
          recursive: true,
          force: true,
        });
        expect(rm).toHaveBeenCalledWith('/media/downloads/pack/e2.mkv', {
          force: true,
        });
      });

      it('does neither when other jobs are still pending', async () => {
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'QUEUED'),
          jobRow(12, 'ENCODING'),
        ]);

        await service.encodeJobDiscard(11, 'user-1');

        expect(qbittorrent.remove).not.toHaveBeenCalled();
        expect(rm).not.toHaveBeenCalledWith(
          '/media/downloads/pack',
          expect.anything(),
        );
      });

      it('keeps the download folder when the source has unmatched files, but still removes the torrent', async () => {
        prisma.mediaSource.findUnique.mockResolvedValue(
          sourceRow({ hasUnmatchedFiles: true }),
        );
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'ENCODING'),
          jobRow(12, 'COMPLETED'),
        ]);

        await service.encodeJobDiscard(11, 'user-1');

        expect(qbittorrent.remove).toHaveBeenCalledWith('hash-1', false);
        expect(rm).not.toHaveBeenCalledWith(
          '/media/downloads/pack',
          expect.anything(),
        );
      });

      it('never sweeps sibling sources when the discard leaves nothing delivered', async () => {
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'QUEUED')]);
        prisma.mediaSource.findMany.mockResolvedValue([
          {
            id: 2,
            status: 'DOWNLOADING',
            infoHash: 'other',
            movieId: null,
            seasonId: 30,
            episodeId: null,
            retiredAt: null,
          },
        ]);

        await service.encodeJobDiscard(11, 'user-1');

        expect(qbittorrent.remove).toHaveBeenCalledTimes(1);
        expect(qbittorrent.remove).toHaveBeenCalledWith('hash-1', false);
        expect(prisma.mediaSource.delete).not.toHaveBeenCalled();
      });

      it('still finishes when Redis is down', async () => {
        encodeQueue.publishCancel.mockRejectedValue(new Error('redis down'));
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'QUEUED'),
          jobRow(12, 'QUEUED'),
        ]);

        await expect(
          service.encodeJobDiscard(11, 'user-1'),
        ).resolves.toBeDefined();
        expect(rm).toHaveBeenCalledWith('/media/downloads/pack/e2.mkv', {
          force: true,
        });
      });
    });
  });

  // Spec 097. The silent failures: Stop reaching the torrent client instead of the encode (FFmpeg
  // keeps running), Stop cancelling the running encode before withdrawing the queued ones (the freed
  // worker dequeues the next episode), Play on a stopped source while a sibling holds the race (two
  // sources encode one title), and Play inside the kill grace leaving a row QUEUED with nothing queued.
  describe('stop and resume an encode (Spec 097)', () => {
    const at = new Date('2026-10-17T10:00:00Z');
    const sourceRow = (over: Record<string, unknown> = {}) => ({
      id: 1,
      kind: 'TORRENT_SEARCH',
      status: 'SCANNED',
      infoHash: 'hash-1',
      releaseTitle: null,
      downloadPath: '/media/downloads/pack',
      hasUnmatchedFiles: false,
      errorKey: null,
      errorParams: null,
      errorMessage: null,
      updatedAt: at,
      movieId: null,
      seasonId: 30,
      episodeId: null,
      retiredAt: null,
      movie: null,
      episode: null,
      season: {
        id: 30,
        seasonNumber: 1,
        show: { id: 9, title: 'Show', users: [{ userId: 'user-1' }] },
      },
      ...over,
    });
    const jobRow = (id: number, status: string) => ({
      id,
      status,
      progress: 40,
      encodeSpeed: null,
      errorKey: null,
      errorParams: null,
      errorMessage: null,
      updatedAt: at,
      sourceFile: { mediaSourceId: 1, episode: null, movie: null },
    });
    const writes = () =>
      prisma.processJob.updateMany.mock.calls.map((c) => c[0]);

    beforeEach(() => {
      prisma.processJob.findUnique.mockResolvedValue({
        sourceFile: { mediaSourceId: 1, filePath: '/x' },
      });
      prisma.mediaSource.findUnique.mockResolvedValue(sourceRow());
      prisma.processJob.updateMany.mockResolvedValue({ count: 1 });
      encodeQueue.removeEncode.mockResolvedValue(true);
    });

    describe('downloadStop', () => {
      it('stops every active job, withdraws the queued ones before cancelling the running one, and never calls the torrent client', async () => {
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(10, 'COMPLETED'),
          jobRow(11, 'ENCODING'),
          jobRow(12, 'QUEUED'),
          jobRow(13, 'WAITING'),
        ]);
        const order: string[] = [];
        encodeQueue.removeEncode.mockImplementation(async (id: number) => {
          order.push(`remove:${id}`);
          return true;
        });
        encodeQueue.publishCancel.mockImplementation(async (id: number) => {
          order.push(`cancel:${id}`);
        });

        await service.downloadStop(1, 'user-1');

        expect(writes()[0]).toEqual({
          where: {
            id: { in: [11, 12, 13] },
            status: { in: ['WAITING', 'QUEUED', 'ENCODING'] },
          },
          data: { status: 'STOPPED', progress: 0, encodeSpeed: null },
        });
        expect(order).toEqual([
          'remove:12',
          'remove:13',
          'cancel:11',
          'remove:11',
        ]);
        expect(qbittorrent.stop).not.toHaveBeenCalled();
        expect(qbittorrent.remove).not.toHaveBeenCalled();
        expect(titleStatus.recomputeSeason).toHaveBeenCalledWith(30);
      });

      it('still writes STOPPED when Redis is down', async () => {
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'ENCODING')]);
        encodeQueue.publishCancel.mockRejectedValue(new Error('redis down'));

        await expect(service.downloadStop(1, 'user-1')).resolves.toBeDefined();

        expect(writes()[0]).toMatchObject({ data: { status: 'STOPPED' } });
      });

      it('stops the encode of an upload instead of raising not_a_torrent', async () => {
        prisma.mediaSource.findUnique.mockResolvedValue(
          sourceRow({ infoHash: null }),
        );
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'ENCODING')]);

        await expect(service.downloadStop(1, 'user-1')).resolves.toBeDefined();
        expect(qbittorrent.stop).not.toHaveBeenCalled();
      });

      it('keeps the torrent-only path when nothing is encoding', async () => {
        prisma.mediaSource.findUnique.mockResolvedValue(
          sourceRow({ status: 'DOWNLOADING' }),
        );
        prisma.processJob.findMany.mockResolvedValue([]);

        await service.downloadStop(1, 'user-1');

        expect(qbittorrent.stop).toHaveBeenCalledWith('hash-1');
        expect(encodeQueue.publishCancel).not.toHaveBeenCalled();
      });
    });

    describe('downloadStart', () => {
      it('re-enqueues every stopped job, never calls the torrent client, and works for an upload', async () => {
        prisma.mediaSource.findUnique.mockResolvedValue(
          sourceRow({ infoHash: null }),
        );
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(10, 'COMPLETED'),
          jobRow(11, 'STOPPED'),
          jobRow(12, 'STOPPED'),
        ]);

        await service.downloadStart(1, 'user-1');

        expect(encodeQueue.addEncode).toHaveBeenCalledTimes(2);
        expect(encodeQueue.addEncode).toHaveBeenNthCalledWith(1, {
          processJobId: 11,
        });
        expect(encodeQueue.addEncode).toHaveBeenNthCalledWith(2, {
          processJobId: 12,
        });
        expect(qbittorrent.start).not.toHaveBeenCalled();
        expect(titleStatus.recomputeSeason).toHaveBeenCalledWith(30);
      });

      // Fault injection: move the stopped branch above the hasRaceWinner refusal and this resumes B
      // while C holds the race.
      it('refuses with retry_superseded and writes nothing while a sibling holds the race', async () => {
        prisma.mediaSource.findMany.mockResolvedValue([
          {
            id: 2,
            status: 'READY',
            movieId: null,
            seasonId: 30,
            episodeId: null,
            retiredAt: null,
          },
        ]);
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'STOPPED')]);

        await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
          response: { i18n: { key: 'error.download.retry_superseded' } },
        });
        expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
        expect(encodeQueue.addEncode).not.toHaveBeenCalled();
      });

      // Fault injection: drop the removeEncode result check and a cancelled entry still inside the
      // kill grace makes addEncode a no-op while the row reads QUEUED forever.
      it('rolls back to STOPPED and never adds when the cancelled entry is still present', async () => {
        encodeQueue.removeEncode.mockResolvedValue(false);
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'STOPPED')]);

        await expect(service.downloadStart(1, 'user-1')).rejects.toMatchObject({
          response: { i18n: { key: 'error.download.retry_enqueue_failed' } },
        });

        expect(encodeQueue.addEncode).not.toHaveBeenCalled();
        expect(writes()).toContainEqual({
          where: { id: 11, status: 'WAITING' },
          data: {
            status: 'STOPPED',
            errorKey: null,
            errorParams: null,
            errorMessage: null,
          },
        });
        expect(writes()).not.toContainEqual(
          expect.objectContaining({ data: { status: 'QUEUED' } }),
        );
      });
    });

    describe('encodeJobStop / encodeJobStart', () => {
      it('refuses a COMPLETED job with not_running and changes nothing', async () => {
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'COMPLETED')]);

        await expect(service.encodeJobStop(11, 'user-1')).rejects.toMatchObject(
          {
            response: { i18n: { key: 'error.processJob.not_running' } },
          },
        );
        expect(prisma.processJob.updateMany).not.toHaveBeenCalled();
        expect(encodeQueue.publishCancel).not.toHaveBeenCalled();
      });

      it('stops only the named job, leaving its siblings untouched', async () => {
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'ENCODING'),
          jobRow(12, 'QUEUED'),
        ]);

        await service.encodeJobStop(11, 'user-1');

        expect(writes()).toEqual([
          {
            where: {
              id: { in: [11] },
              status: { in: ['WAITING', 'QUEUED', 'ENCODING'] },
            },
            data: { status: 'STOPPED', progress: 0, encodeSpeed: null },
          },
        ]);
        expect(encodeQueue.publishCancel).toHaveBeenCalledWith(11);
        expect(encodeQueue.removeEncode).not.toHaveBeenCalledWith(12);
      });

      it('does not cancel a job that is only queued', async () => {
        prisma.processJob.findMany.mockResolvedValue([jobRow(11, 'QUEUED')]);

        await service.encodeJobStop(11, 'user-1');

        expect(encodeQueue.publishCancel).not.toHaveBeenCalled();
        expect(encodeQueue.removeEncode).toHaveBeenCalledWith(11);
      });

      it('resumes a STOPPED job and leaves a STOPPED sibling stopped', async () => {
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'STOPPED'),
          jobRow(12, 'STOPPED'),
        ]);

        await service.encodeJobStart(11, 'user-1');

        expect(encodeQueue.addEncode).toHaveBeenCalledTimes(1);
        expect(encodeQueue.addEncode).toHaveBeenCalledWith({
          processJobId: 11,
        });
      });

      it('discards a STOPPED job', async () => {
        prisma.processJob.findMany.mockResolvedValue([
          jobRow(11, 'STOPPED'),
          jobRow(12, 'QUEUED'),
        ]);

        await service.encodeJobDiscard(11, 'user-1');

        expect(prisma.processJob.updateMany).toHaveBeenCalledWith({
          where: {
            id: 11,
            status: {
              in: ['WAITING', 'QUEUED', 'ENCODING', 'ERROR', 'STOPPED'],
            },
          },
          data: { status: 'DISCARDED', encodeSpeed: null },
        });
      });
    });
  });

  describe('handleTorrentCompleted — stops the torrent once the scan is enqueued (Spec 095, REQ-1 REQ-3)', () => {
    const pending = () =>
      prisma.mediaSource.findUnique.mockResolvedValue({
        id: 1,
        infoHash: 'hash-1',
        status: 'DOWNLOADING',
        downloadPath: '/media/downloads/pack',
        movieId: 7,
        episodeId: null,
        seasonId: null,
        movie: { id: 7 },
        episode: null,
      });

    it('calls stop after addSourceReady, never before the READY write', async () => {
      const order: string[] = [];
      pending();
      prisma.mediaSource.update.mockImplementation(
        async () => void order.push('ready'),
      );
      queue.addSourceReady.mockImplementation(
        async () => void order.push('enqueue'),
      );
      qbittorrent.stop.mockImplementation(async () => void order.push('stop'));

      await service.handleTorrentCompleted('hash-1');

      expect(order).toEqual(['ready', 'enqueue', 'stop']);
    });

    it('still reports the enqueued outcome when stop throws', async () => {
      pending();
      qbittorrent.stop.mockRejectedValue(new Error('qbittorrent down'));

      await expect(service.handleTorrentCompleted('hash-1')).resolves.toMatch(
        /^encolado/,
      );
      expect(queue.addSourceReady).toHaveBeenCalledWith({ mediaSourceId: 1 });
    });

    // Spec 095, NFR-2
    it('maps a stoppedUP reading with completion_on set to READY and writes nothing onto a SCANNED source', async () => {
      expect(mapTorrentState('stoppedUP', 1760000000)).toBe('READY');

      prisma.movie.findFirst.mockResolvedValue({ id: 7, title: 'Pack' });
      prisma.mediaSource.findMany
        .mockResolvedValueOnce([
          {
            id: 1,
            kind: 'TORRENT_SEARCH',
            status: 'SCANNED',
            infoHash: 'hash-1',
            releaseTitle: null,
            movieId: 7,
            seasonId: null,
            episodeId: null,
            updatedAt: new Date(0),
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 1,
            infoHash: 'hash-1',
            status: 'SCANNED',
            movieId: 7,
            episodeId: null,
            seasonId: null,
          },
        ]);
      qbittorrent.info.mockResolvedValue([
        {
          hash: 'hash-1',
          state: mapTorrentState('stoppedUP', 1760000000),
          rawState: 'stoppedUP',
          progress: 1,
          dlspeed: 0,
        },
      ]);

      const [download] = await service.movieDownloads(7, 'user-1');

      expect(download.status).not.toBe('PAUSED');
      const write = prisma.mediaSource.updateMany.mock.calls.find(
        (c) => c[0].where.id === 1,
      );
      expect(write?.[0].where.status.in).not.toContain('SCANNED');
      expect(titleStatus.recomputeMovie).not.toHaveBeenCalled();
    });
  });

  // Spec 135. The hook's torrentCompleted used to be believed blindly: anyone
  // holding a hash (every user sees it in /downloads) could mark another
  // user's half-downloaded source finished, pausing its siblings and scanning
  // partial files, with no error anywhere. These cases defend the one read
  // that now gates the hook path, that it stays narrow (a bug inside the
  // completion must never be relabelled "client unreachable"), and that the
  // internal callers which already read qBittorrent never pay a second read.
  describe('handleHookCompletion (Spec 135)', () => {
    const live = (state: string, rawState: string) => ({
      hash: 'hash-1',
      state,
      rawState,
      root_path: '/downloads/x',
      progress: state === 'READY' ? 1 : 0.4,
      dlspeed: 0,
      tags: [],
    });
    const source = (target: 'movie' | 'episode' | 'season') => ({
      id: 1,
      infoHash: 'hash-1',
      status: 'DOWNLOADING',
      errorKey: null,
      musicAlbumId: null,
      downloadPath: '/media/downloads/abc123',
      movieId: target === 'movie' ? 7 : null,
      episodeId: target === 'episode' ? 42 : null,
      seasonId: target === 'season' ? 3 : null,
      movie: target === 'movie' ? { id: 7 } : null,
      episode: target === 'episode' ? { id: 42 } : null,
    });
    const sibling = { id: 2, status: 'DOWNLOADING', infoHash: 'hash-2' };

    const expectNothingWritten = () => {
      expect(prisma.musicTorrent.findUnique).not.toHaveBeenCalled();
      expect(prisma.mediaSource.findUnique).not.toHaveBeenCalled();
      expect(prisma.mediaSource.update).not.toHaveBeenCalled();
      expect(prisma.mediaSource.updateMany).not.toHaveBeenCalled();
      expect(queue.addSourceReady).not.toHaveBeenCalled();
      expect(qbittorrent.stop).not.toHaveBeenCalled();
      expect(qbittorrent.start).not.toHaveBeenCalled();
      expect(musicTorrentService.completedTorrent).not.toHaveBeenCalled();
    };

    beforeEach(() => {
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    // Fault injection: make the method delegate unconditionally and the
    // sibling is paused, the scan enqueued and the torrent stopped.
    it('ignores a torrent qBittorrent reports unfinished and touches nothing (AC-1)', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(source('movie'));
      prisma.mediaSource.findMany.mockResolvedValue([sibling]);
      qbittorrent.infoByHash.mockResolvedValue(
        live('DOWNLOADING', 'downloading'),
      );

      const result = await service.handleHookCompletion('hash-1');

      expect(result).toBe(
        'ignorado: hash-1 no figura terminado en el cliente de torrents',
      );
      expectNothingWritten();
      expect(console.log).toHaveBeenCalledWith(
        expect.stringContaining('DOWNLOADING (downloading)'),
      );
    });

    it('never dispatches an unfinished music torrent to the music branch (AC-3)', async () => {
      prisma.musicTorrent.findUnique.mockResolvedValue({ id: 5 });
      qbittorrent.infoByHash.mockResolvedValue(live('PAUSED', 'stoppedDL'));

      const result = await service.handleHookCompletion('hash-1');

      expect(result).toMatch(/^ignorado: hash-1 no figura terminado/);
      expectNothingWritten();
    });

    it('ignores a hash qBittorrent does not hold (AC-4)', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(source('movie'));
      qbittorrent.infoByHash.mockResolvedValue(null);

      const result = await service.handleHookCompletion('hash-1');

      expect(result).toMatch(/^ignorado: hash-1 no figura terminado/);
      expectNothingWritten();
      expect(console.log).toHaveBeenCalledWith(
        expect.stringContaining('does not hold it'),
      );
    });

    // Fault injection: widen the try/catch over the delegation and the
    // second case logs a Prisma failure as "accepted unverified".
    it('accepts the completion unverified when qBittorrent cannot be read (AC-5)', async () => {
      prisma.mediaSource.findUnique.mockResolvedValue(source('movie'));
      prisma.mediaSource.findMany.mockResolvedValue([sibling]);
      qbittorrent.infoByHash.mockRejectedValue(
        new TorrentClientError('unavailable', 503),
      );

      const result = await service.handleHookCompletion('hash-1');

      expect(result).toBe('encolado: mediaSource 1');
      expect(queue.addSourceReady).toHaveBeenCalledTimes(1);
      expect(prisma.mediaSource.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: { status: 'PAUSED' },
      });
      const unverified = (console.error as jest.Mock).mock.calls.filter(
        ([line]) => String(line).includes('accepted unverified'),
      );
      expect(unverified).toHaveLength(1);
      expect(unverified[0][0]).toContain('unavailable');
    });

    it('lets a failure inside the completion itself propagate, never as unverified', async () => {
      qbittorrent.infoByHash.mockResolvedValue(live('READY', 'stalledUP'));
      prisma.mediaSource.findUnique.mockRejectedValue(new Error('db down'));

      await expect(service.handleHookCompletion('hash-1')).rejects.toThrow(
        'db down',
      );
      expect(console.error).not.toHaveBeenCalledWith(
        expect.stringContaining('unverified'),
      );
    });

    it.each(['movie', 'episode', 'season'] as const)(
      'answers a finished %s torrent byte-identically to handleTorrentCompleted (AC-6)',
      async (target) => {
        prisma.mediaSource.findUnique.mockResolvedValue(source(target));
        qbittorrent.infoByHash.mockResolvedValue(live('READY', 'stalledUP'));

        const viaHook = await service.handleHookCompletion('hash-1');
        const direct = await service.handleTorrentCompleted('hash-1');

        expect(viaHook).toBe(direct);
        expect(viaHook).toBe('encolado: mediaSource 1');
        expect(queue.addSourceReady).toHaveBeenCalledTimes(2);
      },
    );

    it('hands a finished music torrent to the music branch unchanged (AC-6)', async () => {
      prisma.musicTorrent.findUnique.mockResolvedValue({ id: 5 });
      musicTorrentService.completedTorrent.mockResolvedValue('music body');
      qbittorrent.infoByHash.mockResolvedValue(live('READY', 'stalledUP'));

      await expect(service.handleHookCompletion('hash-1')).resolves.toBe(
        'music body',
      );
      expect(musicTorrentService.completedTorrent).toHaveBeenCalledWith(5);
    });

    it('passes an uppercase hash to the read as given, and the client lowercases it', async () => {
      qbittorrent.infoByHash.mockResolvedValue(null);

      await service.handleHookCompletion('ABCDEF');

      expect(qbittorrent.infoByHash).toHaveBeenCalledWith('ABCDEF');
      expect(qbittorrent.infoByHash).toHaveBeenCalledTimes(1);
    });

    // Fault injection: route writeBackLiveStates' recovery through
    // handleHookCompletion and infoByHash gets called here.
    it('adds no read on the writeBackLiveStates recovery path (AC-7)', async () => {
      prisma.movie.findFirst.mockResolvedValue({ id: 7, title: 'Recovered' });
      prisma.mediaSource.findMany
        .mockResolvedValueOnce([
          {
            id: 1,
            kind: 'TORRENT_SEARCH',
            status: 'ERROR',
            infoHash: 'hash-1',
            releaseTitle: null,
            movieId: 7,
            seasonId: null,
            episodeId: null,
            updatedAt: new Date(0),
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 1,
            infoHash: 'hash-1',
            status: 'ERROR',
            errorKey: 'error.download.torrent_client_error',
            movieId: 7,
            episodeId: null,
            seasonId: null,
          },
        ])
        .mockResolvedValue([]);
      prisma.mediaSource.findUnique.mockResolvedValue(source('movie'));
      prisma.mediaSource.updateMany.mockResolvedValue({ count: 1 });
      qbittorrent.info.mockResolvedValue([live('READY', 'stalledUP')]);

      await service.movieDownloads(7, 'user-1');

      expect(queue.addSourceReady).toHaveBeenCalledWith({ mediaSourceId: 1 });
      expect(qbittorrent.info).toHaveBeenCalledTimes(1);
      expect(qbittorrent.infoByHash).not.toHaveBeenCalled();
    });
  });
});
