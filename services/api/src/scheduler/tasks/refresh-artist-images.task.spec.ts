import { Logger } from '@nestjs/common';
import { ArtistImageOutcome } from '@/clients/artist-image-outcome';
import { FanartClient } from '@/clients/fanart/client';
import { TheAudioDbClient } from '@/clients/theaudiodb/client';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { ArtistImagesService } from '@/music/artist-images.service';
import { RedisService } from '@/redis/redis.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RefreshArtistImagesTask } from './refresh-artist-images.task';

const DAY_MS = 24 * 60 * 60 * 1000;
const LOGO = 'https://assets.fanart.tv/fanart/logo.png';
const THUMB = 'https://assets.fanart.tv/fanart/thumb.jpg';
const failed: ArtistImageOutcome = {
  kind: 'failed',
  reason: 'unreachable',
  keyRejected: false,
};

// This suite exists because the scheduler records a run as SUCCESS unless the
// handler throws, so a sweep in which every lookup failed (fanart.tv down, a
// rotated key) would read green in Settings while nothing was looked up, and
// one that throws on a single failure would read red for a normal month. It
// also drives the real selection end to end: an artist missing its logo for
// 31 days is asked again, while one checked 10 days ago and one with both
// images are not, and nothing runs with music disabled.
// Spec 130, REQ-10 REQ-13 NFR-3 AC-10
describe('RefreshArtistImagesTask', () => {
  let prisma: MusicPrismaFake;
  let fanart: { artist: jest.Mock };
  let theAudioDb: { artist: jest.Mock };
  let musicEnabled: boolean;
  let task: RefreshArtistImagesTask;

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    fanart = { artist: jest.fn().mockResolvedValue({ kind: 'none' }) };
    theAudioDb = { artist: jest.fn().mockResolvedValue({ kind: 'none' }) };
    musicEnabled = true;
    const images = new ArtistImagesService(
      prisma as unknown as PrismaService,
      {
        read: async () => ({ musicEnabled }),
      } as unknown as MediaCapabilitiesService,
      fanart as unknown as FanartClient,
      theAudioDb as unknown as TheAudioDbClient,
      { set: jest.fn() } as unknown as RedisService,
    );
    task = new RefreshArtistImagesTask(images);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  const ago = (days: number) => new Date(Date.now() - days * DAY_MS);

  it('asks again for a 31-day-old artist missing a kind, and not for a recent or complete one', async () => {
    const due = prisma.seed('musicArtist', {
      mbid: 'due',
      thumbUrl: THUMB,
      imagesCheckedAt: ago(31),
    });
    prisma.seed('musicArtist', {
      mbid: 'recent',
      thumbUrl: THUMB,
      imagesCheckedAt: ago(10),
    });
    prisma.seed('musicArtist', {
      mbid: 'complete',
      logoUrl: LOGO,
      thumbUrl: THUMB,
      imagesCheckedAt: ago(31),
    });

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 1 });

    expect(fanart.artist.mock.calls).toEqual([['due']]);
    expect(prisma.rows('musicArtist', { id: due.id })[0].thumbUrl).toBe(THUMB);
  });

  it('throws when every lookup of the run failed', async () => {
    prisma.seed('musicArtist', { mbid: 'a' });
    prisma.seed('musicArtist', { mbid: 'b' });
    fanart.artist.mockResolvedValue(failed);

    await expect(task.run()).rejects.toThrow('every lookup failed');
  });

  it('does not throw when only some lookups failed', async () => {
    prisma.seed('musicArtist', { mbid: 'a' });
    prisma.seed('musicArtist', { mbid: 'b' });
    fanart.artist
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce({ kind: 'none' });

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 1 });
  });

  it('processes nothing and calls no source with music disabled', async () => {
    prisma.seed('musicArtist', { mbid: 'a' });
    musicEnabled = false;

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 0 });
    expect(fanart.artist).not.toHaveBeenCalled();
    expect(theAudioDb.artist).not.toHaveBeenCalled();
  });
});
