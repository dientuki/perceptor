import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import type { MusicCoverService } from '@/music-acquisition/music-cover.service';
import type { MusicFilingService } from '@/music-acquisition/music-filing.service';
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
// done to. None of those raises an error anywhere (Spec 154, REQ-4 REQ-7 AC-8).
describe('MusicCompilationService', () => {
  let h: MusicHarness;
  let service: MusicCompilationService;
  let links: { link: jest.Mock };

  beforeEach(async () => {
    h = await createMusicHarness();
    links = { link: jest.fn().mockResolvedValue(undefined) };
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
    service = new MusicCompilationService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      h.acquisition,
      retags,
      links as unknown as TrackArtistLinksService,
    );
  });

  afterEach(() => h.cleanup());

  const file = () =>
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        status: 'COMPLETED',
        filePath: `Music/A/0${index + 1}.flac`,
      }),
    );
  const runs = () => h.prisma.rows('musicAlbumRetag');

  it.each([
    [true, false],
    [false, true],
  ])(
    'stores %s on an album holding a filed file and starts its retag',
    async (value, before) => {
      h.album.compilation = before;
      file();

      await expect(
        service.set(h.album.id, value, OWNER),
      ).resolves.toMatchObject({
        compilation: value,
      });

      expect(runs()).toHaveLength(1);
      expect(h.convertQueue.enqueueRetag).toHaveBeenCalledTimes(
        h.tracks.length,
      );
      expect(links.link).toHaveBeenCalledTimes(value ? 1 : 0);
    },
  );

  it('starts no retag for an album with nothing filed', async () => {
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
