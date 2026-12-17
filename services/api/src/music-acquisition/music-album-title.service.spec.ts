import { ERROR_KEYS } from '@/i18n/error-keys';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicAlbumTitleService } from './music-album-title.service';
import { MusicRetagService } from './music-retag.service';
import type { MusicCoverService } from './music-cover.service';
import type { MusicFilingService } from './music-filing.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from './testing/music-harness';

// This suite exists because a hand title is stored by a service that decides between six
// outcomes, and every wrong branch is silent (Spec 144, REQ-16 REQ-19 REQ-20 REQ-21): a title
// stored for a filed album before its folder moved names a folder that does not exist; a reset
// that renames when the catalog title already matches moves a folder for nothing; a target that
// already exists reaches the worker, which refuses it after the user was told "saved"; a title
// saved during a download races the filing; and an unfiled album that creates a retag leaves
// the page disabled for nothing. They run against the real folder rule and a real library
// directory, since mocking the existence check would defeat the point.
describe('MusicAlbumTitleService', () => {
  let h: MusicHarness;
  let titles: MusicAlbumTitleService;
  const FOLDER = 'Music/Soda Stereo/Canción animal';

  beforeEach(async () => {
    h = await createMusicHarness();
    const retags = new MusicRetagService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      new MediaRootsService([
        {
          id: 'library',
          label: 'Biblioteca',
          hostPath: '/host/library',
          containerPath: h.libraryRoot,
        },
      ]),
      { getMap: async () => ({ ...h.settings }) } as unknown as SettingsService,
      {
        stage: jest.fn().mockResolvedValue(null),
      } as unknown as MusicCoverService,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.acquisition,
      {
        dropCoverIfIdle: jest.fn(),
        notifyAlbum: jest.fn(),
        notifyFolder: jest.fn(),
      } as unknown as MusicFilingService,
      h.libraryPaths,
    );
    titles = new MusicAlbumTitleService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      h.libraryPaths,
      retags,
      h.convertQueue as unknown as MusicConvertQueueService,
    );
  });

  afterEach(() => h.cleanup());

  const filed = async () => {
    await h.writeLibrary(`${FOLDER}/01 Track 1.flac`);
    Object.assign(h.album, { libraryFolder: FOLDER });
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        status: 'COMPLETED',
        filePath: `${FOLDER}/0${index + 1} Track ${index + 1}.flac`,
        artistCredit: null,
        artistMbids: [],
        recordingMbid: null,
      }),
    );
  };
  const runs = () => h.prisma.rows('musicAlbumRetag');
  const albumRow = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];
  const set = (title: string | null, userId = OWNER) =>
    titles.set(h.album.id, title, userId);

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['513 characters', 'x'.repeat(513)],
  ])('refuses a title that is %s as invalid', async (_label, title) => {
    expect(await rejectionKey(set(title))).toBe(ERROR_KEYS.MUSIC_TITLE_INVALID);
    expect(albumRow().titleOverride ?? null).toBeNull();
  });

  it('answers not_available to a user who does not own the album', async () => {
    expect(await rejectionKey(set('Nuevo', STRANGER))).toBe(
      ERROR_KEYS.MUSIC_NOT_AVAILABLE,
    );
  });

  it('changes nothing for the current effective title or a reset with nothing to reset', async () => {
    await filed();

    await set('Canción animal');
    await set(null);
    await set('  Canción animal  ');

    expect(runs()).toHaveLength(0);
    expect(h.convertQueue.enqueueAlbumRename).not.toHaveBeenCalled();
  });

  it('stores a hand title at once for an album with no library folder and creates no retag', async () => {
    const album = await set('  Nuevo  ');

    expect(album).toMatchObject({
      title: 'Nuevo',
      catalogTitle: 'Canción animal',
      titleEdited: true,
    });
    expect(runs()).toHaveLength(0);
    expect(h.convertQueue.enqueueAlbumRename).not.toHaveBeenCalled();
  });

  it('resets an unfiled album, by null or by typing the catalog title', async () => {
    Object.assign(h.album, { titleOverride: 'Nuevo' });
    expect((await set(null)).titleEdited).toBe(false);
    expect(albumRow().titleOverride).toBeNull();

    Object.assign(h.album, { titleOverride: 'Nuevo' });
    expect(await set('Canción animal')).toMatchObject({
      title: 'Canción animal',
      titleEdited: false,
    });
    expect(albumRow().titleOverride).toBeNull();
  });

  it('queues a rename for a filed album, keeping the old title until the worker reports', async () => {
    await filed();

    const album = await set('Nuevo');

    expect(album).toMatchObject({
      title: 'Canción animal',
      titleEdited: false,
    });
    expect(albumRow().titleOverride ?? null).toBeNull();
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({
      status: 'QUEUED',
      renameFromTitle: 'Canción animal',
      renameToTitle: 'Nuevo',
      renameFromFolder: FOLDER,
      renameToFolder: 'Music/Soda Stereo/Nuevo',
      renameOutcome: null,
    });
    expect(h.prisma.rows('musicAlbumRetagItem')).toHaveLength(0);
    expect(h.convertQueue.enqueueAlbumRename.mock.calls).toEqual([
      [runs()[0].id],
    ]);
  });

  it('queues a rename that restores the catalog title, with no hand title in the run', async () => {
    await filed();
    Object.assign(h.album, { titleOverride: 'Nuevo' });

    await set(null);

    expect(runs()[0]).toMatchObject({
      renameFromTitle: 'Nuevo',
      renameToTitle: null,
      renameToFolder: 'Music/Soda Stereo/Canción animal',
    });
  });

  it('refuses when the recomputed folder already exists, before any run exists', async () => {
    await filed();
    await h.writeLibrary('Music/Soda Stereo/Nuevo/01 Other.flac');

    expect(await rejectionKey(set('Nuevo'))).toBe(
      ERROR_KEYS.MUSIC_RENAME_TARGET_EXISTS,
    );
    expect(runs()).toHaveLength(0);
    expect(h.convertQueue.enqueueAlbumRename).not.toHaveBeenCalled();
  });

  it('stores the title and retags in place when the folder segment does not change', async () => {
    await filed();

    const album = await set('Canción animal?');

    expect(album.title).toBe('Canción animal?');
    expect(albumRow().titleOverride).toBe('Canción animal?');
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({
      renameOutcome: 'UNCHANGED',
      renameFromFolder: FOLDER,
      renameToFolder: FOLDER,
      total: 3,
    });
    expect(h.prisma.rows('musicAlbumRetagItem')).toHaveLength(3);
    expect(h.convertQueue.enqueueRetag).toHaveBeenCalledTimes(3);
    expect(h.convertQueue.enqueueAlbumRename).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a track in flight',
      () => (h.tracks[0].status = 'DOWNLOADING'),
      ERROR_KEYS.MUSIC_RETAG_BUSY,
    ],
    [
      'an open retag',
      () =>
        h.prisma.seed('musicAlbumRetag', {
          albumId: h.album.id,
          requestedById: OWNER,
        }),
      ERROR_KEYS.MUSIC_RETAG_RUNNING,
    ],
    [
      'an open clean',
      () => h.prisma.seed('musicAlbumClean', { albumId: h.album.id }),
      ERROR_KEYS.MUSIC_CLEAN_RUNNING,
    ],
  ])(
    'refuses a rename while %s and writes nothing',
    async (_label, arrange, key) => {
      await filed();
      arrange();
      const before = runs().length;

      expect(await rejectionKey(set('Nuevo'))).toBe(key);

      expect(runs()).toHaveLength(before);
      expect(h.convertQueue.enqueueAlbumRename).not.toHaveBeenCalled();
    },
  );

  it('refuses an in-place title while busy and leaves the old title', async () => {
    await filed();
    h.tracks[0].status = 'DOWNLOADING';

    expect(await rejectionKey(set('Canción animal?'))).toBe(
      ERROR_KEYS.MUSIC_RETAG_BUSY,
    );

    expect(albumRow().titleOverride ?? null).toBeNull();
    expect(runs()).toHaveLength(0);
  });
});
