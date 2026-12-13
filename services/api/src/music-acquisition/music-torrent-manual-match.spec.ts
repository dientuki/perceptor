import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from './testing/music-harness';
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

// This suite exists because a manual match is the one path that files a song nobody checked
// (Spec 165, REQ-6): an assignment that accepts a file another track already holds, a file the
// scan listed as a disc image, or a track that is not waiting for one files the wrong song as
// COMPLETED with no error anywhere; one that writes half a batch leaves a file feeding two tracks;
// one that drifts from the automatic match's row (no `sourcePath`, wrong `relativePath`) converts
// or tags the wrong file, or leaves `PERCEPTOR_SOURCE` empty; one that forgets the other album of a
// shared torrent lets its owner assign the same file again; and one that lets the folder go
// before the conversion read its input destroys the only copy. Rows live in the in-memory Prisma
// fake and the downloads root is a real `mkdtemp` directory, because the missing-file and folder
// cases are real filesystem state.
describe('MusicTorrentService.assignFiles', () => {
  let h: MusicHarness;

  const DIR = 'Album';
  const ODD = `${DIR}/13. Odd Name.flac`;
  const BONUS = `${DIR}/Bonus.flac`;

  beforeEach(async () => {
    h = await createMusicHarness();
    ['Un millón de años luz', 'Hombre al agua', 'En el séptimo día'].forEach(
      (title, index) => Object.assign(h.tracks[index], { title }),
    );
  });

  afterEach(() => h.cleanup());

  const scannedSource = async (
    extra: MusicScannedFileInput[] = [
      flac(ODD, { durationMs: 123_000 }),
      flac(BONUS, { durationMs: 99_000, trackTag: 9 }),
    ],
  ) => {
    const rows = h.tracks.map((track) =>
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: 0,
        trackId: track.id,
        status: 'DOWNLOADING',
      }),
    );
    const torrent = h.prisma.seed('musicTorrent', {
      infoHash: 'a'.repeat(40),
      releaseTitle: 'Release',
      downloadPath: 'dl-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const source = h.prisma.seed('mediaSource', {
      kind: 'TORRENT_SEARCH',
      status: 'READY',
      musicAlbumId: h.album.id,
      musicTorrentId: torrent.id,
      releaseTitle: 'Release',
      downloadPath: 'dl-1',
    });
    rows.forEach((row) => (row.mediaSourceId = source.id));
    const files = [
      flac(`${DIR}/01 Un millon de anos luz.flac`, { trackTag: 1 }),
      flac(`${DIR}/02 Hombre al agua.flac`, { trackTag: 2 }),
      ...extra,
    ];
    for (const file of files)
      await h.writeDownloaded(join('dl-1', file.relativePath));
    await h.torrents.scanned(source.id, files);
    h.convertQueue.enqueue.mockClear();
    h.titleStatus.recomputeMusicAlbum.mockClear();
    return { source, torrent, rows, thirdRow: rows[2] };
  };

  const snapshot = () =>
    JSON.stringify([
      h.prisma.rows('mediaSource'),
      h.prisma.rows('musicTrackDownload'),
    ]);
  const third = () => h.tracks[2].id;
  const assign = (
    sourceId: number,
    pairs: { path: string; trackId: number }[],
    userId = OWNER,
  ) => h.torrents.assignFiles(sourceId, pairs, userId);

  describe('what an assignment leaves behind', () => {
    it('writes the same row an automatic match writes for the same file, plus matchedByHand', async () => {
      const { source, rows } = await scannedSource();
      expect(rows[2]).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
      });

      await assign(source.id, [{ path: ODD, trackId: third() }]);

      const matched = h.liveOf(h.tracks[0].id);
      const byHand = h.liveOf(third());
      expect(byHand).toMatchObject({
        status: 'READY',
        progress: 1,
        errorKey: null,
        retryable: false,
        audioContainer: 'flac',
        durationMs: 123_000,
        sourcePath: ODD,
        relativePath: join(source.downloadPath, ODD),
        matchedByHand: true,
      });
      expect(byHand.downloadedAt).toBeInstanceOf(Date);
      expect(matched.sourcePath).toBe(`${DIR}/01 Un millon de anos luz.flac`);
      expect(matched.relativePath).toBe(
        join(source.downloadPath, `${DIR}/01 Un millon de anos luz.flac`),
      );
      for (const key of [
        'status',
        'progress',
        'audioContainer',
        'errorKey',
        'retryable',
      ])
        expect(byHand[key]).toEqual(matched[key]);
      expect(matched.matchedByHand).toBeUndefined();
    });

    it('enqueues one conversion per assigned row and recomputes the album', async () => {
      const { source, rows } = await scannedSource();
      Object.assign(rows[1], {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
      });

      await assign(source.id, [
        { path: ODD, trackId: third() },
        { path: BONUS, trackId: h.tracks[1].id },
      ]);

      expect(h.convertQueue.enqueue.mock.calls.map(([id]) => id)).toEqual([
        rows[2].id,
        rows[1].id,
      ]);
      expect(h.titleStatus.recomputeMusicAlbum).toHaveBeenCalledWith(
        h.album.id,
      );
    });

    it('takes the assigned files out of the list and the facts, leaving the others', async () => {
      const { source } = await scannedSource();
      expect(source.unmatchedFiles).toEqual([ODD, BONUS]);

      const download = await assign(source.id, [
        { path: ODD, trackId: third() },
      ]);

      expect(source.unmatchedFiles).toEqual([BONUS]);
      expect(source.unmatchedFileFacts).toEqual([
        { path: BONUS, durationMs: 99_000, image: false },
      ]);
      expect(download.unmatchedFiles).toEqual([BONUS]);
    });

    it('reads SCANNED again after a source that matched nothing gets one file', async () => {
      const { source, rows } = await scannedSource();
      Object.assign(source, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_MATCH,
      });
      Object.assign(rows[0], {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
      });

      await assign(source.id, [{ path: ODD, trackId: third() }]);

      expect(source.status).toBe('SCANNED');
      expect(source.errorKey).toBeNull();
    });

    it('keeps the download folder while the assigned file still has to be converted', async () => {
      const { source, rows } = await scannedSource([
        flac(ODD, { durationMs: 123_000 }),
      ]);
      [0, 1].forEach((index) =>
        Object.assign(rows[index], {
          convertedAt: new Date(),
          filedAt: new Date(),
        }),
      );

      await assign(source.id, [{ path: ODD, trackId: third() }]);
      const outcome = await h.torrentCleanup.finishIfDone(source.id);

      expect(outcome.deletedFolder).toBe(false);
      expect(existsSync(join(h.downloadsRoot, source.downloadPath, ODD))).toBe(
        true,
      );
    });
  });

  describe('refusals write nothing', () => {
    const refused = async (
      key: string,
      call: () => Promise<unknown>,
      before: string,
    ) => {
      expect(await rejectionKey(call())).toBe(key);
      expect(snapshot()).toBe(before);
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
    };

    it('refuses an empty list', async () => {
      const { source } = await scannedSource();
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_INVALID,
        () => assign(source.id, []),
        snapshot(),
      );
    });

    it('refuses a repeated path', async () => {
      const { source, rows } = await scannedSource();
      Object.assign(rows[1], {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
      });
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_INVALID,
        () =>
          assign(source.id, [
            { path: ODD, trackId: third() },
            { path: ODD, trackId: h.tracks[1].id },
          ]),
        snapshot(),
      );
    });

    it('refuses a repeated track', async () => {
      const { source } = await scannedSource();
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_INVALID,
        () =>
          assign(source.id, [
            { path: ODD, trackId: third() },
            { path: BONUS, trackId: third() },
          ]),
        snapshot(),
      );
    });

    it('refuses a path the scan never listed as unmatched', async () => {
      const { source } = await scannedSource();
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_FILE_UNAVAILABLE,
        () =>
          assign(source.id, [
            { path: `${DIR}/01 Un millon de anos luz.flac`, trackId: third() },
          ]),
        snapshot(),
      );
    });

    it('refuses a file the scan flagged as a disc image', async () => {
      const { source } = await scannedSource();
      source.unmatchedFiles = [...source.unmatchedFiles, `${DIR}/Disc.flac`];
      source.unmatchedFileFacts = [
        ...source.unmatchedFileFacts,
        { path: `${DIR}/Disc.flac`, durationMs: 2_700_000, image: true },
      ];
      await h.writeDownloaded(join('dl-1', `${DIR}/Disc.flac`));
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_FILE_UNAVAILABLE,
        () =>
          assign(source.id, [{ path: `${DIR}/Disc.flac`, trackId: third() }]),
        snapshot(),
      );
    });

    it('refuses a file a track of a sharing album already holds', async () => {
      const { source, torrent } = await scannedSource();
      const other = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Other',
      });
      const otherTrack = h.prisma.seed('musicTrack', {
        albumId: other.id,
        discNumber: 1,
        position: 1,
        title: 'Other track',
        durationMs: 1,
      });
      const otherSource = h.prisma.seed('mediaSource', {
        kind: 'TORRENT_SEARCH',
        status: 'SCANNED',
        musicAlbumId: other.id,
        musicTorrentId: torrent.id,
        downloadPath: source.downloadPath,
        unmatchedFiles: [],
      });
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: otherSource.id,
        trackId: otherTrack.id,
        status: 'READY',
        relativePath: join(source.downloadPath, ODD),
      });
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_FILE_UNAVAILABLE,
        () => assign(source.id, [{ path: ODD, trackId: third() }]),
        snapshot(),
      );
    });

    it('refuses a track that is already matched', async () => {
      const { source } = await scannedSource();
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_TRACK_UNAVAILABLE,
        () => assign(source.id, [{ path: ODD, trackId: h.tracks[0].id }]),
        snapshot(),
      );
    });

    it('refuses a track of another source', async () => {
      const { source } = await scannedSource();
      const stray = h.prisma.seed('musicTrack', {
        albumId: h.album.id,
        discNumber: 1,
        position: 9,
        title: 'Stray',
        durationMs: 1,
      });
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_TRACK_UNAVAILABLE,
        () => assign(source.id, [{ path: ODD, trackId: stray.id }]),
        snapshot(),
      );
    });

    it('refuses a file that is gone from the download folder', async () => {
      const { source } = await scannedSource();
      await rm(join(h.downloadsRoot, source.downloadPath, ODD));
      await refused(
        ERROR_KEYS.MUSIC_TORRENT_FILE_GONE,
        () => assign(source.id, [{ path: ODD, trackId: third() }]),
        snapshot(),
      );
      expect(source.unmatchedFiles).toContain(ODD);
    });

    it('answers a caller who owns no album of the source as not available', async () => {
      const { source } = await scannedSource();
      await refused(
        ERROR_KEYS.MUSIC_NOT_AVAILABLE,
        () => assign(source.id, [{ path: ODD, trackId: third() }], STRANGER),
        snapshot(),
      );
    });

    it('refuses a YouTube source, a retired source and a source still scanning', async () => {
      const { source } = await scannedSource();
      const before = snapshot();
      for (const change of [
        { kind: 'YOUTUBE_MUSIC' },
        { retiredAt: new Date() },
        { status: 'READY' },
      ]) {
        Object.assign(source, change);
        expect(
          await rejectionKey(
            assign(source.id, [{ path: ODD, trackId: third() }]),
          ),
        ).toBe(ERROR_KEYS.MUSIC_MANUAL_MATCH_UNAVAILABLE);
        Object.assign(source, {
          kind: 'TORRENT_SEARCH',
          retiredAt: null,
          status: 'SCANNED',
        });
      }
      expect(snapshot()).toBe(before);
    });

    it('refuses while a retag of the album runs', async () => {
      const { source } = await scannedSource();
      h.prisma.seed('musicAlbumRetag', {
        albumId: h.album.id,
        status: 'RUNNING',
      });
      await refused(
        ERROR_KEYS.MUSIC_RETAG_RUNNING,
        () => assign(source.id, [{ path: ODD, trackId: third() }]),
        snapshot(),
      );
    });

    it('refuses while a clean of the album runs', async () => {
      const { source } = await scannedSource();
      h.prisma.seed('musicAlbumClean', {
        albumId: h.album.id,
        status: 'RUNNING',
      });
      await refused(
        ERROR_KEYS.MUSIC_CLEAN_RUNNING,
        () => assign(source.id, [{ path: ODD, trackId: third() }]),
        snapshot(),
      );
    });

    it('applies none of a batch whose second pair is refused', async () => {
      const { source } = await scannedSource();
      await refused(
        ERROR_KEYS.MUSIC_MANUAL_MATCH_TRACK_UNAVAILABLE,
        () =>
          assign(source.id, [
            { path: ODD, trackId: third() },
            { path: BONUS, trackId: h.tracks[0].id },
          ]),
        snapshot(),
      );
      expect(h.liveOf(third()).status).toBe('ERROR');
    });
  });

  describe('on a torrent shared by two albums', () => {
    it('takes the assigned file out of both sources, so the other owner cannot assign it again', async () => {
      const { source, torrent } = await scannedSource();
      const other = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Other',
      });
      const otherSource = h.prisma.seed('mediaSource', {
        kind: 'TORRENT_SEARCH',
        status: 'SCANNED',
        musicAlbumId: other.id,
        musicTorrentId: torrent.id,
        downloadPath: source.downloadPath,
        unmatchedFiles: [ODD, BONUS],
        unmatchedFileFacts: [
          { path: ODD, durationMs: 123_000, image: false },
          { path: BONUS, durationMs: 99_000, image: false },
        ],
      });

      await assign(source.id, [{ path: ODD, trackId: third() }]);

      expect(source.unmatchedFiles).toEqual([BONUS]);
      expect(otherSource.unmatchedFiles).toEqual([BONUS]);
      expect(otherSource.unmatchedFileFacts).toEqual([
        { path: BONUS, durationMs: 99_000, image: false },
      ]);
    });
  });
});
