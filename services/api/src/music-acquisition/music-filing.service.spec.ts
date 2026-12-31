import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { MediaServerService } from '@/media-server/media-server.service';
import type { SettingsService } from '@/settings/settings.service';
import { DEFAULT_MUSIC_COVER_SIZE } from '@/settings/settings.catalog';
import type { PrismaService } from '@/prisma/prisma.service';
import type { TitleStatusService } from '@/title-status/title-status.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicServiceResolver } from './music-service.resolver';
import { MusicFilingService } from './music-filing.service';
import { MusicConversionService } from './music-conversion.service';
import { MusicReportsService } from './music-reports.service';
import { MusicCoverService } from './music-cover.service';
import { MusicLibraryPathsService } from './music-library-paths.service';
import { MusicCandidateKind } from './entities/music-candidate-kind.enum';
import {
  createMusicHarness,
  errorKeyOf,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';

const VIDEO = 'dQw4w9WgXcQ';
const ALBUM_FOLDER = 'Music/Soda Stereo/Cancion animal';
const COVER = '/staged/cover.jpg';

// This suite exists because every filing report lands on live state with no user watching
// (Spec 128, REQ-2 REQ-6 REQ-7 REQ-8 REQ-11 NFR-4 NFR-5 NFR-9): a repeated `musicTrackFiled` that
// deletes or notifies twice, a report for a discarded row that still writes `filePath`, a converted
// input left behind in the downloads root, a media-server scan per track instead of per album, an
// album folder not fixed at the first details (so a setting change splits the album), genres in
// the wrong order, and an orphaned filing that loops forever instead of failing the second time.
// Each of those answers `true` or fails quietly. Rows live in an in-memory Prisma fake and files in
// a real mkdtemp downloads root.
describe('MusicFilingService', () => {
  let h: MusicHarness;
  let folder: string;
  let filing: MusicFilingService;
  let roots: MediaRootsService;
  let paths: MusicLibraryPathsService;
  let cover: { stage: jest.Mock; drop: jest.Mock };
  let mediaServer: { notifyCreated: jest.Mock };

  beforeEach(async () => {
    h = await createMusicHarness();
    folder = join('music', String(h.album.id));
    Object.assign(h.artist, { mbid: 'soda-stereo-mbid' });
    Object.assign(h.album, {
      mbid: 'release-group-mbid',
      editionMbid: 'edition-mbid',
      firstReleaseDate: '1990-11-05',
      libraryFolder: null,
    });
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        recordingMbid: `recording-${index + 1}`,
        artistCredit: null,
        artistMbids: [],
      }),
    );

    roots = new MediaRootsService([
      {
        id: 'downloads',
        label: 'Descargas',
        hostPath: '/host/downloads',
        containerPath: h.downloadsRoot,
      },
      {
        id: 'library',
        label: 'Biblioteca',
        hostPath: '/host/library',
        containerPath: join(h.base, 'library'),
      },
    ]);
    const settingsService = {
      getMap: async () => ({ ...h.settings }),
    } as unknown as SettingsService;
    paths = new MusicLibraryPathsService(
      h.prisma as unknown as PrismaService,
      settingsService,
      roots,
    );
    jest
      .spyOn(paths, 'folderFor')
      .mockImplementation(async (albumId: number) => {
        const album = h.prisma.rows('musicAlbum', { id: albumId })[0];
        if (album.libraryFolder) return album.libraryFolder;
        return h.settings.music_library_layout === 'album_year'
          ? `${ALBUM_FOLDER} (1990)`
          : ALBUM_FOLDER;
      });
    cover = {
      stage: jest.fn().mockResolvedValue(COVER),
      drop: jest.fn().mockResolvedValue(undefined),
    };
    mediaServer = { notifyCreated: jest.fn().mockResolvedValue(undefined) };
    filing = new MusicFilingService(
      h.prisma as unknown as PrismaService,
      roots,
      h.titleStatus as unknown as TitleStatusService,
      h.files,
      paths,
      cover as unknown as MusicCoverService,
      h.convertQueue as unknown as MusicConvertQueueService,
      mediaServer as unknown as MediaServerService,
      h.torrentCleanup,
      settingsService,
      h.filingHold,
    );

    await h.acquisition.acquireAlbum(h.album.id, OWNER);
  });

  afterEach(() => h.cleanup());

  const row = (index = 0) => h.liveOf(h.tracks[index].id);
  const file = (name: string) => join(h.downloadsRoot, folder, name);
  const converted = async (index: number) => {
    const id = row(index).id;
    const name = `1-${index + 1}`;
    await h.reports.started(id);
    await h.reports.matched(
      id,
      [
        {
          videoId: VIDEO,
          title: 't',
          channel: 'c',
          durationMs: 200_000,
          kind: MusicCandidateKind.SONG,
          score: 0.9,
          passed: true,
          thumbnailUrl: null,
        },
      ],
      VIDEO,
    );
    await h.writeDownloaded(join(folder, `${name}.webm`), 'downloaded');
    await h.reports.downloaded(
      id,
      `${name}.webm`,
      'webm',
      'opus',
      160,
      200_000,
    );
    await h.writeDownloaded(join(folder, `${name}.opus`), 'final');
    await h.conversion.converted(
      id,
      `${name}.opus`,
      'REMUXED',
      'ogg',
      'opus',
      160,
      200_000,
    );
    return id;
  };
  const libraryFile = (position: number) =>
    `${ALBUM_FOLDER}/0${position} Track ${position}.opus`;
  const fileTrack = async (index: number, adopted = false) => {
    const id = await converted(index);
    await filing.details(id);
    await filing.started(id);
    await filing.filed(id, libraryFile(index + 1), adopted);
    return id;
  };
  const genre = (name: string) => h.prisma.seed('musicGenre', { name });

  describe('details', () => {
    it('serves the input, the library root, the stem and prefix under the album folder, the cover and the catalog tags', async () => {
      const id = await converted(1);
      Object.assign(h.tracks[1], {
        artistCredit: 'Gustavo Cerati feat. Zeta',
        artistMbids: ['cerati', 'zeta'],
      });
      for (const [name, votes] of [
        ['rock', 3],
        ['pop', 5],
        ['alternative', 3],
        ['new wave', 1],
      ] as const) {
        h.prisma.seed('musicAlbumGenre', {
          albumId: h.album.id,
          genreId: genre(name).id,
          votes,
        });
      }
      h.prisma.seed('musicArtistGenre', {
        artistId: h.artist.id,
        genreId: genre('latin').id,
        votes: 9,
      });
      h.settings.music_enabled = 'false';

      const built = await filing.details(id);
      // Spec 164, REQ-1
      expect(Object.keys(built.tags)).not.toContain('isrc');
      await expect(Promise.resolve(built)).resolves.toEqual({
        id,
        inputPath: file('1-2.opus'),
        outputRoot: join(h.base, 'library'),
        relativeStem: `${ALBUM_FOLDER}/02 Track 2`,
        heldPrefixes: ['02 '],
        coverPath: COVER,
        coverSize: DEFAULT_MUSIC_COVER_SIZE,
        coverQuality: 75,
        tags: {
          title: 'Track 2',
          artist: 'Gustavo Cerati feat. Zeta',
          albumArtist: 'Soda Stereo',
          album: 'Canción animal',
          trackNumber: 2,
          trackTotal: 3,
          discNumber: 1,
          discTotal: 1,
          year: 1990,
          genres: ['pop', 'alternative', 'rock'],
          compilation: false,
          artists: [],
          recordingMbid: 'recording-2',
          releaseMbid: 'edition-mbid',
          releaseGroupMbid: 'release-group-mbid',
          artistMbids: ['cerati', 'zeta'],
          albumArtistMbid: 'soda-stereo-mbid',
          // Spec 136, REQ-1 REQ-6 AC-8
          provenanceProvider: 'youtube',
          provenanceSource: `https://www.youtube.com/watch?v=${VIDEO}`,
          provenanceEncodedAt: row(1).downloadedAt,
          provenanceSourceQuality: null,
        },
      });
      expect(cover.stage).toHaveBeenCalledWith(
        {
          id: h.album.id,
          mbid: 'release-group-mbid',
          editionMbid: 'edition-mbid',
        },
        DEFAULT_MUSIC_COVER_SIZE,
      );
    });

    // Spec 138, REQ-6 REQ-8 NFR-5 AC-5 AC-6
    describe('genre cut (music_genres_max)', () => {
      const seven = [
        ['rock', 9],
        ['pop', 8],
        ['alternative', 7],
        ['new wave', 6],
        ['latin', 5],
        ['post-punk', 4],
        ['synth-pop', 3],
      ] as const;
      const seedSeven = () => {
        for (const [name, votes] of [...seven].reverse()) {
          h.prisma.seed('musicAlbumGenre', {
            albumId: h.album.id,
            genreId: genre(name).id,
            votes,
          });
        }
      };

      it('writes only the most voted genre when the maximum is 1', async () => {
        const id = await converted(0);
        seedSeven();
        h.settings.music_genres_max = '1';

        const { tags } = await filing.details(id);

        expect(tags.genres).toEqual(['rock']);
      });

      it('writes every genre in vote order when there are fewer than the maximum', async () => {
        const id = await converted(0);
        seedSeven();
        h.settings.music_genres_max = '10';

        const { tags } = await filing.details(id);

        expect(tags.genres).toEqual(seven.map(([name]) => name));
      });

      it('cuts at 3 when the setting is missing', async () => {
        const id = await converted(0);
        seedSeven();
        delete h.settings.music_genres_max;

        const { tags } = await filing.details(id);

        expect(tags.genres).toEqual(['rock', 'pop', 'alternative']);
      });

      it('cuts at 3 when the stored value is garbage or out of range', async () => {
        const id = await converted(0);
        seedSeven();
        for (const value of ['abc', '0', '11']) {
          h.settings.music_genres_max = value;

          const { tags } = await filing.details(id);

          expect(tags.genres).toEqual(['rock', 'pop', 'alternative']);
        }
      });
    });

    // Spec 138, REQ-1 REQ-3 REQ-4 REQ-10 NFR-5
    describe('cover size (music_cover_size)', () => {
      it('echoes the setting and stages the cover for that side', async () => {
        const id = await converted(0);
        h.settings.music_cover_size = '1000';

        const details = await filing.details(id);

        expect(details.coverSize).toBe(1000);
        expect(cover.stage).toHaveBeenCalledWith(
          expect.objectContaining({ id: h.album.id }),
          1000,
        );
      });

      it('falls back to 500 for a missing, garbage or out-of-range stored value', async () => {
        const id = await converted(0);
        for (const value of [undefined, 'big', '12.5', '99', '3001']) {
          if (value === undefined) delete h.settings.music_cover_size;
          else h.settings.music_cover_size = value;
          cover.stage.mockClear();

          const details = await filing.details(id);

          expect(details.coverSize).toBe(500);
          expect(cover.stage).toHaveBeenCalledWith(expect.anything(), 500);
        }
      });
    });

    // Spec 136, REQ-7 AC-6
    it("serves the source facts kept at conversion, not the converted file's", async () => {
      const id = row(0).id;
      await converted(0);
      Object.assign(h.prisma.rows('musicTrackDownload', { id })[0], {
        conversion: 'CONVERTED',
        audioCodec: 'flac',
        sourceCodec: 'opus',
        sourceBitrateKbps: 160,
      });

      const { tags } = await filing.details(id);

      expect(tags.provenanceSourceQuality).toBe('Opus VBR 160 kbps');
      expect(tags.provenanceEncodedAt).toBe(row(0).convertedAt);
    });

    it('falls back to the album artist and the artist genres when the track and album carry none', async () => {
      const id = await converted(0);
      h.prisma.seed('musicArtistGenre', {
        artistId: h.artist.id,
        genreId: genre('rock').id,
        votes: 2,
      });
      h.prisma.seed('musicArtistGenre', {
        artistId: h.artist.id,
        genreId: genre('latin').id,
        votes: 7,
      });

      const { tags } = await filing.details(id);

      expect(tags).toMatchObject({
        artist: 'Soda Stereo',
        artistMbids: ['soda-stereo-mbid'],
        genres: ['latin', 'rock'],
      });
    });

    // Spec 140, REQ-16
    it('serves null MBIDs and an empty artist list for an album MusicBrainz does not know', async () => {
      Object.assign(h.artist, { mbid: null });
      Object.assign(h.album, {
        mbid: null,
        editionMbid: null,
        coverOriginalUrl: 'https://apple/3000.jpg',
      });
      Object.assign(h.tracks[0], { recordingMbid: null });
      const id = await converted(0);

      const { tags } = await filing.details(id);

      expect(tags).toMatchObject({
        recordingMbid: null,
        releaseMbid: null,
        releaseGroupMbid: null,
        albumArtistMbid: null,
        artistMbids: [],
        compilation: false,
      });
      expect(cover.stage).toHaveBeenCalledWith(
        expect.objectContaining({
          mbid: null,
          coverOriginalUrl: 'https://apple/3000.jpg',
        }),
        expect.any(Number),
      );
    });

    it('fixes the album folder at the first details, so a later layout change keeps the album together', async () => {
      const first = await converted(0);
      const second = await converted(1);

      await filing.details(first);
      h.settings.music_library_layout = 'album_year';
      const later = await filing.details(second);

      expect(
        h.prisma.rows('musicAlbum', { id: h.album.id })[0].libraryFolder,
      ).toBe(ALBUM_FOLDER);
      expect(later.relativeStem.startsWith(`${ALBUM_FOLDER}/`)).toBe(true);
    });

    // Spec 163, REQ-1
    describe('filing without identity (spec 163)', () => {
      const marked = () =>
        h.prisma.rows('musicAlbum', { id: h.album.id })[0]
          .filedWithoutIdentityAt;

      it('marks the album when it has no release at tag time', async () => {
        Object.assign(h.album, { editionMbid: null });
        const id = await converted(0);

        await filing.details(id);

        expect(marked()).toBeInstanceOf(Date);
      });

      it('writes nothing when the album already holds its release', async () => {
        const id = await converted(0);

        await filing.details(id);

        expect(marked() ?? null).toBeNull();
      });

      it('builds the tags from the fresh row when the release arrives between the read and the write', async () => {
        Object.assign(h.album, { editionMbid: null });
        const id = await converted(0);
        const original = h.prisma.musicAlbum.updateMany.bind(
          h.prisma.musicAlbum,
        );
        jest
          .spyOn(h.prisma.musicAlbum, 'updateMany')
          .mockImplementationOnce(async (args: never) => {
            Object.assign(h.album, { editionMbid: 'late-edition' });
            return original(args);
          });

        const details = await filing.details(id);

        expect(details.tags.releaseMbid).toBe('late-edition');
        expect(marked() ?? null).toBeNull();
      });

      it('marks nothing when details is refused', async () => {
        Object.assign(h.album, { editionMbid: null });

        await expect(filing.details(row(2).id)).rejects.toBeDefined();

        expect(marked() ?? null).toBeNull();
      });
    });

    it('answers download_gone for a row still downloading, already filed or discarded', async () => {
      const downloading = row(2).id;
      const filed = await fileTrack(0);
      const discarded = await converted(1);
      h.prisma.rows('musicTrackDownload', { id: discarded })[0].discardedAt =
        new Date();

      for (const id of [downloading, filed, discarded]) {
        expect(await rejectionKey(filing.details(id))).toBe(
          ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
        );
      }
    });
  });

  // Spec 147, REQ-8
  describe('while a clean is open', () => {
    it('answers download_gone from details, and the backfill and the album pass wait for it to close', async () => {
      const id = await converted(0);
      h.convertQueue.enqueueFiling.mockClear();
      const clean = h.prisma.seed('musicAlbumClean', { albumId: h.album.id });

      expect(await rejectionKey(filing.details(id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(await filing.backfill()).toBe(0);
      expect(await filing.enqueuePendingForAlbum(h.album.id)).toBe(0);
      expect(cover.stage).not.toHaveBeenCalled();

      clean.status = 'COMPLETED';

      expect(await filing.enqueuePendingForAlbum(h.album.id)).toBe(1);
      expect(h.convertQueue.enqueueFiling.mock.calls).toEqual([[id]]);
    });
  });

  // Spec 170, REQ-9
  describe('a one-track upload replacing a library file', () => {
    // This block exists because the upload's conversion is held back while its clean runs: if the
    // album pass after the clean forgets it, the new file sits READY and never converts, with no
    // error anywhere until the next api boot.
    it('enqueues the conversion of an unconverted upload row only once the clean has closed', async () => {
      const source = h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'READY',
        musicAlbumId: h.album.id,
        musicTrackId: h.tracks[0].id,
        downloadPath: 'imports/one',
      });
      const upload = h.prisma.seed('musicTrackDownload', {
        mediaSourceId: source.id,
        trackId: h.tracks[0].id,
        status: 'READY',
        relativePath: 'imports/one/01.mp3',
      });
      const clean = h.prisma.seed('musicAlbumClean', { albumId: h.album.id });

      await filing.enqueuePendingForAlbum(h.album.id);
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();

      clean.status = 'COMPLETED';
      await filing.enqueuePendingForAlbum(h.album.id);

      expect(h.convertQueue.enqueue.mock.calls).toEqual([[upload.id]]);
    });
  });

  describe('started', () => {
    it('stamps the row once and accepts the repeat', async () => {
      const id = await converted(0);

      await filing.started(id);
      const first = row().fileStartedAt;
      await expect(filing.started(id)).resolves.toBe(true);

      expect(first).toBeInstanceOf(Date);
      expect(row().fileStartedAt).toBe(first);
      expect(h.track(h.tracks[0].id).status).toBe('DOWNLOADED');
    });
  });

  describe('filed', () => {
    it('records the library file before deleting the input, and accepts the repeat without deleting or notifying again', async () => {
      const id = await converted(0);
      await filing.details(id);
      const original = h.files.deleteFile.bind(h.files);
      const recordedWhenDeleting: unknown[] = [];
      const deletes = jest
        .spyOn(h.files, 'deleteFile')
        .mockImplementation(async (path: string) => {
          recordedWhenDeleting.push(h.track(h.tracks[0].id).filePath);
          return original(path);
        });

      await expect(filing.filed(id, libraryFile(1), false)).resolves.toBe(true);
      deletes.mockClear();
      await expect(filing.filed(id, libraryFile(1), false)).resolves.toBe(true);

      expect(recordedWhenDeleting).toEqual([libraryFile(1)]);
      expect(deletes).not.toHaveBeenCalled();
      expect(existsSync(file('1-1.opus'))).toBe(false);
      expect(row()).toMatchObject({
        filedAt: expect.any(Date),
        fileStartedAt: null,
      });
      expect(h.track(h.tracks[0].id)).toMatchObject({
        filePath: libraryFile(1),
        status: 'COMPLETED',
      });
      expect(mediaServer.notifyCreated).not.toHaveBeenCalled();
    });

    it('notifies the media server once, with the album folder, when the last track of the album is filed', async () => {
      await fileTrack(0);
      await fileTrack(1);
      expect(mediaServer.notifyCreated).not.toHaveBeenCalled();
      expect(cover.drop).not.toHaveBeenCalled();

      const last = await fileTrack(2);
      await filing.filed(last, libraryFile(3), false);

      expect(mediaServer.notifyCreated).toHaveBeenCalledTimes(1);
      expect(mediaServer.notifyCreated).toHaveBeenCalledWith(
        join(h.base, 'library', ALBUM_FOLDER),
      );
      expect(cover.drop).toHaveBeenCalledTimes(1);
      expect(cover.drop).toHaveBeenCalledWith(h.album.id);
      expect(h.prisma.rows('musicAlbum', { id: h.album.id })[0].status).toBe(
        'COMPLETED',
      );
    });

    it('notifies nothing when the last track was adopted, but still drops the staged cover', async () => {
      await fileTrack(0);
      await fileTrack(1);
      await fileTrack(2, true);

      expect(mediaServer.notifyCreated).not.toHaveBeenCalled();
      expect(cover.drop).toHaveBeenCalledTimes(1);
      expect(h.track(h.tracks[2].id).status).toBe('COMPLETED');
    });

    it('answers download_gone for a discarded row and writes no filePath', async () => {
      const id = await converted(0);
      await filing.details(id);
      h.prisma.rows('musicTrackDownload', { id })[0].discardedAt = new Date();

      expect(await rejectionKey(filing.filed(id, libraryFile(1), false))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(h.track(h.tracks[0].id).filePath).toBeNull();
      expect(existsSync(file('1-1.opus'))).toBe(true);
    });

    it.each([
      ['a path escaping the root', '../outside/01 Track 1.opus'],
      ['a path outside the album folder', 'Music/Other/Album/01 Track 1.opus'],
      ['an absolute path', '/library/Music/01 Track 1.opus'],
    ])(
      'refuses %s, fails the row file_failed and keeps the input',
      async (_label, path) => {
        const id = await converted(0);
        await filing.details(id);

        await expect(filing.filed(id, path, false)).rejects.toBeDefined();

        expect(row()).toMatchObject({
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_FILE_FAILED,
          retryable: true,
          filedAt: null,
        });
        expect(h.track(h.tracks[0].id).filePath).toBeNull();
        expect(existsSync(file('1-1.opus'))).toBe(true);
      },
    );
  });

  // Spec 182, REQ-1 REQ-2 REQ-3: a filing that leaves the album mixed and marks nothing leaves it
  // mixed for ever, and a mark on anything else rewrites every file of a sound album.
  describe('cover fingerprint', () => {
    const A = 'a'.repeat(64);
    const B = 'b'.repeat(64);
    const album = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];
    const filedWith = async (
      index: number,
      cover: { sha256: string | null } | null,
      adopted = false,
    ) => {
      const id = await converted(index);
      await filing.details(id);
      await filing.filed(id, libraryFile(index + 1), adopted, null, cover);
      return id;
    };

    it('marks the album owed a retag for its earliest owner when a filing differs', async () => {
      h.prisma.seed('userMusicAlbum', {
        albumId: h.album.id,
        userId: 'user-later',
        createdAt: new Date(Date.now() + 60_000),
      });
      await filedWith(0, { sha256: A });
      expect(h.track(h.tracks[0].id)).toMatchObject({
        coverSha256: A,
        coverReadAt: expect.any(Date),
      });
      expect(album().retagOwedAt).toBeNull();

      await filedWith(1, { sha256: B });

      expect(album()).toMatchObject({
        retagOwedAt: expect.any(Date),
        retagOwedById: OWNER,
      });
    });

    it('marks nothing for an equal picture', async () => {
      await filedWith(0, { sha256: A });
      await filedWith(1, { sha256: A });

      expect(album().retagOwedAt).toBeNull();
    });

    it('marks nothing for an adopted file, and still stores its picture', async () => {
      await filedWith(0, { sha256: A });
      await filedWith(1, { sha256: B }, true);

      expect(h.track(h.tracks[1].id).coverSha256).toBe(B);
      expect(album().retagOwedAt).toBeNull();
    });

    it('marks nothing for a filing with no cover report', async () => {
      await filedWith(0, { sha256: A });
      await filedWith(1, null);

      expect(h.track(h.tracks[1].id)).toMatchObject({
        coverSha256: null,
        coverReadAt: null,
      });
      expect(album().retagOwedAt).toBeNull();
    });

    it('marks nothing when the siblings were never read', async () => {
      await filedWith(0, null);
      await filedWith(1, { sha256: B });

      expect(album().retagOwedAt).toBeNull();
    });

    it('marks nothing on a repeated report', async () => {
      await filedWith(0, { sha256: A });
      const id = await filedWith(1, { sha256: A });
      h.tracks[0].coverSha256 = B;

      await filing.filed(id, libraryFile(2), false, null, { sha256: B });

      expect(h.track(h.tracks[1].id).coverSha256).toBe(A);
      expect(album().retagOwedAt).toBeNull();
    });
  });

  // Spec 178, REQ-6 REQ-7 REQ-12: a lost outcome or a lost mark leaves an album with no album gain
  // for ever, and an outcome kept on an adopted file gets that file measured and written.
  describe('loudness', () => {
    const album = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];
    const measured = async (
      index: number,
      loudness: 'WRITTEN' | 'SILENT' | 'FAILED' | null,
      adopted = false,
    ) => {
      const id = await converted(index);
      await filing.details(id);
      await filing.filed(id, libraryFile(index + 1), adopted, loudness);
      return id;
    };

    it('stores the outcome beside the file', async () => {
      await measured(0, 'SILENT');

      expect(h.track(h.tracks[0].id).loudness).toBe('SILENT');
    });

    it('stores none for an adopted file, and owes no album gain', async () => {
      await measured(0, 'WRITTEN');
      await measured(1, 'WRITTEN');
      await measured(2, 'WRITTEN', true);

      expect(h.track(h.tracks[2].id).loudness).toBeNull();
      expect(album().gainOwedAt).toBeNull();
    });

    it('owes the album gain when the last track is filed, locking the album first', async () => {
      await measured(0, 'WRITTEN');
      await measured(1, 'SILENT');
      expect(album().gainOwedAt).toBeNull();
      h.prisma.locks.length = 0;

      await measured(2, 'WRITTEN');

      expect(album().gainOwedAt).toBeInstanceOf(Date);
      expect(h.prisma.locks[0]).toEqual([
        expect.stringContaining('music_albums'),
        h.album.id,
      ]);
    });

    it('marks nothing on a repeated report', async () => {
      await measured(0, 'WRITTEN');
      await measured(1, 'WRITTEN');
      const last = await measured(2, 'WRITTEN');
      album().gainOwedAt = null;

      await filing.filed(last, libraryFile(3), false, 'WRITTEN');

      expect(album().gainOwedAt).toBeNull();
    });

    it('passes the outcome of musicTrackFiled through', async () => {
      const id = await converted(0);
      await filing.details(id);
      const resolver = new MusicServiceResolver(
        h.reports,
        h.conversion,
        filing,
        h.discVideos,
      );

      await resolver.musicTrackFiled(
        { type: 'service' } as AuthPrincipal,
        id,
        libraryFile(1),
        false,
        'FAILED',
        null,
      );

      expect(h.track(h.tracks[0].id).loudness).toBe('FAILED');
    });
  });

  // Spec 144, REQ-8: an adopted file left unmarked is later rewritten by a retag.
  describe('fileAdopted', () => {
    it('is true when the filing adopted the file', async () => {
      await fileTrack(0, true);

      expect(h.track(h.tracks[0].id).fileAdopted).toBe(true);
    });

    it('is false after a real filing, clearing an earlier adoption', async () => {
      h.tracks[0].fileAdopted = true;

      await fileTrack(0, false);

      expect(h.track(h.tracks[0].id).fileAdopted).toBe(false);
    });
  });

  describe('failed', () => {
    it('writes ERROR with the key, keeps the converted file, and accepts the repeat', async () => {
      const id = await converted(0);
      await filing.started(id);

      await filing.failed(id, ERROR_KEYS.MUSIC_FILE_FAILED, true);
      await expect(
        filing.failed(id, ERROR_KEYS.MUSIC_FILE_FAILED, true),
      ).resolves.toBe(true);

      expect(row()).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_FILE_FAILED,
        retryable: true,
        fileStartedAt: null,
      });
      expect(existsSync(file('1-1.opus'))).toBe(true);
      expect(h.track(h.tracks[0].id).status).toBe('ERROR');
      expect(await rejectionKey(filing.filed(id, libraryFile(1), false))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
    });
  });

  describe('reconcileOrphans', () => {
    it('requeues an orphaned filing once, then fails it file_interrupted the second time', async () => {
      const id = await converted(0);
      await filing.started(id);
      h.convertQueue.enqueueFiling.mockClear();

      await filing.reconcileOrphans();
      expect(row()).toMatchObject({
        status: 'READY',
        fileStartedAt: null,
        fileOrphanCount: 1,
      });
      expect(h.convertQueue.enqueueFiling).toHaveBeenCalledWith(id);

      await filing.started(id);
      await filing.reconcileOrphans();
      expect(row()).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_FILE_INTERRUPTED,
        retryable: true,
        fileStartedAt: null,
        fileOrphanCount: 2,
      });
      expect(h.convertQueue.enqueueFiling).toHaveBeenCalledTimes(1);
      expect(h.track(h.tracks[0].id).status).toBe('ERROR');
    });

    it('leaves a converted row nobody started alone', async () => {
      await converted(0);
      h.convertQueue.enqueueFiling.mockClear();

      await expect(filing.reconcileOrphans()).resolves.toBe(0);
      expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
    });
  });

  // Spec 157, REQ-2
  describe('while the album awaits enrichment', () => {
    const unsettle = () =>
      Object.assign(h.album, {
        source: 'ITUNES',
        editionSource: null,
        enrichmentCheckedAt: null,
        filingHoldSince: null,
      });

    it('backfill marks the row held and never enqueues it', async () => {
      const id = await converted(0);
      h.convertQueue.enqueueFiling.mockClear();
      unsettle();

      await expect(filing.backfill()).resolves.toBe(0);

      expect(row().filingHeldAt).toBeInstanceOf(Date);
      expect(row().id).toBe(id);
      expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
    });

    it('the album pass marks the row held and never enqueues it', async () => {
      await converted(0);
      h.convertQueue.enqueueFiling.mockClear();
      unsettle();

      await expect(filing.enqueuePendingForAlbum(h.album.id)).resolves.toBe(0);

      expect(row().filingHeldAt).toBeInstanceOf(Date);
      expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
    });
  });

  describe('backfill', () => {
    it('enqueues every converted, unfiled, unstarted row and nothing else', async () => {
      const waiting = await converted(0);
      const running = await converted(1);
      await filing.started(running);
      await fileTrack(2);
      h.convertQueue.enqueueFiling.mockClear();

      await expect(filing.backfill()).resolves.toBe(1);
      expect(h.convertQueue.enqueueFiling.mock.calls).toEqual([[waiting]]);
    });
  });

  describe('MusicServiceResolver', () => {
    const user: AuthPrincipal = {
      type: 'user',
      id: OWNER,
      username: 'owner',
      jti: 'j',
    };

    it('rejects a signed-in user on the four filing operations before touching anything', async () => {
      const unreachable = new Proxy(
        {},
        {
          get: () => () => {
            throw new Error('reached the service');
          },
        },
      );
      const resolver = new MusicServiceResolver(
        unreachable as MusicReportsService,
        unreachable as MusicConversionService,
        unreachable as MusicFilingService,
        unreachable as never,
      );

      const calls: (() => Promise<unknown>)[] = [
        () => resolver.musicFileDetails(user, 1),
        () => resolver.musicFileStarted(user, 1),
        () => resolver.musicTrackFiled(user, 1, 'a.opus', false, null, null),
        () =>
          resolver.musicFileFailed(user, 1, ERROR_KEYS.MUSIC_FILE_FAILED, true),
      ];
      for (const call of calls) {
        let key: string | undefined;
        try {
          await call();
        } catch (error) {
          key = errorKeyOf(error);
        }
        expect(key).toBe(ERROR_KEYS.AUTH_UNAUTHENTICATED);
      }
    });
  });
});
