import { ERROR_KEYS } from '@/i18n/error-keys';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicRetagService } from './music-retag.service';
import { MusicCoverReworkService } from './music-cover-rework.service';
import type { MusicCoverService } from './music-cover.service';
import type { MusicFilingService } from './music-filing.service';
import type { MusicLibraryPathsService } from './music-library-paths.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';

// This suite exists because one press rewrites files across the whole library with nobody watching
// (Spec 153, REQ-5 REQ-9 REQ-10 REQ-11 NFR-3 NFR-5 NFR-7): an item for an adopted track rewrites
// the user's own file; a busy album retagged anyway races its filing; a rework closed too early
// lets a second one start over the same files, and one never closed leaves the button disabled
// forever; wrong sums are never noticed. None of those raises an error anywhere.
describe('MusicCoverReworkService', () => {
  let h: MusicHarness;
  let retags: MusicRetagService;
  let reworks: MusicCoverReworkService;
  let filing: { dropCoverIfIdle: jest.Mock; notifyAlbum: jest.Mock };

  beforeEach(async () => {
    h = await createMusicHarness();
    h.tracks.forEach((track, index) => fileTrack(track, `A/0${index + 1}`));
    filing = {
      dropCoverIfIdle: jest.fn().mockResolvedValue(true),
      notifyAlbum: jest.fn().mockResolvedValue(undefined),
    };
    retags = new MusicRetagService(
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
      { stage: jest.fn() } as unknown as MusicCoverService,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.acquisition,
      filing as unknown as MusicFilingService,
      {} as MusicLibraryPathsService,
    );
    reworks = new MusicCoverReworkService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      retags,
    );
  });

  afterEach(() => h.cleanup());

  function fileTrack(track: Record<string, unknown>, stem: string) {
    Object.assign(track, {
      status: 'COMPLETED',
      filePath: `Music/${stem}.flac`,
      artistCredit: null,
      artistMbids: [],
      recordingMbid: null,
    });
  }

  const secondAlbum = (trackData: Record<string, unknown> = {}) => {
    const album = h.prisma.seed('musicAlbum', {
      artistId: h.artist.id,
      title: 'Dynamo',
    });
    const track = h.prisma.seed('musicTrack', {
      albumId: album.id,
      discNumber: 1,
      position: 1,
      title: 'Secuencia inicial',
    });
    fileTrack(track, 'B/01');
    Object.assign(track, trackData);
    return { album, track };
  };

  const start = () => reworks.start(OWNER);
  const runs = () => h.prisma.rows('musicAlbumRetag');
  const items = () => h.prisma.rows('musicAlbumRetagItem');

  it('creates one cover-only retag per album and never an item for an adopted track', async () => {
    h.tracks[1].fileAdopted = true;
    const other = secondAlbum();
    secondAlbum({ fileAdopted: true });

    const rework = await start();

    expect(rework).toMatchObject({
      status: 'QUEUED',
      albumsTotal: 2,
      albumsProcessed: 0,
      albumsSkippedBusy: 0,
      skippedAdopted: 1,
    });
    expect(runs().map((run) => [run.albumId, run.coverOnly])).toEqual([
      [h.album.id, true],
      [other.album.id, true],
    ]);
    expect(runs().map((run) => run.coverReworkId)).toEqual([
      rework.id,
      rework.id,
    ]);
    expect(items().map((item) => item.trackId)).toEqual([
      h.tracks[0].id,
      h.tracks[2].id,
      other.track.id,
    ]);
  });

  it.each([
    ['a track in flight', () => (h.tracks[0].status = 'DOWNLOADING')],
    [
      'an open retag',
      () => h.prisma.seed('musicAlbumRetag', { albumId: h.album.id }),
    ],
    [
      'an open clean',
      () => h.prisma.seed('musicAlbumClean', { albumId: h.album.id }),
    ],
  ])(
    'counts an album with %s as busy and gives it no retag',
    async (_, make) => {
      const other = secondAlbum();
      make();

      const rework = await start();

      expect(rework).toMatchObject({
        albumsTotal: 2,
        albumsSkippedBusy: 1,
        albumsProcessed: 1,
      });
      expect(
        runs()
          .filter((run) => run.coverReworkId === rework.id)
          .map((run) => run.albumId),
      ).toEqual([other.album.id]);
    },
  );

  it('completes at once with zero counts when nothing can be reworked', async () => {
    h.tracks.forEach((track) => (track.fileAdopted = true));

    const rework = await start();

    expect(rework).toMatchObject({
      status: 'COMPLETED',
      albumsTotal: 0,
      albumsProcessed: 0,
      albumsSkippedBusy: 0,
      reworked: 0,
      skippedAdopted: 0,
      missing: 0,
      noCover: 0,
      failed: 0,
    });
    expect(rework.finishedAt).toBeInstanceOf(Date);
    expect(h.convertQueue.enqueueRetag).not.toHaveBeenCalled();
  });

  it('completes at once when every album is busy', async () => {
    h.tracks[0].status = 'ENCODING';

    expect(await start()).toMatchObject({
      status: 'COMPLETED',
      albumsProcessed: 1,
      albumsSkippedBusy: 1,
    });
  });

  it('refuses a second start while one is open', async () => {
    await start();

    expect(await rejectionKey(start())).toBe(
      ERROR_KEYS.MUSIC_COVER_REWORK_RUNNING,
    );
    expect(h.prisma.rows('musicCoverRework')).toHaveLength(1);
  });

  it('refuses one of two starts pressed at the same time', async () => {
    const outcomes = await Promise.allSettled([start(), start()]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(h.prisma.rows('musicCoverRework')).toHaveLength(1);
    expect(runs()).toHaveLength(1);
  });

  it('stays open when read while its retags are still being created', async () => {
    secondAlbum();
    const create = retags.createRetag.bind(retags);
    const seen: string[] = [];
    jest.spyOn(retags, 'createRetag').mockImplementation(async (...args) => {
      seen.push((await reworks.latest())!.status);
      return create(...args);
    });

    await start();

    expect(seen).toEqual(['QUEUED', 'QUEUED']);
  });

  it('refuses to start with music disabled and creates nothing', async () => {
    h.settings.music_enabled = 'false';

    expect(await rejectionKey(start())).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
    expect(h.prisma.rows('musicCoverRework')).toHaveLength(0);
  });

  it('still reads the last rework with music disabled', async () => {
    await start();
    h.settings.music_enabled = 'false';

    expect(await reworks.latest()).toMatchObject({ albumsTotal: 1 });
  });

  it('answers null when none ever ran', async () => {
    expect(await reworks.latest()).toBeNull();
  });

  it('enqueues only after every album has its retag', async () => {
    secondAlbum();
    const seen: number[] = [];
    h.convertQueue.enqueueRetag.mockImplementation(async () => {
      seen.push(runs().length);
      return true;
    });

    await start();

    expect(seen).toEqual([2, 2, 2, 2]);
  });

  it('runs on the first item started and sums the linked retags until done', async () => {
    h.tracks[1].fileAdopted = true;
    secondAlbum();
    await start();
    const [first, second, third] = items().map((item) => item.id);

    await retags.started(first);
    expect((await reworks.latest())!.status).toBe('RUNNING');

    await retags.finished(first, 'RETAGGED', null);
    await retags.finished(second, 'NO_COVER', null);

    expect(await reworks.latest()).toMatchObject({
      status: 'RUNNING',
      albumsProcessed: 1,
      reworked: 1,
      noCover: 1,
      skippedAdopted: 1,
    });

    await retags.finished(third, 'FAILED', ERROR_KEYS.MUSIC_RETAG_UNWRITABLE);

    expect(h.prisma.rows('musicCoverRework')[0].status).toBe('COMPLETED');
    expect(await reworks.latest()).toMatchObject({
      albumsTotal: 2,
      albumsProcessed: 2,
      reworked: 1,
      noCover: 1,
      failed: 1,
      missing: 0,
    });
    expect(filing.notifyAlbum.mock.calls).toEqual([[h.album.id]]);
  });

  it('completes on the next read when an album was removed mid-rework', async () => {
    await start();
    h.prisma.tables.musicAlbumRetag = [];
    h.prisma.tables.musicAlbumRetagItem = [];

    expect(await reworks.latest()).toMatchObject({
      status: 'COMPLETED',
      albumsProcessed: 1,
    });
  });

  it('starts again after the albums of an unread rework were removed', async () => {
    await start();
    h.prisma.tables.musicAlbumRetag = [];
    h.prisma.tables.musicAlbumRetagItem = [];

    await expect(start()).resolves.toMatchObject({ status: 'QUEUED' });
  });
});
