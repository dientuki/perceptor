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
import { MusicScannedFileInput } from './dto/music-scanned-file.input';

const flac = (
  relativePath: string,
  overrides: Partial<MusicScannedFileInput> = {},
): MusicScannedFileInput => ({
  relativePath,
  readable: true,
  durationMs: 200_000,
  codec: 'flac',
  discTag: null,
  trackTag: null,
  titleTag: null,
  cueTrackCount: null,
  ...overrides,
});

// This suite exists because every step between a finished music torrent and its conversion fails
// with no error anywhere (Spec 131, REQ-7 REQ-8 REQ-9 NFR-3 NFR-4): a second `torrentCompleted`
// that re-enqueues the scan runs it twice and converts every track twice; a second
// `musicTorrentScanned` (the worker retries an unacknowledged report) that re-matches converts the
// album again over files already being filed; a CUE image that reaches matching is filed as one
// 45-minute "track 1"; a covered track that no file matched and is left in DOWNLOADING keeps the
// album active forever, blocking every later acquisition; a scan orphaned by a worker crash that is
// never requeued sits in READY forever, and one requeued every boot loops on a file that kills
// the worker; and a folder deleted while it still holds an unmatched file or the input of a failed
// conversion destroys the user's only copy, while one kept forever because the torrent row was
// retired (Spec 132, REQ-10) fills the downloads root. The rows live in the in-memory Prisma fake, the
// torrent client and the queues are recording doubles, and the downloads root is a real `mkdtemp`
// directory, because the last class of bug is a real recursive delete.
describe('MusicTorrentService completion and scan', () => {
  let h: MusicHarness;

  const TITLES = [
    'Un millón de años luz',
    'Hombre al agua',
    'En el séptimo día',
  ];

  beforeEach(async () => {
    h = await createMusicHarness();
    h.tracks.forEach((track, index) =>
      Object.assign(track, { title: TITLES[index] }),
    );
  });

  afterEach(() => h.cleanup());

  const torrentSource = (status = 'DOWNLOADING', rowStatus = 'DOWNLOADING') => {
    const seeded = seedMusicTorrentSource(
      h.prisma,
      h.album.id,
      h.tracks.map((track) => track.id),
      rowStatus,
    );
    seeded.source.status = status;
    return seeded;
  };
  const rowOf = (index: number) => h.liveOf(h.tracks[index].id);
  const wholeAlbum = () => [
    flac('Album/01 Un millon de anos luz.flac', { trackTag: 1 }),
    flac('Album/02 Hombre al agua.flac', { trackTag: 2 }),
    flac('Album/03 En el septimo dia.flac', { trackTag: 3 }),
  ];

  describe('completion', () => {
    it('stops the torrent, marks the source READY and enqueues one scan, however often qBittorrent reports it', async () => {
      const { source, torrent } = torrentSource();

      await h.torrents.completedTorrent(torrent.id);
      const again = await h.torrents.completedTorrent(torrent.id);

      expect(source.status).toBe('READY');
      expect(again).toMatch(/^already processed/);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledWith(source.id);
      expect(h.torrent.stop).toHaveBeenCalledTimes(1);
      expect(h.torrent.stop).toHaveBeenCalledWith(torrent.infoHash);
      expect(
        h.tracks.map((_track, index) => [
          rowOf(index).status,
          rowOf(index).progress,
        ]),
      ).toEqual([
        ['DOWNLOADING', 1],
        ['DOWNLOADING', 1],
        ['DOWNLOADING', 1],
      ]);
    });

    it('still enqueues the scan when qBittorrent refuses to stop the torrent', async () => {
      const { source, torrent } = torrentSource();
      h.torrent.stop.mockRejectedValueOnce(new TorrentClientError('down', 500));

      await h.torrents.completedTorrent(torrent.id);

      expect(source.status).toBe('READY');
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledWith(source.id);
    });

    it('ignores a late completion of a source waiting for its file selection', async () => {
      const { source, torrent } = torrentSource('PENDING', 'QUEUED');

      await h.torrents.completedTorrent(torrent.id);

      expect(source.status).toBe('PENDING');
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
    });
  });

  // Spec 170, REQ-5
  describe('backfill', () => {
    it('never scans a READY one-track upload source: it has no files to match', async () => {
      const track = h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'READY',
        musicAlbumId: h.album.id,
        musicTrackId: h.tracks[0].id,
      });
      const album = h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'READY',
        musicAlbumId: h.album.id,
      });

      await expect(h.torrents.backfillScans()).resolves.toBe(1);

      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledWith(album.id);
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalledWith(track.id);
    });
  });

  describe('scan details', () => {
    it('lists only the selected audio and .cue files, relative to the source folder', async () => {
      const { source } = torrentSource('READY');
      h.torrent.files.mockResolvedValue([
        {
          index: 0,
          name: 'Album/01 Hombre al agua.flac',
          size: 1,
          priority: 1,
          progress: 1,
        },
        {
          index: 1,
          name: 'Album/album.cue',
          size: 1,
          priority: 1,
          progress: 1,
        },
        {
          index: 2,
          name: 'Album/cover.jpg',
          size: 1,
          priority: 1,
          progress: 1,
        },
        { index: 3, name: 'Other/01.flac', size: 1, priority: 0, progress: 0 },
      ]);

      const details = await h.torrents.scanDetails(source.id);

      expect(details).toEqual({
        mediaSourceId: source.id,
        inputDir: await h.files.sourceDir(source.downloadPath),
        files: ['Album/01 Hombre al agua.flac', 'Album/album.cue'],
      });
    });

    it('answers download_gone for a deleted source or one not waiting for a scan', async () => {
      const { source } = torrentSource('DOWNLOADING');

      expect(await rejectionKey(h.torrents.scanDetails(source.id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(
        await rejectionKey(h.torrents.scanned(source.id + 1000, wholeAlbum())),
      ).toBe(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
    });
  });

  describe('matching', () => {
    it('records each matched file on its row and enqueues one conversion per row, once even if reported twice', async () => {
      const { source } = torrentSource('READY');

      await expect(h.torrents.scanned(source.id, wholeAlbum())).resolves.toBe(
        true,
      );
      await expect(h.torrents.scanned(source.id, wholeAlbum())).resolves.toBe(
        true,
      );

      expect(source.status).toBe('SCANNED');
      expect(source.unmatchedFiles).toEqual([]);
      expect(rowOf(0)).toMatchObject({
        status: 'READY',
        relativePath: join(
          source.downloadPath,
          'Album/01 Un millon de anos luz.flac',
        ),
        audioContainer: 'flac',
        audioCodec: 'flac',
        durationMs: 200_000,
      });
      // Spec 136, REQ-1a REQ-2
      expect(rowOf(0).sourcePath).toBe('Album/01 Un millon de anos luz.flac');
      expect(rowOf(0).downloadedAt).toBeInstanceOf(Date);
      expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(3);
      expect(h.convertQueue.enqueue.mock.calls.map(([id]) => id)).toEqual(
        h.tracks.map((_t, index) => rowOf(index).id),
      );
      expect(h.track(h.tracks[0].id).status).toBe('ENCODING');
    });

    it('fails a covered track no file matched as not_in_torrent and lists the bonus file as unmatched', async () => {
      const { source } = torrentSource('READY');

      await h.torrents.scanned(source.id, [
        flac('Album/01 Un millon de anos luz.flac', { trackTag: 1 }),
        flac('Album/02 Hombre al agua.flac', { trackTag: 2 }),
        flac('Album/04 Bonus.flac', { trackTag: 4, durationMs: 150_000 }),
      ]);

      expect(rowOf(2)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
        retryable: false,
      });
      expect(source.unmatchedFiles).toEqual(['Album/04 Bonus.flac']);
      expect(source.status).toBe('SCANNED');
      expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(2);
    });

    it('stores each unmatched file with its reported duration and whether it is an image', async () => {
      const { source } = torrentSource('READY');

      await h.torrents.scanned(source.id, [
        flac('Album/01 Un millon de anos luz.flac', { trackTag: 1 }),
        flac('Album/02 Hombre al agua.flac', { trackTag: 2 }),
        flac('Album/04 Bonus.flac', { trackTag: 4, durationMs: 150_000 }),
      ]);

      expect(source.unmatchedFileFacts).toEqual([
        { path: 'Album/04 Bonus.flac', durationMs: 150_000, image: false },
      ]);
    });

    it('ignores a discarded row, so the file it would have received stays unmatched', async () => {
      const { source } = torrentSource('READY');
      rowOf(2).discardedAt = new Date();

      await h.torrents.scanned(source.id, wholeAlbum());

      expect(source.unmatchedFiles).toEqual([
        'Album/03 En el septimo dia.flac',
      ]);
      expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(2);
    });

    it('fails the whole source with cue_image_unsupported before matching anything', async () => {
      const { source } = torrentSource('READY');

      await h.torrents.scanned(source.id, [
        flac('Album/Album.ape', {
          durationMs: 600_000,
          codec: 'ape',
          cueTrackCount: 3,
        }),
        flac('Album/Album.cue'),
      ]);

      expect(source).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_CUE_IMAGE_UNSUPPORTED,
      });
      expect(
        h.tracks.map((_t, index) => [
          rowOf(index).status,
          rowOf(index).errorKey,
          rowOf(index).relativePath,
        ]),
      ).toEqual(
        h.tracks.map(() => [
          'ERROR',
          ERROR_KEYS.MUSIC_CUE_IMAGE_UNSUPPORTED,
          null,
        ]),
      );
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
      await expect(h.torrents.scanned(source.id, wholeAlbum())).resolves.toBe(
        true,
      );
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
    });

    // Spec 141, REQ-4 REQ-8 AC-6
    it('writes each matched row the image and its segment, listing an image with a bonus entry once as unmatched', async () => {
      const { source } = torrentSource('READY');

      await h.torrents.scanned(source.id, [
        flac('Album/Album.flac', {
          durationMs: 900_000,
          cueTrackCount: 4,
          cueTracks: [...TITLES, 'Bonus'].map((title, index) => ({
            number: index + 1,
            title,
            startFrame: index * 15_000,
            endFrame: index === 3 ? null : (index + 1) * 15_000,
            durationMs: 200_000,
          })),
        }),
        flac('Album/Album.cue'),
      ]);

      expect(h.tracks.map((_t, index) => rowOf(index))).toEqual(
        h.tracks.map((_t, index) =>
          expect.objectContaining({
            status: 'READY',
            relativePath: join(source.downloadPath, 'Album/Album.flac'),
            sourcePath: 'Album/Album.flac',
            durationMs: 200_000,
            cueTrackNumber: index + 1,
            cueStartFrame: index * 15_000,
            cueEndFrame: (index + 1) * 15_000,
          }),
        ),
      );
      expect(source.status).toBe('SCANNED');
      expect(source.unmatchedFiles).toEqual(['Album/Album.flac']);
      expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(3);
    });

    it('fails a FLAC image that cannot be cut with cue_invalid, converting nothing', async () => {
      const { source } = torrentSource('READY');

      await h.torrents.scanned(source.id, [
        flac('Album/Album.flac', { cueTrackCount: 3 }),
      ]);

      expect(source).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_CUE_INVALID,
      });
      expect(rowOf(0)).toMatchObject({
        errorKey: ERROR_KEYS.MUSIC_CUE_INVALID,
        retryable: false,
      });
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
    });

    it('fails the source with torrent_no_match when nothing matched, keeping every file listed', async () => {
      const { source } = torrentSource('READY');

      await h.torrents.scanned(source.id, [
        flac('x.flac', { durationMs: 30_000 }),
        flac('y.flac', { readable: false }),
      ]);

      expect(source).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_MATCH,
      });
      expect(source.unmatchedFiles).toEqual(['x.flac', 'y.flac']);
      expect(rowOf(0)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
      });
      expect(h.album.status).toBe('ERROR');
    });

    it('fails the scan, retryably, when a reported path escapes the source folder', async () => {
      const { source } = torrentSource('READY');

      await expect(
        h.torrents.scanned(source.id, [
          flac('../../escape.flac', { trackTag: 1 }),
        ]),
      ).rejects.toBeDefined();

      expect(source).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_SCAN_FAILED,
      });
      expect(rowOf(0)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_SCAN_FAILED,
        retryable: true,
      });
    });
  });

  describe('scan failure and crash recovery', () => {
    it('records a worker failure retryably on the source and its rows, idempotently, keeping the torrent', async () => {
      const { source } = torrentSource('READY');

      await h.torrents.scanFailed(source.id, ERROR_KEYS.MUSIC_SCAN_FAILED);
      await expect(
        h.torrents.scanFailed(source.id, ERROR_KEYS.MUSIC_SCAN_FAILED),
      ).resolves.toBe(true);

      expect(source).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_SCAN_FAILED,
      });
      expect(rowOf(1)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_SCAN_FAILED,
        retryable: true,
      });
      expect(h.torrent.remove).not.toHaveBeenCalled();
    });

    it('requeues an orphaned scan once, then fails it with scan_interrupted', async () => {
      const { source } = torrentSource('READY');
      await h.torrents.scanStarted(source.id);

      await h.torrents.reconcileOrphans();

      expect(source).toMatchObject({
        status: 'READY',
        scanStartedAt: null,
        scanOrphanCount: 1,
      });
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);

      await h.torrents.scanStarted(source.id);
      await h.torrents.reconcileOrphans();

      expect(source).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_SCAN_INTERRUPTED,
        scanOrphanCount: 2,
      });
      expect(rowOf(0)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_SCAN_INTERRUPTED,
        retryable: true,
      });
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);
    });

    it('leaves a READY scan nobody started alone at worker boot', async () => {
      const { source } = torrentSource('READY');

      await h.torrents.reconcileOrphans();

      expect(source).toMatchObject({ status: 'READY', scanOrphanCount: 0 });
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
    });
  });

  describe('cleanup after the last row', () => {
    const scanAndFile = async (files: MusicScannedFileInput[]) => {
      const { source } = torrentSource('READY');
      for (const file of files)
        await h.writeDownloaded(join(source.downloadPath, file.relativePath));
      await h.torrents.scanned(source.id, files);
      return source;
    };
    const fileRow = (index: number) =>
      Object.assign(rowOf(index), {
        convertedAt: new Date(),
        filedAt: new Date(),
      });

    it('removes the torrent without its files and deletes the folder once every row is filed', async () => {
      const source = await scanAndFile(wholeAlbum());
      [0, 1].forEach(fileRow);

      await h.torrentCleanup.finishIfDone(source.id);
      expect(h.torrent.remove).not.toHaveBeenCalled();

      fileRow(2);
      const outcome = await h.torrentCleanup.finishIfDone(source.id);

      expect(outcome).toEqual({ removedTorrent: true, deletedFolder: true });
      expect(h.torrent.remove).toHaveBeenCalledWith('a'.repeat(40), false);
      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(
        false,
      );
    });

    // Spec 132, REQ-3 REQ-10
    it('retires the torrent row once qBittorrent dropped it, so its hash is free for a new add', async () => {
      const source = await scanAndFile(wholeAlbum());
      [0, 1, 2].forEach(fileRow);

      await h.torrentCleanup.finishIfDone(source.id);

      const [torrent] = h.prisma.rows('musicTorrent');
      expect(torrent.infoHash).toBeNull();
      expect(torrent.retiredAt).toBeInstanceOf(Date);
    });

    // Spec 132, REQ-10 NFR-1
    it('deletes the kept folder on a later call once its last failed input is filed, without removing the torrent again', async () => {
      const source = await scanAndFile(wholeAlbum());
      [0, 1].forEach(fileRow);
      await h.conversion.failed(
        rowOf(2).id,
        ERROR_KEYS.MUSIC_CONVERT_FAILED,
        true,
      );
      expect(h.torrent.remove).toHaveBeenCalledTimes(1);

      Object.assign(rowOf(2), {
        status: 'READY',
        errorKey: null,
        relativePath: null,
      });
      fileRow(2);
      const outcome = await h.torrentCleanup.finishIfDone(source.id);

      expect(outcome).toEqual({ removedTorrent: false, deletedFolder: true });
      expect(h.torrent.remove).toHaveBeenCalledTimes(1);
      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(
        false,
      );
    });

    it('keeps the folder while it holds an unmatched file', async () => {
      const source = await scanAndFile([
        ...wholeAlbum(),
        flac('Album/04 Bonus.flac', { trackTag: 4, durationMs: 150_000 }),
      ]);
      [0, 1, 2].forEach(fileRow);

      const outcome = await h.torrentCleanup.finishIfDone(source.id);

      expect(outcome).toEqual({ removedTorrent: true, deletedFolder: false });
      expect(
        existsSync(
          join(h.downloadsRoot, source.downloadPath, 'Album/04 Bonus.flac'),
        ),
      ).toBe(true);
    });

    it('keeps the folder while a failed conversion still needs its input', async () => {
      const source = await scanAndFile(wholeAlbum());
      [0, 1].forEach(fileRow);

      await h.conversion.failed(
        rowOf(2).id,
        ERROR_KEYS.MUSIC_CONVERT_FAILED,
        true,
      );

      expect(h.torrent.remove).toHaveBeenCalledWith('a'.repeat(40), false);
      expect(
        existsSync(
          join(
            h.downloadsRoot,
            source.downloadPath,
            'Album/03 En el septimo dia.flac',
          ),
        ),
      ).toBe(true);
    });

    it('keeps the folder and the torrent when qBittorrent refuses the removal', async () => {
      const source = await scanAndFile(wholeAlbum());
      [0, 1, 2].forEach(fileRow);
      h.torrent.remove.mockRejectedValueOnce(
        new TorrentClientError('down', 500),
      );

      const outcome = await h.torrentCleanup.finishIfDone(source.id);

      expect(outcome).toEqual({ removedTorrent: false, deletedFolder: false });
      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(true);
    });

    it('never touches a YouTube source', async () => {
      const youtube = h.prisma.seed('mediaSource', {
        kind: 'YOUTUBE_MUSIC',
        status: 'QUEUED',
        musicAlbumId: h.album.id,
        downloadPath: `music/${h.album.id}`,
      });

      expect(await h.torrentCleanup.finishIfDone(youtube.id)).toEqual({
        removedTorrent: false,
        deletedFolder: false,
      });
      expect(h.torrent.remove).not.toHaveBeenCalled();
    });
  });
});

// This suite exists because a discography shared by several albums scans each album on its own
// (Spec 132, REQ-6 REQ-7 NFR-4 AC-10), and every way that goes wrong is silent: an album handed
// another album's folder probes it for nothing and can fill its tracks from the wrong record; an
// unassigned bonus file that fits a track of two albums is converted and filed twice, once into
// each; a second completion (a join widened the selection) that re-readies an album already
// scanned re-matches it against rows that are no longer pre-scan and fails it as torrent_no_match;
// and a widened selection that finishes without qBittorrent's AutoRun firing again leaves the
// joined album at 100 % in DOWNLOADING forever. Rows live in the in-memory Prisma fake and the
// torrent client is a recording double.
describe('MusicTorrentService on a torrent shared by two albums', () => {
  let h: MusicHarness;
  const ROOT = 'Soda Stereo - Discografia';
  const A_DIR = `${ROOT}/1990 - Cancion Animal [FLAC]`;
  const B_DIR = `${ROOT}/1992 - Dynamo [FLAC]`;
  const BONUS = `${ROOT}/Bonus/01.flac`;

  beforeEach(async () => {
    h = await createMusicHarness();
    ['Un millón de años luz', 'Hombre al agua', 'En el séptimo día'].forEach(
      (title, index) => Object.assign(h.tracks[index], { title }),
    );
  });

  afterEach(() => h.cleanup());

  const share = (statusA = 'DOWNLOADING', statusB = 'DOWNLOADING') => {
    const a = seedMusicTorrentSource(
      h.prisma,
      h.album.id,
      h.tracks.map((track) => track.id),
      'DOWNLOADING',
    );
    a.source.status = statusA;
    const albumB = h.prisma.seed('musicAlbum', {
      artistId: h.artist.id,
      title: 'Dynamo',
    });
    h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: albumB.id });
    const tracksB = ['Primavera 0', 'Toma la ruta', 'Luna roja'].map(
      (title, index) =>
        h.prisma.seed('musicTrack', {
          albumId: albumB.id,
          discNumber: 1,
          position: index + 1,
          title,
          durationMs: 200_000,
        }),
    );
    const sourceB = h.prisma.seed('mediaSource', {
      kind: 'TORRENT_SEARCH',
      status: statusB,
      musicAlbumId: albumB.id,
      musicTorrentId: a.torrent.id,
      releaseTitle: a.source.releaseTitle,
      downloadPath: a.source.downloadPath,
    });
    tracksB.forEach((track) =>
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: sourceB.id,
        trackId: track.id,
        status: 'DOWNLOADING',
      }),
    );
    return { ...a, sourceA: a.source, sourceB, albumB, tracksB };
  };
  const liveRow = (trackId: number) => h.liveOf(trackId);
  const listed = (name: string, index: number, priority = 1) => ({
    index,
    name,
    size: 1,
    priority,
    progress: 1,
  });

  describe('scan details', () => {
    it("hands each album its own folder's files plus the unassigned ones, never the other album's", async () => {
      const { sourceA, sourceB } = share('READY', 'READY');
      h.torrent.files.mockResolvedValue([
        listed(`${A_DIR}/01 Un millon de anos luz.flac`, 0),
        listed(`${A_DIR}/album.cue`, 1),
        listed(`${B_DIR}/01 Primavera 0.flac`, 2),
        listed(BONUS, 3),
        listed(`${ROOT}/cover.jpg`, 4),
      ]);

      const detailsA = await h.torrents.scanDetails(sourceA.id);
      const detailsB = await h.torrents.scanDetails(sourceB.id);

      expect(detailsA.files).toEqual([
        `${A_DIR}/01 Un millon de anos luz.flac`,
        `${A_DIR}/album.cue`,
        BONUS,
      ]);
      expect(detailsB.files).toEqual([`${B_DIR}/01 Primavera 0.flac`, BONUS]);
    });

    // Spec 132, REQ-6 REQ-7 AC-15
    it('hands a folder to the album the user chose for it, not the one its name gives', async () => {
      const { sourceA, sourceB, torrent } = share('READY', 'READY');
      torrent.folderAlbums = [{ folder: B_DIR, albumId: h.album.id }];
      h.torrent.files.mockResolvedValue([
        listed(`${A_DIR}/01 Un millon de anos luz.flac`, 0),
        listed(`${B_DIR}/01 Primavera 0.flac`, 1),
        listed(BONUS, 2),
      ]);

      const detailsA = await h.torrents.scanDetails(sourceA.id);
      const detailsB = await h.torrents.scanDetails(sourceB.id);

      expect(detailsA.files).toEqual([
        `${A_DIR}/01 Un millon de anos luz.flac`,
        `${B_DIR}/01 Primavera 0.flac`,
        BONUS,
      ]);
      expect(detailsB.files).toEqual([BONUS]);
    });

    it('narrows the folder walk the same way when qBittorrent cannot list the files', async () => {
      const { sourceA } = share('READY', 'READY');
      h.torrent.files.mockRejectedValue(new TorrentClientError('down', 500));
      for (const path of [
        `${A_DIR}/01 Un millon de anos luz.flac`,
        `${B_DIR}/01 Primavera 0.flac`,
        BONUS,
      ])
        await h.writeDownloaded(join(sourceA.downloadPath, path));

      const details = await h.torrents.scanDetails(sourceA.id);

      expect(details.files).toEqual([
        `${A_DIR}/01 Un millon de anos luz.flac`,
        BONUS,
      ]);
    });
  });

  describe('matching an unassigned file', () => {
    // Spec 132, AC-10
    const reportA = () => [
      flac(BONUS, { trackTag: 1 }),
      flac(`${A_DIR}/02 Hombre al agua.flac`, { trackTag: 2 }),
      flac(`${A_DIR}/03 En el septimo dia.flac`, { trackTag: 3 }),
    ];
    const reportB = () => [
      flac(BONUS, { trackTag: 1 }),
      flac(`${B_DIR}/02 Toma la ruta.flac`, { trackTag: 2 }),
      flac(`${B_DIR}/03 Luna roja.flac`, { trackTag: 3 }),
    ];

    // Spec 141, REQ-4
    it('leaves a contested entry of an unassigned image to neither album and cuts the others', async () => {
      const { sourceA, sourceB, tracksB } = share('READY', 'READY');
      const image = (titles: string[]) =>
        flac(BONUS, {
          durationMs: 900_000,
          cueTrackCount: titles.length,
          cueTracks: titles.map((title, index) => ({
            number: index === 0 ? 1 : index + 11,
            title,
            startFrame: index * 15_000,
            durationMs: 200_000,
          })),
        });
      const report = () => [
        image(['Intro', h.tracks[1].title, h.tracks[2].title]),
      ];

      await h.torrents.scanned(sourceA.id, report());
      await h.torrents.scanned(sourceB.id, report());

      expect(liveRow(h.tracks[0].id).errorKey).toBe(
        ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
      );
      expect(liveRow(tracksB[0].id).errorKey).toBe(
        ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
      );
      expect(liveRow(h.tracks[1].id).cueTrackNumber).toBe(12);
      expect(liveRow(h.tracks[2].id).cueTrackNumber).toBe(13);
      expect(sourceA.unmatchedFiles).toEqual([BONUS]);
    });

    it('matches an unassigned file both albums would take to neither, and lists it unmatched on both', async () => {
      const { sourceA, sourceB, tracksB } = share('READY', 'READY');

      await h.torrents.scanned(sourceA.id, reportA());
      await h.torrents.scanned(sourceB.id, reportB());

      expect(sourceA.unmatchedFiles).toEqual([BONUS]);
      expect(sourceB.unmatchedFiles).toEqual([BONUS]);
      expect(liveRow(h.tracks[0].id)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
        relativePath: null,
      });
      expect(liveRow(tracksB[0].id)).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
        relativePath: null,
      });
      expect(sourceA.status).toBe('SCANNED');
      expect(sourceB.status).toBe('SCANNED');
      expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(4);
    });

    it('still matches an unassigned file only one album would take', async () => {
      const { sourceA } = share('READY', 'READY');

      await h.torrents.scanned(sourceA.id, [
        flac(`${ROOT}/Bonus/track.flac`, { titleTag: 'Un millón de años luz' }),
        ...reportA().slice(1),
      ]);

      expect(sourceA.unmatchedFiles).toEqual([]);
      expect(liveRow(h.tracks[0].id)).toMatchObject({
        status: 'READY',
        relativePath: join(sourceA.downloadPath, `${ROOT}/Bonus/track.flac`),
      });
    });

    it("never contests a file inside the album's own folder", async () => {
      const { sourceA } = share('READY', 'READY');

      await h.torrents.scanned(sourceA.id, [
        flac(`${A_DIR}/01 Un millon de anos luz.flac`, { trackTag: 1 }),
        ...reportA().slice(1),
      ]);

      expect(sourceA.unmatchedFiles).toEqual([]);
      expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(3);
    });
  });

  describe('a second completion', () => {
    it('readies and scans only the albums not scanned yet, leaving a scanned one as it was', async () => {
      const { sourceA, sourceB, torrent } = share('SCANNED', 'DOWNLOADING');
      sourceA.unmatchedFiles = [];

      await h.torrents.completedTorrent(torrent.id);

      expect(sourceA).toMatchObject({ status: 'SCANNED', unmatchedFiles: [] });
      expect(sourceB.status).toBe('READY');
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledWith(sourceB.id);
      expect(h.torrent.stop).toHaveBeenCalledTimes(1);
      expect(liveRow(h.tracks[0].id).status).toBe('DOWNLOADING');
    });

    it('enqueues nothing once every sharing album was scanned', async () => {
      const { torrent } = share('SCANNED', 'SCANNED');

      const outcome = await h.torrents.completedTorrent(torrent.id);

      expect(outcome).toMatch(/^already processed/);
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
      expect(h.torrent.stop).not.toHaveBeenCalled();
    });
  });

  describe('completion seen by the progress sync', () => {
    const live = (progress: number, state = 'READY') =>
      h.torrent.info.mockResolvedValue([
        {
          hash: 'a'.repeat(40),
          state,
          rawState: state === 'READY' ? 'stalledUP' : 'downloading',
          progress,
          dlspeed: 0,
        },
      ]);

    it('completes a finished torrent whose joined album is still downloading, without AutoRun', async () => {
      const { sourceA, sourceB } = share('SCANNED', 'QUEUED');
      live(1);

      await h.torrents.tick();

      expect(sourceA.status).toBe('SCANNED');
      expect(sourceB.status).toBe('READY');
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledWith(sourceB.id);
    });

    it('completes the torrent once however many of its albums are still downloading', async () => {
      const { sourceA, sourceB } = share('DOWNLOADING', 'DOWNLOADING');
      live(1);

      await h.torrents.tick();

      expect([sourceA.status, sourceB.status]).toEqual(['READY', 'READY']);
      expect(h.torrent.stop).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(2);
    });

    it('leaves a torrent still downloading alone', async () => {
      const { sourceB } = share('SCANNED', 'DOWNLOADING');
      live(0.5, 'DOWNLOADING');

      await h.torrents.tick();

      expect(sourceB.status).toBe('DOWNLOADING');
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
    });
  });
});
