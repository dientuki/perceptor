import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';
import { MusicScannedFileInput } from './dto/music-scanned-file.input';
import { ERROR_KEYS } from '@/i18n/error-keys';

const flac = (
  relativePath: string,
  trackTag: number,
): MusicScannedFileInput => ({
  relativePath,
  readable: true,
  durationMs: 200_000,
  codec: 'flac',
  discTag: null,
  trackTag,
  titleTag: null,
  cueTrackCount: null,
});

// This suite exists because a music upload session is a source with no torrent, and every music
// path that keys on torrent kinds treats it as foreign without saying so (Spec 147, REQ-5): a scan
// that answers download_gone leaves the closed session READY forever with its files on disk; a
// cleanup that returns early for a source with no torrent row leaves every upload folder in the
// downloads root for good; a cleanup that deletes the folder while a file is still unmatched
// destroys the only copy of it; and a progress tick that picked the session up would ask qBittorrent
// about a hash it never had. The rows live in the in-memory Prisma fake and the downloads root is a
// real mkdtemp directory, because the cleanup is a real recursive delete.
describe('MusicTorrentService on an upload session', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
    ['Un millón de años luz', 'Hombre al agua', 'En el séptimo día'].forEach(
      (title, index) => Object.assign(h.tracks[index], { title }),
    );
  });

  afterEach(() => h.cleanup());

  const upload = (status = 'READY', rowStatus = 'DOWNLOADING') => {
    const downloadPath = `imports/upload-${h.album.id}`;
    const source = h.prisma.seed('mediaSource', {
      kind: 'LOCAL_FOLDER',
      status,
      musicAlbumId: h.album.id,
      downloadPath,
      updatedAt: new Date(),
    });
    const rows = h.tracks.map((track) =>
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: source.id,
        trackId: track.id,
        status: rowStatus,
        progress: 1,
      }),
    );
    return { source, rows, downloadPath };
  };
  const whole = () => [
    flac('01 Un millon de anos luz.flac', 1),
    flac('02 Hombre al agua.flac', 2),
    flac('03 En el septimo dia.flac', 3),
  ];
  const scanAndFile = async (files: MusicScannedFileInput[]) => {
    const seeded = upload();
    for (const file of files)
      await h.writeDownloaded(join(seeded.downloadPath, file.relativePath));
    await h.torrents.scanned(seeded.source.id, files);
    return seeded;
  };
  const fileRows = (rows: Record<string, any>[]) =>
    rows.forEach((row) =>
      Object.assign(row, { convertedAt: new Date(), filedAt: new Date() }),
    );

  it('gives a scan job the files found by walking its folder, with no torrent client call', async () => {
    const { source, downloadPath } = upload();
    await h.writeDownloaded(join(downloadPath, 'Disc/01 a.flac'));
    await h.writeDownloaded(join(downloadPath, 'Disc/album.cue'));
    await h.writeDownloaded(join(downloadPath, 'Disc/cover.jpg'));

    const details = await h.torrents.scanDetails(source.id);

    expect(details.files).toEqual(['Disc/01 a.flac', 'Disc/album.cue']);
    expect(h.torrent.files).not.toHaveBeenCalled();
  });

  it('matches the reported files to the album tracks and enqueues one conversion per row', async () => {
    const { source, rows } = await scanAndFile(whole());

    expect(source.status).toBe('SCANNED');
    expect(rows.map((row) => row.status)).toEqual(['READY', 'READY', 'READY']);
    expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(3);
  });

  it('removes the upload folder once every row is filed, with no torrent client call', async () => {
    const { source, rows, downloadPath } = await scanAndFile(whole());
    fileRows(rows);

    const outcome = await h.torrentCleanup.finishIfDone(source.id);

    expect(outcome).toEqual({ removedTorrent: false, deletedFolder: true });
    expect(existsSync(join(h.downloadsRoot, downloadPath))).toBe(false);
    expect(h.torrent.remove).not.toHaveBeenCalled();
  });

  it('keeps the upload folder while it holds an unmatched file', async () => {
    const { source, rows, downloadPath } = await scanAndFile([
      ...whole(),
      { ...flac('04 Bonus.flac', 4), durationMs: 150_000 },
    ]);
    fileRows(rows);

    const outcome = await h.torrentCleanup.finishIfDone(source.id);

    expect(outcome).toEqual({ removedTorrent: false, deletedFolder: false });
    expect(
      existsSync(join(h.downloadsRoot, downloadPath, '04 Bonus.flac')),
    ).toBe(true);
  });

  it('keeps the upload folder while a row is still being converted', async () => {
    const { source, downloadPath } = await scanAndFile(whole());

    const outcome = await h.torrentCleanup.finishIfDone(source.id);

    expect(outcome.deletedFolder).toBe(false);
    expect(existsSync(join(h.downloadsRoot, downloadPath))).toBe(true);
  });

  it('is not picked up by the progress tick or the torrent controls', async () => {
    const { source } = upload('PENDING', 'QUEUED');
    h.torrent.info.mockResolvedValue([]);

    await h.torrents.tick();

    expect(h.torrent.add).not.toHaveBeenCalled();
    expect(h.torrent.remove).not.toHaveBeenCalled();
    expect(source.status).toBe('PENDING');
    expect(await rejectionKey(h.torrents.files(source.id, OWNER))).toBe(
      ERROR_KEYS.MUSIC_TORRENT_SELECTION_CLOSED,
    );
  });

  // Spec 172, REQ-6: a disc upload is scanned as one disc, so the album's second disc must not make
  // the matcher expect disc numbers in names that never carried one.
  describe('a disc upload of a two-disc album', () => {
    const seedDisc2 = () => {
      const tracks = Array.from({ length: 12 }, (_, index) =>
        h.prisma.seed('musicTrack', {
          albumId: h.album.id,
          discNumber: 2,
          position: index + 1,
          title: `Disc two song ${index + 1}`,
          titleOverride: null,
          durationMs: 200_000,
        }),
      );
      const source = h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'READY',
        musicAlbumId: h.album.id,
        musicDiscNumber: 2,
        downloadPath: `imports/disc-${h.album.id}`,
        updatedAt: new Date(),
      });
      const rows = tracks.map((track) =>
        h.prisma.seed('musicTrackDownload', {
          mediaSourceId: source.id,
          trackId: track.id,
          status: 'DOWNLOADING',
          progress: 1,
        }),
      );
      return { tracks, source, rows };
    };

    it('matches untagged 01..12 files to the twelve tracks of its disc and none of the other disc', async () => {
      const { tracks, source, rows } = seedDisc2();
      const files = tracks.map((_, index) =>
        flac(`${String(index + 1).padStart(2, '0')} Song.flac`, index + 1),
      );
      for (const file of files)
        await h.writeDownloaded(join(source.downloadPath, file.relativePath));

      await h.torrents.scanned(source.id, files);

      expect(rows.map((row) => row.status)).toEqual(rows.map(() => 'READY'));
      expect(source.status).toBe('SCANNED');
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(12);
      expect(
        h.prisma
          .rows('musicTrackDownload')
          .some((row) => h.tracks.some((track) => track.id === row.trackId)),
      ).toBe(false);
    });
  });
});
