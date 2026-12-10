import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '@/prisma/prisma.service';
import { IndexerService } from '@/indexer/indexer.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  MusicFallbackService,
  STALE_DECISION_MS,
} from './music-fallback.service';
import { MusicReportsService } from './music-reports.service';
import { MusicHoldReleaseService } from './music-hold-release.service';
import { MusicCandidateKind } from './entities/music-candidate-kind.enum';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
} from './testing/music-harness';

const VIDEOS = ['dQw4w9WgXcQ', 'oHg5SJYRHA0', '9bZkp7q5f0Q'];
const HASH = 'c'.repeat(40);
const PACK_HASH = 'd'.repeat(40);

const candidate = (videoId: string) => ({
  videoId,
  title: `title ${videoId}`,
  channel: 'channel',
  durationMs: 200_000,
  kind: MusicCandidateKind.SONG,
  score: 0.9,
  passed: true,
  thumbnailUrl: null,
});

const release = (title: string, infoHash: string, seeders = 10) =>
  ({
    id: infoHash,
    infoHash,
    title,
    size: 300_000_000,
    seeders,
    leechers: 1,
    items: [{ downloadUrl: `http://indexer/download/${infoHash}.torrent` }],
    infoUrl: [],
  }) as never;

// This suite exists because the automatic fallback runs with no user watching (Spec 131, REQ-10
// NFR-6 AC-8 AC-15), so each of its failures is silent: a decision that fires twice searches the
// indexer twice or adds a torrent over a YouTube download already running; a match-only row that
// downloads splits the album between YouTube and a torrent; a pack picked as "the best release"
// downloads a discography unasked; a pick taken after a user acquired a track during the search
// throws that user's download away; a rebuild that clears the stored matches searches YouTube a
// second time; and a boot requeue of a matched match-only row hands music a job that ends without
// reporting, leaving the album in DOWNLOADING forever. A pick that joins another album's torrent
// (Spec 132, REQ-11 AC-13) reopens that torrent's file picker for a user who never asked, or
// leaves the automatic album waiting on a picker nobody will open. Rows live in the in-memory Prisma fake; the
// indexer and the torrent client are recording doubles, because what is under test is which rows
// exist and which external calls were made.
describe('MusicFallbackService', () => {
  let h: MusicHarness;
  let fallback: MusicFallbackService;
  let reports: MusicReportsService;

  beforeEach(async () => {
    h = await createMusicHarness();
    h.settings.music_torrent_fallback_enabled = 'true';
    fallback = new MusicFallbackService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      h.indexer as unknown as IndexerService,
      h.queue as unknown as MusicQueueService,
      h.titleStatus as unknown as TitleStatusService,
      h.acquisition,
      { get: () => h.torrents } as unknown as ModuleRef,
    );
    reports = new MusicReportsService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      h.queue as unknown as MusicQueueService,
      h.titleStatus as unknown as TitleStatusService,
      h.files,
      h.cookies,
      h.convertQueue as unknown as MusicConvertQueueService,
      fallback,
      h.hold,
      h.release as unknown as MusicHoldReleaseService,
    );
  });

  afterEach(() => h.cleanup());

  const live = (index: number) => h.liveOf(h.tracks[index].id);
  const album = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];
  const torrentSources = () =>
    h.prisma.rows('mediaSource', {
      musicAlbumId: h.album.id,
      kind: 'TORRENT_SEARCH',
    });
  const youtubeSources = () =>
    h.prisma.rows('mediaSource', {
      musicAlbumId: h.album.id,
      kind: 'YOUTUBE_MUSIC',
    });

  const matchPhase = async (matches: (string | null)[]) => {
    await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
    h.queue.enqueue.mockClear();
    for (const [index, video] of matches.entries()) {
      await reports.started(live(index).id);
      await reports.matched(
        live(index).id,
        video === null ? [] : [candidate(video)],
        video,
      );
    }
  };

  describe('the match-first pass', () => {
    it('creates no match-only row and never searches the indexer while the setting is off', async () => {
      h.settings.music_torrent_fallback_enabled = 'false';
      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);

      expect(h.tracks.map((_, index) => live(index).matchOnly)).toEqual([
        false,
        false,
        false,
      ]);
      expect((await reports.details(live(0).id)).matchOnly).toBe(false);
      expect(h.indexer.search).not.toHaveBeenCalled();
      expect(album().torrentFallbackAt).toBeNull();
    });

    it('never takes the match-first path for a single-track or non-resolver acquisition', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(h.tracks.map((_, index) => live(index).matchOnly)).toEqual([
        false,
        false,
        false,
      ]);
    });

    it('hands music a match-only job with no video id, and keeps a matched row downloading with nothing enqueued', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
      const details = await reports.details(live(0).id);
      expect(details.matchOnly).toBe(true);
      expect(details.youtubeVideoId).toBeNull();

      h.queue.enqueue.mockClear();
      await reports.started(live(0).id);
      await reports.matched(live(0).id, [candidate(VIDEOS[0])], VIDEOS[0]);

      expect(live(0)).toMatchObject({
        status: 'DOWNLOADING',
        videoId: VIDEOS[0],
        matchOnly: true,
      });
      expect(h.queue.enqueue).not.toHaveBeenCalled();
      expect(album().torrentFallbackAt).toBeNull();
    });
  });

  describe('the decision', () => {
    it('downloads the whole album from YouTube, reusing the matches, when every track matched', async () => {
      await matchPhase(VIDEOS);

      expect(h.indexer.search).not.toHaveBeenCalled();
      expect(h.tracks.map((_, index) => live(index))).toEqual(
        VIDEOS.map((videoId) =>
          expect.objectContaining({
            status: 'QUEUED',
            matchOnly: false,
            videoId,
          }),
        ),
      );
      expect(h.queue.enqueue.mock.calls.map(([id]) => id).sort()).toEqual(
        h.tracks.map((_, index) => live(index).id).sort(),
      );
      expect(album().torrentFallbackAt).not.toBeNull();
    });

    it('fires once: a repeated report and a later "Descargar álbum" never search the indexer again', async () => {
      h.indexer.search.mockResolvedValue([]);
      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);
      await fallback.onMatchResolved(h.album.id);
      await reports.matched(live(1).id, [], null);

      await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
      expect(live(1).matchOnly).toBe(false);
      await fallback.onMatchResolved(h.album.id);

      expect(h.indexer.search).toHaveBeenCalledTimes(1);
    });

    it('fires once when a second trigger arrives while the first decision is searching the indexer', async () => {
      h.indexer.search.mockImplementationOnce(async () => {
        await fallback.onMatchResolved(h.album.id);
        return [release('Soda Stereo - Cancion Animal (1990) [FLAC]', HASH)];
      });
      h.indexer.search.mockResolvedValue([
        release('Soda Stereo - Cancion Animal (1990) [FLAC]', HASH),
      ]);
      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);

      expect(h.indexer.search).toHaveBeenCalledTimes(1);
      expect(h.torrent.add).toHaveBeenCalledTimes(1);
      expect(torrentSources()).toHaveLength(1);
    });

    it('adds the first-ranked candidate that is not a pack, covering every track, and withdraws the match-only source', async () => {
      h.indexer.search.mockResolvedValue([
        release(
          'Soda Stereo - Cancion Animal + Discography 1984-2007 [FLAC 24bit]',
          PACK_HASH,
          90,
        ),
        release('Soda Stereo - Cancion Animal (1990) [MP3 320]', HASH, 5),
        release('Soda Stereo - Signos (1986) [FLAC]', 'e'.repeat(40), 50),
      ]);
      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);

      expect(h.indexer.search).toHaveBeenCalledWith(
        'Soda Stereo Canción animal',
        expect.anything(),
      );
      expect(h.torrent.add).toHaveBeenCalledTimes(1);
      expect(h.torrent.add.mock.calls[0][0]).toEqual([
        `http://indexer/download/${HASH}.torrent`,
      ]);
      const [torrent] = torrentSources();
      expect(torrent).toMatchObject({ autoAdded: true });
      expect(
        h.prisma.rows('musicTorrent', { id: torrent.musicTorrentId })[0],
      ).toMatchObject({ infoHash: HASH });
      expect(youtubeSources()).toHaveLength(0);
      expect(h.tracks.map((_, index) => live(index))).toEqual(
        h.tracks.map(() =>
          expect.objectContaining({
            mediaSourceId: torrent.id,
            status: 'QUEUED',
          }),
        ),
      );
      expect(h.queue.enqueue).not.toHaveBeenCalled();
      expect(
        h.prisma.rows('musicTrackCandidate', { trackId: h.tracks[0].id }),
      ).toHaveLength(1);
    });

    it('downloads the matched tracks from YouTube and leaves the rest no_match when no release qualifies', async () => {
      h.indexer.search.mockResolvedValue([
        release('Soda Stereo - Discografia 1984-2007 [FLAC]', PACK_HASH),
      ]);
      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);

      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(live(0)).toMatchObject({
        status: 'QUEUED',
        matchOnly: false,
        videoId: VIDEOS[0],
      });
      expect(live(2)).toMatchObject({
        status: 'QUEUED',
        matchOnly: false,
        videoId: VIDEOS[2],
      });
      expect(live(1)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NO_MATCH,
        matchOnly: false,
      });
      expect(h.queue.enqueue.mock.calls.map(([id]) => id).sort()).toEqual(
        [live(0).id, live(2).id].sort(),
      );
    });

    it('lets a track a user acquired during the indexer search win over the automatic pick', async () => {
      h.indexer.search.mockImplementation(async () => {
        await h.acquisition.acquireTrack(h.tracks[1].id, OWNER);
        return [release('Soda Stereo - Cancion Animal (1990) [FLAC]', HASH)];
      });
      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);

      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(torrentSources()).toHaveLength(0);
      expect(live(1)).toMatchObject({
        status: 'QUEUED',
        matchOnly: false,
        videoId: null,
      });
      expect(live(0)).toMatchObject({
        status: 'QUEUED',
        matchOnly: false,
        videoId: VIDEOS[0],
      });
      expect(live(2)).toMatchObject({
        status: 'QUEUED',
        matchOnly: false,
        videoId: VIDEOS[2],
      });
    });

    it('waits while any match-only row is still being searched', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
      await reports.started(live(0).id);
      await reports.matched(live(0).id, [], null);
      await fallback.onMatchResolved(h.album.id);

      expect(album().torrentFallbackAt).toBeNull();
      expect(h.indexer.search).not.toHaveBeenCalled();
    });
  });

  // Spec 132, REQ-11 AC-13
  describe('a release another album already shares', () => {
    const otherAlbum = () => {
      const other = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Signos',
      });
      [1, 2].forEach((position) =>
        h.prisma.seed('musicTrack', {
          albumId: other.id,
          discNumber: 1,
          position,
          title: `Signos ${position}`,
          durationMs: 200_000,
          isrcs: [],
        }),
      );
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: other.id });
      return other;
    };
    const sharedTorrent = (awaitingFileSelection = false) =>
      h.prisma.seed('musicTorrent', {
        infoHash: HASH,
        downloadPath: 'music-torrent/shared',
        awaitingFileSelection,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    const sourceOn = (
      torrentId: number,
      albumId: number,
      overrides: Record<string, unknown> = {},
    ) =>
      h.prisma.seed('mediaSource', {
        kind: 'TORRENT_SEARCH',
        status: 'DOWNLOADING',
        musicAlbumId: albumId,
        musicTorrentId: torrentId,
        downloadPath: 'music-torrent/shared',
        autoAdded: false,
        updatedAt: new Date(),
        ...overrides,
      });
    const heldByClient = () =>
      h.torrent.info.mockResolvedValue([
        {
          hash: HASH,
          state: 'DOWNLOADING',
          rawState: 'downloading',
          progress: 0.2,
          dlspeed: 1_000,
        },
      ]);
    const expectYoutube = () => {
      expect(live(0)).toMatchObject({
        status: 'QUEUED',
        matchOnly: false,
        videoId: VIDEOS[0],
      });
      expect(live(2)).toMatchObject({
        status: 'QUEUED',
        matchOnly: false,
        videoId: VIDEOS[2],
      });
    };

    it('downloads from YouTube instead of joining when the best pick backs another album', async () => {
      const other = otherAlbum();
      const torrent = sharedTorrent();
      const held = sourceOn(torrent.id, other.id);
      heldByClient();
      h.indexer.search.mockResolvedValue([
        release('Soda Stereo - Cancion Animal (1990) [FLAC]', HASH),
      ]);
      const attach = jest.spyOn(h.torrents, 'attach');

      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);

      expect(attach).not.toHaveBeenCalled();
      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(torrentSources()).toHaveLength(0);
      expectYoutube();
      expect(
        h.prisma.rows('mediaSource', { musicTorrentId: torrent.id }),
      ).toEqual([
        expect.objectContaining({ id: held.id, status: 'DOWNLOADING' }),
      ]);
      expect(h.prisma.rows('musicTorrent', {})).toHaveLength(1);
      expect(torrent.awaitingFileSelection).toBe(false);
    });

    it('refuses the join inside attach when the pick only resolves to the shared hash there', async () => {
      const other = otherAlbum();
      const torrent = sharedTorrent();
      sourceOn(torrent.id, other.id);
      heldByClient();
      h.indexer.search.mockResolvedValue([
        {
          ...(release(
            'Soda Stereo - Cancion Animal (1990) [FLAC]',
            HASH,
          ) as object),
          infoHash: null,
          items: [{ downloadUrl: `magnet:?xt=urn:btih:${HASH}` }],
        } as never,
      ]);

      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);

      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(torrentSources()).toHaveLength(0);
      expect(youtubeSources()).toHaveLength(1);
      expectYoutube();
      expect(
        h.prisma.rows('mediaSource', { musicTorrentId: torrent.id }),
      ).toHaveLength(1);
    });

    it("on a shared torrent's metadata, unwinds and falls back only the auto-added album and keeps the picker for the manual one", async () => {
      const other = otherAlbum();
      const torrent = sharedTorrent();
      const manual = sourceOn(torrent.id, h.album.id, { status: 'PENDING' });
      const automatic = sourceOn(torrent.id, other.id, {
        status: 'PENDING',
        autoAdded: true,
      });
      h.torrent.files.mockResolvedValue([
        {
          index: 0,
          name: 'Disco/Cancion Animal/01.flac',
          size: 10,
          progress: 0,
          priority: 1,
        },
        {
          index: 1,
          name: 'Disco/Signos/01.flac',
          size: 10,
          progress: 0,
          priority: 1,
        },
      ]);

      await h.torrents.tick();

      expect(h.prisma.rows('mediaSource', { id: automatic.id })).toHaveLength(
        0,
      );
      expect(h.fallback.fallBackToYoutube.mock.calls).toEqual([[other.id]]);
      expect(h.prisma.rows('mediaSource', { id: manual.id })[0]).toMatchObject({
        status: 'PENDING',
        musicTorrentId: torrent.id,
      });
      expect(
        h.prisma.rows('musicTorrent', { id: torrent.id })[0],
      ).toMatchObject({ infoHash: HASH, awaitingFileSelection: true });
      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(h.torrent.start).not.toHaveBeenCalled();
    });
  });

  describe('fallBackToYoutube', () => {
    it('rebuilds the album from the stored matches without searching YouTube again', async () => {
      h.indexer.search.mockResolvedValue([
        release('Soda Stereo - Cancion Animal (1990) [FLAC]', HASH),
      ]);
      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);
      await h.acquisition.unwind(torrentSources() as never);
      h.queue.enqueue.mockClear();

      await fallback.fallBackToYoutube(h.album.id);

      expect(live(0)).toMatchObject({
        status: 'QUEUED',
        videoId: VIDEOS[0],
        matchOnly: false,
      });
      expect(live(2)).toMatchObject({
        status: 'QUEUED',
        videoId: VIDEOS[2],
        matchOnly: false,
      });
      expect(live(1)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NO_MATCH,
      });
      expect(h.track(h.tracks[0].id).youtubeVideoId).toBe(VIDEOS[0]);
      expect((await reports.details(live(0).id)).youtubeVideoId).toBe(
        VIDEOS[0],
      );
      expect(h.queue.enqueue).toHaveBeenCalledTimes(2);
    });

    it('does nothing while the album already has an active source', async () => {
      h.indexer.search.mockResolvedValue([
        release('Soda Stereo - Cancion Animal (1990) [FLAC]', HASH),
      ]);
      await matchPhase([VIDEOS[0], null, VIDEOS[2]]);
      h.queue.enqueue.mockClear();

      await fallback.fallBackToYoutube(h.album.id);

      expect(youtubeSources()).toHaveLength(0);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('recovery', () => {
    it('skips a matched match-only row on the music service boot instead of requeueing it', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
      await reports.started(live(0).id);
      await reports.matched(live(0).id, [candidate(VIDEOS[0])], VIDEOS[0]);
      await reports.started(live(1).id);
      h.queue.enqueue.mockClear();

      await reports.serviceStarted('2026.01.01');

      expect(live(0)).toMatchObject({ status: 'DOWNLOADING', orphanCount: 0 });
      expect(live(1)).toMatchObject({ status: 'QUEUED', orphanCount: 1 });
      expect(h.queue.enqueue.mock.calls.map(([id]) => id)).not.toContain(
        live(0).id,
      );
    });

    it('lets Play resume a stopped match phase without handing music a matched row', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
      await reports.started(live(0).id);
      await reports.matched(live(0).id, [candidate(VIDEOS[0])], VIDEOS[0]);
      const sourceId = live(0).mediaSourceId;
      await h.acquisition.stop(sourceId, OWNER);
      h.queue.enqueue.mockClear();

      await h.acquisition.start(sourceId, OWNER);

      expect(live(0)).toMatchObject({ status: 'DOWNLOADING', matchOnly: true });
      expect(h.queue.enqueue.mock.calls.map(([id]) => id).sort()).toEqual(
        [live(1).id, live(2).id].sort(),
      );
    });

    it('decides from the sweep when the last waiting row was discarded', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
      for (const index of [0, 1]) {
        await reports.started(live(index).id);
        await reports.matched(
          live(index).id,
          [candidate(VIDEOS[index])],
          VIDEOS[index],
        );
      }
      await h.acquisition.discard(live(2).id, OWNER);

      await fallback.sweep();

      expect(live(0)).toMatchObject({ status: 'QUEUED', matchOnly: false });
      expect(album().torrentFallbackAt).not.toBeNull();
    });

    it('releases a decision that stamped the album and never finished', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
      h.tracks.forEach((_, index) =>
        Object.assign(live(index), {
          status: 'DOWNLOADING',
          videoId: VIDEOS[index],
        }),
      );
      album().torrentFallbackAt = new Date(Date.now() - STALE_DECISION_MS - 1);
      h.queue.enqueue.mockClear();

      await fallback.sweep();

      expect(h.tracks.map((_, index) => live(index))).toEqual(
        VIDEOS.map(() =>
          expect.objectContaining({ status: 'QUEUED', matchOnly: false }),
        ),
      );
      expect(h.queue.enqueue).toHaveBeenCalledTimes(3);
      expect(h.indexer.search).not.toHaveBeenCalled();
    });

    it('leaves a decision still inside its search window alone', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER, true);
      h.tracks.forEach((_, index) =>
        Object.assign(live(index), {
          status: 'DOWNLOADING',
          videoId: VIDEOS[index],
        }),
      );
      album().torrentFallbackAt = new Date();

      await fallback.sweep();

      expect(live(0)).toMatchObject({ status: 'DOWNLOADING', matchOnly: true });
    });
  });
});
