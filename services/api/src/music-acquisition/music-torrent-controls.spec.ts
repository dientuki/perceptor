import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { TorrentClientError } from '@/clients/torrent/client';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';
import { seedMusicTorrentSource } from './testing/music-prisma.fake';
import { METADATA_TIMEOUT_MS } from './music-torrent.service';

const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=Soda+Stereo`;

const file = (index: number, name: string) => ({
  index,
  name,
  size: 1_000,
  priority: 1,
  progress: 0,
});

// This suite exists because every control on a music torrent fails with no error anywhere (Spec
// 131, REQ-12 REQ-13 AC-9 AC-10 AC-11): a Delete that never removes the torrent leaves qBittorrent
// downloading into a folder nothing points at, and one that deletes the rows before an unreachable
// client refuses the removal leaves a torrent no row tracks; a Delete or a Stop that publishes
// `music:cancel` or withdraws from the YouTube queue for a torrent row acts on jobs that do not
// exist while the torrent keeps running; a Stop that only pauses the rows lets the torrent finish,
// and a stopped torrent whose metadata then arrives is started by the selection anyway; a Retry
// after `torrent_no_metadata` that does not re-add the release, or does not move the timeout
// anchor, fails again at once; a Retry after a failed scan that downloads again, or never
// re-enqueues the scan, leaves the album in ERROR with its files on disk; a Discard before the
// scan that still feeds the track to matching files it anyway; and once cleanup retired the
// torrent (Spec 132, REQ-3), a source no longer recognised as a torrent sends its Retry to the
// YouTube queue. The rows live in the in-memory Prisma fake, the torrent client and the queues are
// recording doubles, and the downloads root is a real `mkdtemp` directory, because Delete is a real
// recursive delete.
describe('music torrent controls', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
  });

  afterEach(() => h.cleanup());

  const seeded = async (status = 'DOWNLOADING', rowStatus = 'DOWNLOADING') => {
    const result = seedMusicTorrentSource(
      h.prisma,
      h.album.id,
      h.tracks.map((track) => track.id),
      rowStatus,
    );
    result.source.status = status;
    const audio = await h.writeDownloaded(
      join(result.source.downloadPath, 'Album', '01 Track 1.flac'),
    );
    await h.titleStatus.recomputeMusicAlbum(h.album.id);
    return { ...result, audio };
  };
  const rowStates = (rows: Record<string, any>[]) =>
    rows.map((row) => [row.status, row.errorKey ?? null]);
  const youtubeQueueUntouched = () => {
    expect(h.queue.publishCancel).not.toHaveBeenCalled();
    expect(h.queue.withdraw).not.toHaveBeenCalled();
    expect(h.queue.enqueue).not.toHaveBeenCalled();
  };

  describe('Stop and Play', () => {
    it('Stop stops the torrent in qBittorrent and holds the source and its rows as PAUSED', async () => {
      const { source, rows } = await seeded();

      await h.acquisition.stop(source.id, OWNER);

      expect(h.torrent.stop).toHaveBeenCalledWith('a'.repeat(40));
      expect(source.status).toBe('PAUSED');
      expect(rows.map((row) => row.status)).toEqual([
        'PAUSED',
        'PAUSED',
        'PAUSED',
      ]);
      youtubeQueueUntouched();
    });

    it('Stop writes nothing when the torrent client is unreachable', async () => {
      const { source, rows } = await seeded();
      h.torrent.stop.mockRejectedValueOnce(new TorrentClientError('down', 502));

      expect(await rejectionKey(h.acquisition.stop(source.id, OWNER))).toBe(
        ERROR_KEYS.TORRENT_CLIENT_REJECTED,
      );

      expect(source.status).toBe('DOWNLOADING');
      expect(rows.map((row) => row.status)).toEqual([
        'DOWNLOADING',
        'DOWNLOADING',
        'DOWNLOADING',
      ]);
    });

    it('Play starts the paused torrent and requeues its rows without the YouTube queue', async () => {
      const { source, rows } = await seeded('PAUSED', 'PAUSED');

      await h.acquisition.start(source.id, OWNER);

      expect(h.torrent.start).toHaveBeenCalledWith('a'.repeat(40));
      expect(source.status).toBe('QUEUED');
      expect(rows.map((row) => row.status)).toEqual([
        'QUEUED',
        'QUEUED',
        'QUEUED',
      ]);
      youtubeQueueUntouched();
    });

    it('a source stopped while waiting for metadata gets its selection applied but is not started', async () => {
      const { source } = await seeded('PENDING', 'QUEUED');
      source.updatedAt = new Date();

      await h.acquisition.stop(source.id, OWNER);
      expect(h.torrent.stop).not.toHaveBeenCalled();
      h.torrent.files.mockResolvedValue([
        file(0, 'Album/01 Track 1.flac'),
        file(1, 'Album/02 Track 2.flac'),
        file(2, 'Album/03 Track 3.flac'),
        file(3, 'Album/cover.jpg'),
      ]);
      await h.torrents.tick();

      expect(h.torrent.setFilePriority).toHaveBeenCalledWith(
        'a'.repeat(40),
        [3],
        0,
      );
      expect(h.torrent.start).not.toHaveBeenCalled();
      expect(source.status).toBe('PAUSED');

      await h.acquisition.start(source.id, OWNER);

      expect(h.torrent.start).toHaveBeenCalledWith('a'.repeat(40));
      expect(source.status).toBe('QUEUED');
    });
  });

  describe('Delete', () => {
    it('removes the torrent with its files before any row, withdraws the scan and returns the tracks to MISSING', async () => {
      const { source, audio } = await seeded('READY');

      await expect(h.acquisition.delete(source.id, OWNER)).resolves.toBe(true);

      expect(h.torrent.remove).toHaveBeenCalledWith('a'.repeat(40), true);
      expect(h.convertQueue.withdrawScan).toHaveBeenCalledWith(source.id);
      expect(h.torrent.remove.mock.invocationCallOrder[0]).toBeLessThan(
        h.convertQueue.withdrawScan.mock.invocationCallOrder[0],
      );
      youtubeQueueUntouched();
      expect(existsSync(audio)).toBe(false);
      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(
        false,
      );
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(h.tracks.map((track) => h.track(track.id).status)).toEqual([
        'MISSING',
        'MISSING',
        'MISSING',
      ]);
    });

    it('removes nothing when the torrent client is unreachable', async () => {
      const { source, rows, audio } = await seeded();
      h.torrent.remove.mockRejectedValueOnce(
        new TorrentClientError('down', 502),
      );

      expect(await rejectionKey(h.acquisition.delete(source.id, OWNER))).toBe(
        ERROR_KEYS.TORRENT_CLIENT_REJECTED,
      );

      expect(h.prisma.rows('mediaSource', { id: source.id })).toHaveLength(1);
      expect(
        h.prisma.rows('musicTrackDownload', { mediaSourceId: source.id }),
      ).toHaveLength(rows.length);
      expect(existsSync(audio)).toBe(true);
      expect(h.convertQueue.withdrawScan).not.toHaveBeenCalled();
      expect(h.album.status).toBe('DOWNLOADING');
    });

    it("unwinding the album (last owner's removal, edition switch) removes the torrent too, and nothing when it fails", async () => {
      const { source, audio } = await seeded();
      h.torrent.remove.mockRejectedValueOnce(
        new TorrentClientError('down', 502),
      );

      await expect(
        h.acquisition.unwindForAlbums([h.album.id]),
      ).rejects.toBeDefined();
      expect(h.prisma.rows('mediaSource', { id: source.id })).toHaveLength(1);
      expect(existsSync(audio)).toBe(true);

      await h.acquisition.unwindForAlbums([h.album.id]);

      expect(h.torrent.remove).toHaveBeenLastCalledWith('a'.repeat(40), true);
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
      expect(existsSync(audio)).toBe(false);
    });
  });

  describe('Retry', () => {
    const failed = async (sourceKey: string, rowKey = sourceKey) => {
      const result = await seeded('ERROR', 'ERROR');
      Object.assign(result.source, {
        errorKey: sourceKey,
        downloadUrl: MAGNET,
        scanOrphanCount: 1,
      });
      result.torrent.downloadUrl = MAGNET;
      for (const row of result.rows)
        Object.assign(row, { errorKey: rowKey, retryable: true });
      return result;
    };

    it('re-adds the same release after torrent_no_metadata and restarts the metadata timeout', async () => {
      const { source, rows, torrent } = await failed(
        ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
      );
      torrent.createdAt = new Date(Date.now() - 2 * METADATA_TIMEOUT_MS);

      await h.acquisition.retry(rows[1].id, OWNER);

      expect(h.torrent.add).toHaveBeenCalledWith(
        [MAGNET],
        [`music-album-${h.album.id}`],
        'music',
        {
          folder: source.downloadPath,
          stopCondition: 'MetadataReceived',
        },
      );
      expect(source).toMatchObject({ status: 'PENDING', errorKey: null });
      expect(rowStates(rows)).toEqual(rows.map(() => ['QUEUED', null]));
      youtubeQueueUntouched();

      await h.torrents.tick();

      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(source.status).toBe('PENDING');
    });

    it('keeps the source failed when qBittorrent refuses the re-add', async () => {
      const { source, rows } = await failed(
        ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
      );
      h.torrent.add.mockRejectedValueOnce(new TorrentClientError('down', 502));

      expect(await rejectionKey(h.acquisition.retry(rows[0].id, OWNER))).toBe(
        ERROR_KEYS.TORRENT_CLIENT_REJECTED,
      );

      expect(source).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
      });
      expect(rowStates(rows)).toEqual(
        rows.map(() => ['ERROR', ERROR_KEYS.MUSIC_TORRENT_NO_METADATA]),
      );
    });

    it.each([ERROR_KEYS.MUSIC_SCAN_FAILED, ERROR_KEYS.MUSIC_SCAN_INTERRUPTED])(
      're-runs the scan after %s without downloading again, even with music disabled',
      async (key) => {
        const { source, rows } = await failed(key);
        h.settings.music_enabled = 'false';

        await h.acquisition.retry(rows[0].id, OWNER);

        expect(source).toMatchObject({
          status: 'READY',
          errorKey: null,
          scanStartedAt: null,
          scanOrphanCount: 0,
        });
        expect(rowStates(rows)).toEqual(rows.map(() => ['DOWNLOADING', null]));
        expect(
          h.convertQueue.withdrawScan.mock.invocationCallOrder[0],
        ).toBeLessThan(h.convertQueue.enqueueScan.mock.invocationCallOrder[0]);
        expect(h.convertQueue.enqueueScan).toHaveBeenCalledWith(source.id);
        expect(h.torrent.add).not.toHaveBeenCalled();
        expect(h.torrent.start).not.toHaveBeenCalled();
        youtubeQueueUntouched();
      },
    );

    it('Play on the failed source retries it the same way', async () => {
      const { source } = await failed(ERROR_KEYS.MUSIC_SCAN_FAILED);

      await h.acquisition.start(source.id, OWNER);

      expect(source.status).toBe('READY');
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledWith(source.id);
    });

    it('does nothing for a track that is not in the torrent', async () => {
      const result = await seeded('SCANNED', 'ERROR');
      for (const row of result.rows)
        Object.assign(row, {
          errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
          retryable: false,
        });

      await h.acquisition.retry(result.rows[0].id, OWNER);

      expect(result.source.status).toBe('SCANNED');
      expect(rowStates(result.rows)).toEqual(
        result.rows.map(() => ['ERROR', ERROR_KEYS.MUSIC_NOT_IN_TORRENT]),
      );
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(3);
      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
      youtubeQueueUntouched();
    });
  });

  // Spec 132, REQ-3 NFR-1
  describe('after cleanup retired the torrent', () => {
    it('a Retry on a track of the finished torrent never falls through to the YouTube queue', async () => {
      const result = await seeded('SCANNED', 'ERROR');
      Object.assign(result.torrent, { infoHash: null, retiredAt: new Date() });
      Object.assign(result.rows[0], {
        errorKey: ERROR_KEYS.MUSIC_SCAN_FAILED,
        retryable: true,
      });

      await h.acquisition.retry(result.rows[0].id, OWNER);

      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(3);
      expect(result.rows[0].discardedAt ?? null).toBeNull();
      expect(h.torrent.add).not.toHaveBeenCalled();
      youtubeQueueUntouched();
    });

    it('Delete calls no torrent client and still deletes the folder', async () => {
      const result = await seeded('SCANNED', 'READY');
      Object.assign(result.torrent, { infoHash: null, retiredAt: new Date() });

      await h.acquisition.delete(result.source.id, OWNER);

      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(
        existsSync(join(h.downloadsRoot, result.source.downloadPath)),
      ).toBe(false);
      expect(h.prisma.rows('musicTorrent')).toHaveLength(0);
    });
  });

  // Spec 132, REQ-9 REQ-10 NFR-6 AC-6 AC-7
  describe('a torrent shared by two albums', () => {
    const HASH = 'a'.repeat(40);

    const sharedPair = async (
      status = 'DOWNLOADING',
      rowStatus = 'DOWNLOADING',
    ) => {
      const first = seedMusicTorrentSource(
        h.prisma,
        h.album.id,
        h.tracks.map((track) => track.id),
        rowStatus,
      );
      first.source.status = status;
      const signos = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Signos',
      });
      const signosTracks = [1, 2].map((position) =>
        h.prisma.seed('musicTrack', {
          albumId: signos.id,
          discNumber: 1,
          position,
          title: `Signos ${position}`,
          durationMs: 180_000,
        }),
      );
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: signos.id });
      const second = h.prisma.seed('mediaSource', {
        kind: 'TORRENT_SEARCH',
        status,
        musicAlbumId: signos.id,
        musicTorrentId: first.torrent.id,
        downloadPath: first.torrent.downloadPath,
      });
      const secondRows = signosTracks.map((track) =>
        h.prisma.seed('musicTrackDownload', {
          mediaSourceId: second.id,
          trackId: track.id,
          status: rowStatus,
        }),
      );
      const folder = first.torrent.downloadPath as string;
      const animal = await h.writeDownloaded(
        join(folder, 'Cancion Animal', '01 Track 1.flac'),
      );
      const signosAudio = await h.writeDownloaded(
        join(folder, 'Signos', '01 Signos 1.flac'),
      );
      await h.titleStatus.recomputeMusicAlbum(h.album.id);
      await h.titleStatus.recomputeMusicAlbum(signos.id);
      return {
        torrent: first.torrent,
        first: first.source,
        firstRows: first.rows,
        second,
        secondRows,
        signos,
        folder: join(h.downloadsRoot, folder),
        animal,
        signosAudio,
      };
    };

    it('Stop on one album stops the torrent once and pauses both albums', async () => {
      const pair = await sharedPair();

      await h.acquisition.stop(pair.second.id, OWNER);

      expect(h.torrent.stop).toHaveBeenCalledTimes(1);
      expect(h.torrent.stop).toHaveBeenCalledWith(HASH);
      expect([pair.first.status, pair.second.status]).toEqual([
        'PAUSED',
        'PAUSED',
      ]);
      expect(
        [...pair.firstRows, ...pair.secondRows].map((row) => row.status),
      ).toEqual(Array(5).fill('PAUSED'));
      expect(h.prisma.locks.map((lock) => lock[1])).toEqual([
        h.album.id,
        pair.signos.id,
        pair.signos.id,
      ]);
    });

    it('Play on the other album starts the torrent once and requeues both albums', async () => {
      const pair = await sharedPair('PAUSED', 'PAUSED');

      await h.acquisition.start(pair.first.id, OWNER);

      expect(h.torrent.start).toHaveBeenCalledTimes(1);
      expect(h.torrent.start).toHaveBeenCalledWith(HASH);
      expect([pair.first.status, pair.second.status]).toEqual([
        'QUEUED',
        'QUEUED',
      ]);
      expect(
        [...pair.firstRows, ...pair.secondRows].map((row) => row.status),
      ).toEqual(Array(5).fill('QUEUED'));
      youtubeQueueUntouched();
    });

    it('the first Delete keeps the torrent and the folder, withdrawing only its own scan and conversion scratch', async () => {
      const pair = await sharedPair();
      const input = join(
        pair.torrent.downloadPath,
        'Signos',
        '01 Signos 1.flac',
      );
      Object.assign(pair.secondRows[0], {
        status: 'READY',
        relativePath: input,
        convertStartedAt: new Date(),
      });
      const scratch = await h.writeDownloaded(`${input}.convert.part`);

      await h.acquisition.delete(pair.second.id, OWNER);

      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(h.convertQueue.withdrawScan).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.withdrawScan).toHaveBeenCalledWith(pair.second.id);
      expect(h.convertQueue.publishCancel).toHaveBeenCalledWith(
        pair.secondRows[0].id,
      );
      expect(existsSync(scratch)).toBe(false);
      expect(existsSync(pair.signosAudio)).toBe(true);
      expect(existsSync(pair.animal)).toBe(true);
      expect(h.prisma.rows('musicTorrent')).toHaveLength(1);
      expect(h.prisma.rows('mediaSource', { id: pair.second.id })).toHaveLength(
        0,
      );
      expect(pair.first.status).toBe('DOWNLOADING');
      expect(pair.firstRows.map((row) => row.status)).toEqual(
        Array(3).fill('DOWNLOADING'),
      );
      expect(
        h.prisma
          .rows('musicTrack', { albumId: pair.signos.id })
          .map((track) => track.status),
      ).toEqual(['MISSING', 'MISSING']);
    });

    it('the last Delete removes the torrent with its files, the folder and the torrent row', async () => {
      const pair = await sharedPair();

      await h.acquisition.delete(pair.first.id, OWNER);
      expect(h.torrent.remove).not.toHaveBeenCalled();

      await h.acquisition.delete(pair.second.id, OWNER);

      expect(h.torrent.remove).toHaveBeenCalledTimes(1);
      expect(h.torrent.remove).toHaveBeenCalledWith(HASH, true);
      expect(existsSync(pair.folder)).toBe(false);
      expect(h.prisma.rows('musicTorrent')).toHaveLength(0);
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
    });

    it('unwinding both albums at once removes the torrent exactly once', async () => {
      const pair = await sharedPair();

      await h.acquisition.unwindForAlbums([h.album.id, pair.signos.id]);

      expect(h.torrent.remove).toHaveBeenCalledTimes(1);
      expect(h.torrent.remove).toHaveBeenCalledWith(HASH, true);
      expect(existsSync(pair.folder)).toBe(false);
      expect(h.prisma.rows('musicTorrent')).toHaveLength(0);
    });

    it("joining replaces the album's own finished source on that torrent without removing it", async () => {
      const pair = await sharedPair();
      pair.first.status = 'SCANNED';
      for (const row of pair.firstRows)
        Object.assign(row, {
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
        });
      h.torrent.info.mockResolvedValue([
        { hash: HASH, state: 'downloading', progress: 0.4 },
      ]);

      await h.torrents.addMagnet(h.album.id, MAGNET, false, OWNER);

      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(existsSync(pair.animal)).toBe(true);
      expect(h.prisma.rows('mediaSource', { id: pair.first.id })).toHaveLength(
        0,
      );
      const fresh = h.prisma.rows('mediaSource', { musicAlbumId: h.album.id });
      expect(fresh).toHaveLength(1);
      expect(fresh[0].musicTorrentId).toBe(pair.torrent.id);
      expect(pair.second.status).toBe('DOWNLOADING');
    });

    // Spec 143, REQ-6 REQ-7
    const converting = (
      pair: Awaited<ReturnType<typeof sharedPair>>,
      row: Record<string, any>,
      status = 'READY',
    ) =>
      Object.assign(row, {
        status,
        relativePath: join(pair.torrent.downloadPath, `${row.id}.flac`),
      });

    it("Stop and Play on a scanned album pause and resume only its conversions, never the client", async () => {
      const pair = await sharedPair('SCANNED', 'READY');
      for (const row of [...pair.firstRows, ...pair.secondRows])
        converting(pair, row);

      await h.acquisition.stop(pair.first.id, OWNER);

      expect(pair.firstRows.map((row) => row.status)).toEqual(
        Array(3).fill('PAUSED'),
      );
      expect(pair.secondRows.map((row) => row.status)).toEqual(
        Array(2).fill('READY'),
      );

      await h.acquisition.start(pair.first.id, OWNER);

      expect(pair.firstRows.map((row) => row.status)).toEqual(
        Array(3).fill('READY'),
      );
      expect(h.convertQueue.enqueue.mock.calls).toEqual(
        pair.firstRows.map((row) => [row.id]),
      );
      expect(h.torrent.stop).not.toHaveBeenCalled();
      expect(h.torrent.start).not.toHaveBeenCalled();
      youtubeQueueUntouched();
    });

    it("Play on a held shared torrent leaves another album's paused conversion alone", async () => {
      const pair = await sharedPair('PAUSED', 'PAUSED');
      const row = converting(pair, pair.secondRows[0], 'PAUSED');

      await h.acquisition.start(pair.first.id, OWNER);

      expect(row.status).toBe('PAUSED');
      expect(pair.secondRows[1].status).toBe('QUEUED');
    });

    // Spec 143, REQ-7
    it('a paused conversion does not hold the torrent back from an album that joins it', async () => {
      const pair = await sharedPair('PENDING', 'QUEUED');
      pair.first.status = 'SCANNED';
      converting(pair, pair.firstRows[0], 'PAUSED');
      h.torrent.files.mockResolvedValue([
        file(0, 'Cancion Animal/01 Track 1.flac'),
        file(1, 'Signos/01 Signos 1.flac'),
        file(2, 'Signos/02 Signos 2.flac'),
      ]);

      await h.torrents.tick();

      expect(pair.second.status).toBe('QUEUED');
      expect(h.torrent.start).toHaveBeenCalledWith(HASH);
    });

    it('cleanup keeps the torrent and folder while a paused conversion holds its input', async () => {
      const pair = await sharedPair('SCANNED', 'READY');
      for (const row of [...pair.firstRows, ...pair.secondRows])
        Object.assign(row, { convertedAt: new Date(), filedAt: new Date() });
      Object.assign(converting(pair, pair.firstRows[0], 'PAUSED'), {
        convertedAt: null,
        filedAt: null,
      });

      await h.acquisition.discard(pair.firstRows[1].id, OWNER);

      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(existsSync(pair.folder)).toBe(true);
    });

    describe('cleanup', () => {
      const settle = (pair: Awaited<ReturnType<typeof sharedPair>>) => {
        pair.first.status = 'SCANNED';
        pair.second.status = 'SCANNED';
        for (const row of [...pair.firstRows, ...pair.secondRows])
          Object.assign(row, {
            status: 'READY',
            convertedAt: new Date(),
            filedAt: new Date(),
          });
      };

      it('waits while another sharing album is not scanned yet, even with every one of its tracks discarded', async () => {
        const pair = await sharedPair();
        pair.first.status = 'SCANNED';
        for (const row of pair.firstRows)
          Object.assign(row, {
            status: 'READY',
            convertedAt: new Date(),
            filedAt: new Date(),
          });
        for (const row of pair.secondRows) row.discardedAt = new Date();

        expect(await h.torrentCleanup.finishIfDone(pair.first.id)).toEqual({
          removedTorrent: false,
          deletedFolder: false,
        });
        expect(h.torrent.remove).not.toHaveBeenCalled();
        expect(pair.torrent.retiredAt).toBeNull();
      });

      it('removes the torrent without its files, retires the row and deletes the folder once every album settled', async () => {
        const pair = await sharedPair();
        settle(pair);

        expect(await h.torrentCleanup.finishIfDone(pair.second.id)).toEqual({
          removedTorrent: true,
          deletedFolder: true,
        });
        expect(h.torrent.remove).toHaveBeenCalledWith(HASH, false);
        expect(pair.torrent).toMatchObject({ infoHash: null });
        expect(pair.torrent.retiredAt).not.toBeNull();
        expect(existsSync(pair.folder)).toBe(false);
      });

      it('keeps the folder while an unassigned file is unmatched by every album', async () => {
        const pair = await sharedPair();
        settle(pair);
        pair.first.unmatchedFiles = ['Bonus/01 Bonus.flac'];
        pair.second.unmatchedFiles = ['Bonus/01 Bonus.flac'];

        expect(await h.torrentCleanup.finishIfDone(pair.first.id)).toEqual({
          removedTorrent: true,
          deletedFolder: false,
        });
        expect(existsSync(pair.folder)).toBe(true);
      });

      it('deletes the folder when the unassigned file one album left unmatched was matched by the other', async () => {
        const pair = await sharedPair();
        settle(pair);
        pair.second.unmatchedFiles = ['Bonus/01 Bonus.flac'];

        expect(
          (await h.torrentCleanup.finishIfDone(pair.first.id)).deletedFolder,
        ).toBe(true);
      });

      // Spec 132, REQ-6 REQ-10
      it('keeps the folder for a file the album the user chose for its folder left unmatched, though the folder names the other album', async () => {
        const pair = await sharedPair();
        settle(pair);
        pair.first.unmatchedFiles = ['Signos/99 Extra.flac'];
        pair.torrent.folderAlbums = [{ folder: 'Signos', albumId: h.album.id }];

        expect(
          (await h.torrentCleanup.finishIfDone(pair.first.id)).deletedFolder,
        ).toBe(false);
        expect(existsSync(pair.folder)).toBe(true);
      });

      it("keeps the folder while an album's own folder holds an unmatched file", async () => {
        const pair = await sharedPair();
        settle(pair);
        pair.second.unmatchedFiles = ['Signos/99 Extra.flac'];

        expect(
          (await h.torrentCleanup.finishIfDone(pair.first.id)).deletedFolder,
        ).toBe(false);
        expect(existsSync(pair.folder)).toBe(true);
      });

      it('keeps the folder while a failed track of the other album still needs its input', async () => {
        const pair = await sharedPair();
        settle(pair);
        Object.assign(pair.secondRows[0], {
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_CONVERT_FAILED,
          relativePath: join(
            pair.torrent.downloadPath,
            'Signos',
            '01 Signos 1.flac',
          ),
        });

        expect(
          (await h.torrentCleanup.finishIfDone(pair.first.id)).deletedFolder,
        ).toBe(false);
        expect(existsSync(pair.signosAudio)).toBe(true);
      });
    });
  });

  describe('Discard before the scan', () => {
    it('drops the track from the source without touching the YouTube queue, and its file comes back unmatched', async () => {
      const { source, rows } = await seeded('READY');

      await h.acquisition.discard(rows[0].id, OWNER);

      expect(rows[0].discardedAt).not.toBeNull();
      youtubeQueueUntouched();

      const scanned = (relativePath: string, trackTag: number) => ({
        relativePath,
        readable: true,
        durationMs: 200_000,
        codec: 'flac',
        discTag: null,
        trackTag,
        titleTag: null,
        cueTrackCount: null,
      });
      await h.torrents.scanned(source.id, [
        scanned('Album/01 Track 1.flac', 1),
        scanned('Album/02 Track 2.flac', 2),
        scanned('Album/03 Track 3.flac', 3),
      ]);

      expect(source.status).toBe('SCANNED');
      expect(source.unmatchedFiles).toEqual(['Album/01 Track 1.flac']);
      expect(rows[0].status).toBe('DOWNLOADING');
      expect([rows[1].status, rows[2].status]).toEqual(['READY', 'READY']);
    });
  });
});
