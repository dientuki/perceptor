import { ERROR_KEYS } from '@/i18n/error-keys';
import { CleanRunInput, createCleanRun, hasOpenClean } from './clean-run';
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

// This suite exists because the clean gate decides whether a disc-scoped operation (a disc upload,
// a disc paste, a track pick) may start: a gate that reads a clean of disc 1 as touching disc 2
// refuses work that is safe with no visible cause, and a gate that misses a follow-up that reaches
// every disc (removeAfter, switchAfter, a whole-album replace) lets a disc write land while the
// album is being deleted or replaced. Neither raises an error anywhere (Spec 172, REQ-16).
describe('hasOpenClean', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
    Object.assign(h.tracks[2], { discNumber: 2 });
  });

  afterEach(() => h.cleanup());

  const open = (
    over: Record<string, unknown> = {},
    trackIds: number[] = [],
  ) => {
    const run = h.prisma.seed('musicAlbumClean', {
      albumId: h.album.id,
      status: 'RUNNING',
      ...over,
    });
    trackIds.forEach((trackId) =>
      h.prisma.seed('musicAlbumCleanItem', {
        cleanId: run.id,
        trackId,
        relativePath: 'a.flac',
      }),
    );
    return run;
  };
  const gate = (disc?: number) =>
    hasOpenClean(h.prisma as never, h.album.id, disc);

  it('is false for a clean whose items sit on another disc only', async () => {
    open({}, [h.tracks[0].id]);

    expect(await gate(2)).toBe(false);
  });

  it('is true for a clean with an item on the disc', async () => {
    open({}, [h.tracks[2].id]);

    expect(await gate(2)).toBe(true);
  });

  it('is true for every disc while the clean removes the album afterwards', async () => {
    open({ removeAfter: true }, [h.tracks[0].id]);

    expect(await gate(2)).toBe(true);
  });

  it('is true for every disc while the clean switches the edition afterwards', async () => {
    open({ switchAfter: true }, [h.tracks[0].id]);

    expect(await gate(2)).toBe(true);
  });

  it('is true for every disc while the clean serves a whole-album replace', async () => {
    const album = h.prisma.seed('mediaSource', {
      kind: 'LOCAL_FOLDER',
      status: 'SCANNED',
      musicAlbumId: h.album.id,
    });
    open({ replaceSourceId: album.id }, [h.tracks[0].id]);

    expect(await gate(2)).toBe(true);
  });

  it('is false for a clean serving the replace of another disc', async () => {
    const disc = h.prisma.seed('mediaSource', {
      kind: 'LOCAL_FOLDER',
      status: 'SCANNED',
      musicAlbumId: h.album.id,
      musicDiscNumber: 1,
    });
    open({ replaceSourceId: disc.id }, [h.tracks[0].id]);

    expect(await gate(2)).toBe(false);
  });

  it('without a disc keeps answering true for any open clean of the album', async () => {
    open({}, [h.tracks[0].id]);

    expect(await gate()).toBe(true);
  });

  it('ignores a finished clean', async () => {
    open({ status: 'COMPLETED', removeAfter: true }, [h.tracks[2].id]);

    expect(await gate(2)).toBe(false);
  });
});
