import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import type { MusicCoverService } from '@/music-acquisition/music-cover.service';
import type { MusicFilingService } from '@/music-acquisition/music-filing.service';
import { MusicLibraryPathsService } from '@/music-acquisition/music-library-paths.service';
import { VARIOUS_ARTISTS_MBID } from '@/music-acquisition/library-path';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from '@/music-acquisition/testing/music-harness';
import { MusicCompilationService } from './music-compilation.service';
import type { TrackArtistLinksService } from './track-artist-links.service';

// This suite exists because the switch decides what is written into files: a flag stored with
// no retag leaves the files saying the opposite of the page, a retag started while a track is
// being filed races it, and a flag kept after a refusal reads "on" for an album nothing was
// done to. Spec 171 adds the folder: a flag stored before the folder moved leaves files, folder and
// page disagreeing, an occupied target overwritten merges two albums, and a Various Artists
// album unmarked is filed under a folder named after the catalog's placeholder. None of those
// raises an error anywhere (Spec 154, REQ-4 REQ-7 AC-8; Spec 171, REQ-6 REQ-7 REQ-14).
describe('MusicCompilationService', () => {
  let h: MusicHarness;
  let service: MusicCompilationService;
  let links: { link: jest.Mock };
  let retags: MusicRetagService;

  beforeEach(async () => {
    h = await createMusicHarness();
    links = { link: jest.fn().mockResolvedValue(undefined) };
    retags = new MusicRetagService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      new MediaRootsService([]),
      { getMap: async () => ({ ...h.settings }) } as unknown as SettingsService,
      {} as MusicCoverService,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.acquisition,
      {} as MusicFilingService,
      {} as MusicLibraryPathsService,
    );
    service = new MusicCompilationService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      h.acquisition,
      retags,
      links as unknown as TrackArtistLinksService,
      new MusicLibraryPathsService(
        h.prisma as unknown as PrismaService,
        { getMap: async () => ({ ...h.settings }) } as unknown as SettingsService,
        new MediaRootsService([
          {
            id: 'library',
            label: 'Biblioteca',
            hostPath: '/host/library',
            containerPath: h.libraryRoot,
          },
        ]),
      ),
      h.convertQueue as unknown as MusicConvertQueueService,
    );
    service.onModuleInit();
    h.artist.catalogLinks = [];
  });

  afterEach(() => h.cleanup());

  const ARTIST_FOLDER = 'Music/Soda Stereo/Canción animal';
  const COMPILATION_FOLDER = 'Music/Recopilaciones/Canción animal';

  const file = (folder = ARTIST_FOLDER) => {
    h.album.libraryFolder = folder;
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        status: 'COMPLETED',
        filePath: `${folder}/0${index + 1}.flac`,
      }),
    );
  };
  const runs = () => h.prisma.rows('musicAlbumRetag');

  it('keeps the flag of a filed album until the move is reported (REQ-7)', async () => {
    file();

    await expect(
      service.set(h.album.id, true, OWNER),
    ).resolves.toMatchObject({ compilation: false });

    expect(h.album.compilation).toBe(false);
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({
      renameKind: 'COMPILATION',
      renameToCompilation: true,
      renameFromFolder: ARTIST_FOLDER,
      renameToFolder: COMPILATION_FOLDER,
      renameOutcome: null,
    });
    expect(h.convertQueue.enqueueAlbumRename).toHaveBeenCalledWith(
      runs()[0].id,
    );
    expect(links.link).not.toHaveBeenCalled();

    await retags.renamed(runs()[0].id, 'RENAMED', null);

    expect(h.album).toMatchObject({
      compilation: true,
      libraryFolder: COMPILATION_FOLDER,
    });
    expect(links.link).toHaveBeenCalledWith(h.album.id);
  });

  it('moves an unmarked compilation back under the artist', async () => {
    h.album.compilation = true;
    file(COMPILATION_FOLDER);

    await service.set(h.album.id, false, OWNER);

    expect(runs()[0]).toMatchObject({
      renameToCompilation: false,
      renameFromFolder: COMPILATION_FOLDER,
      renameToFolder: ARTIST_FOLDER,
    });
    expect(h.album.compilation).toBe(true);
  });

  it('refuses an occupied target and writes nothing (AC-4)', async () => {
    file();
    await h.writeLibrary(`${COMPILATION_FOLDER}/other.flac`);

    await expect(
      rejectionKey(service.set(h.album.id, true, OWNER)),
    ).resolves.toBe(ERROR_KEYS.MUSIC_RENAME_TARGET_EXISTS);

    expect(runs()).toHaveLength(0);
    expect(h.album.compilation).toBe(false);
    expect(h.convertQueue.enqueueAlbumRename).not.toHaveBeenCalled();
  });

  it('settles a switch whose folder already fits as UNCHANGED and stores the flag (REQ-13)', async () => {
    h.album.compilation = false;
    file(COMPILATION_FOLDER);

    await service.set(h.album.id, true, OWNER);

    expect(h.album.compilation).toBe(true);
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({
      renameKind: 'COMPILATION',
      renameOutcome: 'UNCHANGED',
      renameFromFolder: COMPILATION_FOLDER,
      renameToFolder: COMPILATION_FOLDER,
    });
    expect(h.convertQueue.enqueueRetag).toHaveBeenCalledTimes(h.tracks.length);
    expect(h.convertQueue.enqueueAlbumRename).not.toHaveBeenCalled();
    expect(links.link).toHaveBeenCalledWith(h.album.id);
  });

  describe('Various Artists lock (REQ-14)', () => {
    beforeEach(() => {
      h.artist.mbid = VARIOUS_ARTISTS_MBID;
      h.artist.catalogLinks = [];
    });

    it('refuses to unmark and writes nothing (AC-12)', async () => {
      h.album.compilation = true;
      file(COMPILATION_FOLDER);

      await expect(
        rejectionKey(service.set(h.album.id, false, OWNER)),
      ).resolves.toBe(ERROR_KEYS.MUSIC_COMPILATION_LOCKED);

      expect(h.album.compilation).toBe(true);
      expect(runs()).toHaveLength(0);
    });

    it('treats the value it already holds as a no-op', async () => {
      h.album.compilation = true;
      file(COMPILATION_FOLDER);

      await expect(
        service.set(h.album.id, true, OWNER),
      ).resolves.toMatchObject({ compilation: true });

      expect(runs()).toHaveLength(0);
    });

    it('lets an album stored as false be marked (AC-14)', async () => {
      file();

      await service.set(h.album.id, true, OWNER);

      expect(runs()[0]).toMatchObject({ renameToCompilation: true });
    });
  });

  it('stores the flag at once for an album with no library folder (AC-7)', async () => {
    await service.set(h.album.id, true, OWNER);

    expect(h.album.compilation).toBe(true);
    expect(runs()).toHaveLength(0);
    expect(links.link).toHaveBeenCalledWith(h.album.id);
  });

  it.each([
    ['with a filed file', true],
    ['with nothing filed yet', false],
  ])(
    'refuses while a track is downloading %s, leaving the flag unchanged',
    async (_label, filed) => {
      if (filed) file();
      h.tracks[0].status = 'DOWNLOADING';

      await expect(
        rejectionKey(service.set(h.album.id, true, OWNER)),
      ).resolves.toBe(ERROR_KEYS.MUSIC_RETAG_BUSY);
      expect(h.album.compilation).toBe(false);
      expect(runs()).toHaveLength(0);
      expect(links.link).not.toHaveBeenCalled();
    },
  );

  it('refuses while a retag of the album is running', async () => {
    file();
    h.prisma.seed('musicAlbumRetag', {
      albumId: h.album.id,
      status: 'RUNNING',
    });

    await expect(
      rejectionKey(service.set(h.album.id, true, OWNER)),
    ).resolves.toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
    expect(h.album.compilation).toBe(false);
  });

  it('answers not_available to a user who does not own the album', async () => {
    await expect(
      rejectionKey(service.set(h.album.id, true, STRANGER)),
    ).resolves.toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    expect(h.album.compilation).toBe(false);
  });

  it('refuses while music is disabled', async () => {
    h.settings.music_enabled = 'false';

    await expect(
      rejectionKey(service.set(h.album.id, true, OWNER)),
    ).resolves.toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
  });
});
