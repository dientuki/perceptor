import { createTrackReplaceRun } from './music-track-replace';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
} from './testing/music-harness';

// This suite exists because the one-track replacement decides which library files are deleted
// (Spec 170, REQ-9): a clean run that covers the whole album (trackIds: null) deletes every other
// filed track when the owner only replaced one, and a run that skips adopted files leaves the old
// file on disk to be adopted again by the new acquisition. Neither raises an error anywhere.
describe('createTrackReplaceRun', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
    h.tracks.forEach((track, index) =>
      Object.assign(track, { filePath: `Music/A/0${index + 1}.flac` }),
    );
    h.tracks[1].fileAdopted = true;
  });

  afterEach(() => h.cleanup());

  it('cleans only the replaced track, adopted file included', async () => {
    const run = await createTrackReplaceRun(h.prisma as never, {
      albumId: h.album.id,
      trackId: h.tracks[1].id,
      userId: OWNER,
      replaceSourceId: 77,
    });

    expect(
      h.prisma
        .rows('musicAlbumCleanItem')
        .map((item) => [item.trackId, item.allowAdopted]),
    ).toEqual([[h.tracks[1].id, true]]);
    expect(run?.itemIds).toHaveLength(1);
    expect(h.prisma.rows('musicAlbumClean')[0]).toMatchObject({
      replaceSourceId: 77,
      removeAfter: false,
      switchAfter: false,
    });
  });

  it('opens no run for a track without a library file', async () => {
    h.tracks[0].filePath = null;

    const run = await createTrackReplaceRun(h.prisma as never, {
      albumId: h.album.id,
      trackId: h.tracks[0].id,
      userId: OWNER,
      replaceSourceId: 77,
    });

    expect(run).toBeNull();
    expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
  });
});
