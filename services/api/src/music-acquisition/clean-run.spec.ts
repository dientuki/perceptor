import { ERROR_KEYS } from '@/i18n/error-keys';
import { CleanRunInput, createCleanRun } from './clean-run';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';

// This suite exists because the one writer of clean items decides which of the user's own files may
// be deleted (Spec 151, NFR-1 NFR-4): an adopted track slipping into a plain clean, marked
// allowAdopted, deletes a file Perceptor never wrote and reports a successful clean; one missing
// from a replace or an edition switch stays on disk and is adopted by the next acquisition. Neither
// raises an error anywhere.
describe('createCleanRun', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
    h.tracks.forEach((track, index) =>
      Object.assign(track, { filePath: `Music/A/0${index + 1}.flac` }),
    );
    h.tracks[1].fileAdopted = true;
  });

  afterEach(() => h.cleanup());

  const create = (over: Partial<CleanRunInput> = {}) =>
    createCleanRun(h.prisma as never, {
      albumId: h.album.id,
      userId: OWNER,
      trackIds: null,
      removeAfter: false,
      replaceSourceId: null,
      includeAdopted: false,
      switchAfter: false,
      switchTarget: null,
      ...over,
    });
  const items = () => h.prisma.rows('musicAlbumCleanItem');

  it('never creates an allowAdopted item without includeAdopted', async () => {
    await create();

    expect(items().map((item) => [item.trackId, item.allowAdopted])).toEqual([
      [h.tracks[0].id, false],
      [h.tracks[2].id, false],
    ]);
    expect(h.prisma.rows('musicAlbumClean')[0]).toMatchObject({
      total: 3,
      skippedAdopted: 1,
      processed: 1,
      switchAfter: false,
      switchTarget: null,
    });
  });

  it('covers and marks the adopted tracks with includeAdopted, keeping the switch target', async () => {
    await create({
      includeAdopted: true,
      switchAfter: true,
      switchTarget: { tracks: [] },
    });

    expect(items().map((item) => [item.trackId, item.allowAdopted])).toEqual([
      [h.tracks[0].id, false],
      [h.tracks[1].id, true],
      [h.tracks[2].id, false],
    ]);
    expect(h.prisma.rows('musicAlbumClean')[0]).toMatchObject({
      total: 3,
      skippedAdopted: 0,
      processed: 0,
      switchAfter: true,
      switchTarget: { tracks: [] },
    });
  });

  it('creates no run with includeAdopted when nothing is filed, and refuses without it', async () => {
    h.tracks.forEach((track) => (track.filePath = null));

    await expect(create({ includeAdopted: true })).resolves.toBeNull();
    expect(await rejectionKey(create())).toBe(ERROR_KEYS.MUSIC_CLEAN_NOTHING);
    expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
  });
});
