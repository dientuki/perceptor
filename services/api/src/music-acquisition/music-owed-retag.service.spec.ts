import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicRetagService } from './music-retag.service';
import { MusicOwedRetagService } from './music-owed-retag.service';
import type { MusicCoverService } from './music-cover.service';
import type { MusicFilingService } from './music-filing.service';
import { createMusicHarness, MusicHarness, OWNER } from './testing/music-harness';

// This suite exists because the owed mark is the only memory of a Setting change: a mark
// cleared while the album is busy leaves its files on the old album artist forever, one that
// is never cleared rewrites the same files every minute, and a sweep that dies on one album
// never reaches the next. None of those raises an error anywhere (Spec 154, REQ-6).
describe('MusicOwedRetagService', () => {
  let h: MusicHarness;
  let sweeper: MusicOwedRetagService;

  beforeEach(async () => {
    h = await createMusicHarness();
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        status: 'COMPLETED',
        filePath: `Music/A/0${index + 1}.flac`,
      }),
    );
    const retags = new MusicRetagService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      new MediaRootsService([]),
      { getMap: async () => ({ ...h.settings }) } as unknown as SettingsService,
      {} as MusicCoverService,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.acquisition,
      {} as MusicFilingService,
    );
    sweeper = new MusicOwedRetagService(h.prisma as unknown as PrismaService, retags);
  });

  afterEach(() => h.cleanup());

  const mark = () => Object.assign(h.album, { retagOwedAt: new Date(), retagOwedById: OWNER });
  const runs = () => h.prisma.rows('musicAlbumRetag');

  it('starts the retag of an idle marked album, clears the mark and queues its files', async () => {
    mark();

    await sweeper.sweep();

    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({ albumId: h.album.id, requestedById: OWNER, coverOnly: false });
    expect(h.album.retagOwedAt).toBeNull();
    expect(h.convertQueue.enqueueRetag).toHaveBeenCalledTimes(h.tracks.length);
  });

  it('keeps the mark while a track is in flight and starts once it settles', async () => {
    mark();
    h.tracks[0].status = 'ENCODING';

    await sweeper.sweep();

    expect(runs()).toHaveLength(0);
    expect(h.album.retagOwedAt).not.toBeNull();

    h.tracks[0].status = 'COMPLETED';
    await sweeper.sweep();

    expect(runs()).toHaveLength(1);
    expect(h.album.retagOwedAt).toBeNull();
  });

  it('starts one retag however many times the album was marked, and none after that', async () => {
    mark();
    mark();

    await sweeper.sweep();
    await sweeper.sweep();

    expect(runs()).toHaveLength(1);
  });

  it('skips an album removed since it was marked', async () => {
    mark();
    await (h.prisma as unknown as PrismaService).musicAlbum.delete({ where: { id: h.album.id } });

    await sweeper.sweep();

    expect(runs()).toHaveLength(0);
  });

  it('keeps a mark through a cover-only retag, which writes no album artist', async () => {
    mark();
    const retags = (sweeper as unknown as { retags: MusicRetagService }).retags;

    await retags.createRetag(h.prisma as never, h.album.id, {
      requestedById: OWNER,
      coverOnly: true,
      coverReworkId: null,
    });

    expect(h.album.retagOwedAt).not.toBeNull();
  });
});
