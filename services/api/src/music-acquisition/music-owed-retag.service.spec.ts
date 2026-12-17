import { Logger } from '@nestjs/common';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicRetagService } from './music-retag.service';
import { MusicOwedRetagService } from './music-owed-retag.service';
import type { MusicCoverService } from './music-cover.service';
import type { MusicFilingService } from './music-filing.service';
import type { MusicLibraryPathsService } from './music-library-paths.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
} from './testing/music-harness';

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
      {} as MusicLibraryPathsService,
    );
    sweeper = new MusicOwedRetagService(
      h.prisma as unknown as PrismaService,
      retags,
    );
  });

  afterEach(() => h.cleanup());

  const mark = () =>
    Object.assign(h.album, { retagOwedAt: new Date(), retagOwedById: OWNER });
  const runs = () => h.prisma.rows('musicAlbumRetag');

  it('starts the retag of an idle marked album, clears the mark and queues its files', async () => {
    mark();

    await sweeper.sweep();

    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({
      albumId: h.album.id,
      requestedById: OWNER,
      coverOnly: false,
    });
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
    await (h.prisma as unknown as PrismaService).musicAlbum.delete({
      where: { id: h.album.id },
    });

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

  // Spec 163, REQ-2 REQ-3 REQ-5 REQ-7
  describe('late identity promotion', () => {
    const lateMark = () =>
      Object.assign(h.album, {
        filedWithoutIdentityAt: new Date(),
        editionMbid: 'mbid-late',
      });

    it('promotes a marked album that now has a release and starts its retag in the same tick', async () => {
      lateMark();

      await sweeper.sweep();

      expect(h.album.filedWithoutIdentityAt).toBeNull();
      expect(h.album.retagOwedAt).toBeNull();
      expect(runs()).toHaveLength(1);
      expect(runs()[0]).toMatchObject({
        albumId: h.album.id,
        requestedById: OWNER,
      });
    });

    it('leaves a marked album with no release untouched', async () => {
      Object.assign(h.album, {
        filedWithoutIdentityAt: new Date(),
        editionMbid: null,
      });

      await sweeper.sweep();

      expect(h.album.filedWithoutIdentityAt).not.toBeNull();
      expect(h.album.retagOwedAt ?? null).toBeNull();
      expect(runs()).toHaveLength(0);
    });

    it('leaves the mark and warns about nothing when the album has no owner', async () => {
      lateMark();
      const prisma = h.prisma as unknown as PrismaService;
      await prisma.userMusicAlbum.deleteMany({
        where: { albumId: h.album.id },
      });
      const warn = jest.spyOn(Logger.prototype, 'warn');

      await sweeper.sweep();

      expect(h.album.filedWithoutIdentityAt).not.toBeNull();
      expect(h.album.retagOwedAt ?? null).toBeNull();
      expect(runs()).toHaveLength(0);
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('only clears the mark of an album already owed, keeping who and when', async () => {
      const owedAt = new Date('2026-01-01T00:00:00Z');
      Object.assign(h.album, {
        retagOwedAt: owedAt,
        retagOwedById: 'someone-else',
      });
      lateMark();
      h.tracks[0].status = 'ENCODING';

      await sweeper.sweep();

      expect(h.album.filedWithoutIdentityAt).toBeNull();
      expect(h.album.retagOwedAt).toEqual(owedAt);
      expect(h.album.retagOwedById).toBe('someone-else');
    });

    it('keeps a promoted album owed while busy and starts it on a later tick', async () => {
      lateMark();
      h.tracks[0].status = 'ENCODING';

      await sweeper.sweep();

      expect(h.album.filedWithoutIdentityAt).toBeNull();
      expect(h.album.retagOwedAt).not.toBeNull();
      expect(h.album.retagOwedById).toBe(OWNER);
      expect(runs()).toHaveLength(0);

      h.tracks[0].status = 'COMPLETED';
      await sweeper.sweep();

      expect(runs()).toHaveLength(1);
      expect(h.album.retagOwedAt).toBeNull();
    });

    it('promotes an album whose release came from a dedup fold with no enrichment', async () => {
      Object.assign(h.album, {
        filedWithoutIdentityAt: new Date(),
        editionMbid: 'mbid-folded',
        enrichedAt: null,
      });

      await sweeper.sweep();

      expect(h.album.filedWithoutIdentityAt).toBeNull();
      expect(runs()).toHaveLength(1);
    });
  });
});
