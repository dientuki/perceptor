import { Logger } from '@nestjs/common';
import { ArtistImageOutcome } from '@/clients/artist-image-outcome';
import { FanartClient } from '@/clients/fanart/client';
import { TheAudioDbClient } from '@/clients/theaudiodb/client';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import {
  ArtistImagesService,
  CATALOG_TTL_FAILED_SECONDS,
  CATALOG_TTL_FOUND_SECONDS,
  CATALOG_TTL_NONE_SECONDS,
  catalogImagesKey,
} from './artist-images.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const FANART_LOGO = 'https://assets.fanart.tv/fanart/logo.png';
const FANART_THUMB = 'https://assets.fanart.tv/fanart/thumb.jpg';
const TADB_LOGO = 'https://r2.theaudiodb.com/images/media/artist/logo/a.png';
const TADB_THUMB = 'https://r2.theaudiodb.com/images/media/artist/thumb/a.jpg';

const found = (
  logo: string | null,
  thumb: string | null,
): ArtistImageOutcome => ({
  kind: 'found',
  logo,
  thumb,
});
const none: ArtistImageOutcome = { kind: 'none' };
const failed = (keyRejected = false): ArtistImageOutcome => ({
  kind: 'failed',
  reason: keyRejected ? 'HTTP 401' : 'unreachable',
  keyRejected,
});

// This suite exists because every rule here fails as nothing more than a
// microphone placeholder: a transient failure stamped as "looked up" leaves
// the artist without images for at least 30 days, a re-check that writes a
// miss over a stored URL silently deletes a logo the artist had, TheAudioDB
// asked when fanart.tv already answered spends its small free quota for
// nothing, a lookup with music turned off keeps calling third parties after
// an admin disabled the feature, and a re-check selection that is too wide or
// too narrow either re-asks complete artists every month or never retries an
// incomplete one.
// Spec 130, REQ-2 REQ-10 REQ-13 NFR-2 NFR-3
describe('ArtistImagesService', () => {
  let prisma: MusicPrismaFake;
  let fanart: { artist: jest.Mock };
  let theAudioDb: { artist: jest.Mock };
  let redis: { set: jest.Mock };
  let musicEnabled: boolean;
  let service: ArtistImagesService;

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    fanart = { artist: jest.fn().mockResolvedValue(none) };
    theAudioDb = { artist: jest.fn().mockResolvedValue(none) };
    musicEnabled = true;
    redis = { set: jest.fn().mockResolvedValue('OK') };
    service = new ArtistImagesService(
      prisma as unknown as PrismaService,
      {
        read: async () => ({ musicEnabled }),
      } as unknown as MediaCapabilitiesService,
      fanart as unknown as FanartClient,
      theAudioDb as unknown as TheAudioDbClient,
      redis as unknown as RedisService,
    );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  const artist = (data: Record<string, unknown> = {}) =>
    prisma.seed('musicArtist', {
      mbid: `mbid-${Math.random()}`,
      name: 'X',
      ...data,
    });
  const row = (id: number) => prisma.rows('musicArtist', { id })[0];

  // Spec 130, REQ-15 NFR-9 AC-18: a key with no or the wrong TTL fills the shared
  // noeviction Redis, or freezes a transient failure as "no images" for 7 days.
  describe('lookupCatalog', () => {
    const written = () =>
      redis.set.mock.calls.map(([k, v, mode, ttl]) => [
        k,
        JSON.parse(v),
        mode,
        ttl,
      ]);

    it('keeps an image for 90 days', async () => {
      fanart.artist.mockResolvedValue(found(FANART_LOGO, FANART_THUMB));
      await service.lookupCatalog('m1');
      expect(written()).toEqual([
        [
          catalogImagesKey('m1'),
          { logoUrl: FANART_LOGO, thumbUrl: FANART_THUMB },
          'EX',
          CATALOG_TTL_FOUND_SECONDS,
        ],
      ]);
      expect(CATALOG_TTL_FOUND_SECONDS).toBe(90 * 86400);
    });

    it('fills a missing kind from TheAudioDB', async () => {
      fanart.artist.mockResolvedValue(found(FANART_LOGO, null));
      theAudioDb.artist.mockResolvedValue(found(TADB_LOGO, TADB_THUMB));
      await service.lookupCatalog('m1');
      expect(written()[0][1]).toEqual({
        logoUrl: FANART_LOGO,
        thumbUrl: TADB_THUMB,
      });
    });

    it('keeps a completed lookup with no image for 7 days', async () => {
      await service.lookupCatalog('m1');
      expect(written()).toEqual([
        [
          catalogImagesKey('m1'),
          { logoUrl: null, thumbUrl: null },
          'EX',
          CATALOG_TTL_NONE_SECONDS,
        ],
      ]);
      expect(CATALOG_TTL_NONE_SECONDS).toBe(7 * 86400);
    });

    it('leaves a 10-minute marker with no image when a source failed', async () => {
      fanart.artist.mockResolvedValue(failed());
      await service.lookupCatalog('m1');
      expect(written()).toEqual([
        [
          catalogImagesKey('m1'),
          { logoUrl: null, thumbUrl: null },
          'EX',
          CATALOG_TTL_FAILED_SECONDS,
        ],
      ]);
      expect(CATALOG_TTL_FAILED_SECONDS).toBe(600);
    });

    it('queues one lookup for an mbid while one is pending', async () => {
      await Promise.all([
        service.lookupCatalog('m1'),
        service.lookupCatalog('m1'),
      ]);
      expect(fanart.artist).toHaveBeenCalledTimes(1);
    });

    it('never runs two lookups at once', async () => {
      let active = 0;
      let peak = 0;
      fanart.artist.mockImplementation(async () => {
        peak = Math.max(peak, ++active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return none;
      });
      await Promise.all([
        service.lookupCatalog('m1'),
        service.lookupCatalog('m2'),
        artist() && service.lookup(1),
      ]);
      expect(peak).toBe(1);
    });

    it('calls nothing and writes nothing with music disabled', async () => {
      musicEnabled = false;
      await service.lookupCatalog('m1');
      expect(fanart.artist).not.toHaveBeenCalled();
      expect(redis.set).not.toHaveBeenCalled();
    });

    it('swallows a Redis failure', async () => {
      redis.set.mockRejectedValue(new Error('down'));
      await expect(service.lookupCatalog('m1')).resolves.toBeUndefined();
    });
  });

  describe('lookup', () => {
    it('does not ask TheAudioDB when fanart.tv found both kinds', async () => {
      const { id } = artist();
      fanart.artist.mockResolvedValue(found(FANART_LOGO, FANART_THUMB));

      await expect(service.lookup(id)).resolves.toBe('checked');

      expect(theAudioDb.artist).not.toHaveBeenCalled();
      expect(row(id)).toMatchObject({
        logoUrl: FANART_LOGO,
        thumbUrl: FANART_THUMB,
      });
      expect(row(id).imagesCheckedAt).toBeInstanceOf(Date);
    });

    it('fills only the kind fanart.tv lacks from TheAudioDB', async () => {
      const { id } = artist();
      fanart.artist.mockResolvedValue(found(FANART_LOGO, null));
      theAudioDb.artist.mockResolvedValue(found(TADB_LOGO, TADB_THUMB));

      await service.lookup(id);

      expect(row(id)).toMatchObject({
        logoUrl: FANART_LOGO,
        thumbUrl: TADB_THUMB,
      });
    });

    it('stores what TheAudioDB found after a fanart.tv failure but leaves the artist unchecked', async () => {
      const { id } = artist();
      fanart.artist.mockResolvedValue(failed());
      theAudioDb.artist.mockResolvedValue(found(TADB_LOGO, null));

      await expect(service.lookup(id)).resolves.toBe('failed');

      expect(row(id)).toMatchObject({
        logoUrl: TADB_LOGO,
        thumbUrl: null,
        imagesCheckedAt: null,
      });
    });

    it('leaves the artist unchecked when TheAudioDB fails', async () => {
      const { id } = artist();
      theAudioDb.artist.mockResolvedValue(failed(true));

      await expect(service.lookup(id)).resolves.toBe('failed');

      expect(row(id).imagesCheckedAt).toBeNull();
    });

    it('stamps the artist with both columns null when neither source has anything', async () => {
      const { id } = artist();

      await expect(service.lookup(id)).resolves.toBe('checked');

      expect(row(id)).toMatchObject({ logoUrl: null, thumbUrl: null });
      expect(row(id).imagesCheckedAt).toBeInstanceOf(Date);
    });

    it('never nulls a stored URL when a re-check finds nothing', async () => {
      const old = new Date(Date.now() - 40 * DAY_MS);
      const { id } = artist({ logoUrl: FANART_LOGO, imagesCheckedAt: old });

      await service.lookup(id);

      expect(row(id).logoUrl).toBe(FANART_LOGO);
      expect(row(id).imagesCheckedAt.getTime()).toBeGreaterThan(old.getTime());
    });

    it('never nulls a stored URL when a re-check fails', async () => {
      const { id } = artist({ logoUrl: FANART_LOGO, thumbUrl: FANART_THUMB });
      fanart.artist.mockResolvedValue(failed());
      theAudioDb.artist.mockResolvedValue(failed());

      await service.lookup(id);

      expect(row(id)).toMatchObject({
        logoUrl: FANART_LOGO,
        thumbUrl: FANART_THUMB,
      });
    });

    it('never replaces a stored URL with a TheAudioDB fallback', async () => {
      const { id } = artist({ logoUrl: FANART_LOGO });
      theAudioDb.artist.mockResolvedValue(found(TADB_LOGO, TADB_THUMB));

      await service.lookup(id);

      expect(row(id)).toMatchObject({
        logoUrl: FANART_LOGO,
        thumbUrl: TADB_THUMB,
      });
    });

    it('calls no source while music is disabled', async () => {
      const { id } = artist();
      musicEnabled = false;

      await expect(service.lookup(id)).resolves.toBe('skipped');

      expect(fanart.artist).not.toHaveBeenCalled();
      expect(theAudioDb.artist).not.toHaveBeenCalled();
      expect(row(id).imagesCheckedAt).toBeNull();
    });

    it('runs lookups one at a time and asks once for an artist already queued', async () => {
      const a = artist();
      const b = artist();
      let active = 0;
      let peak = 0;
      fanart.artist.mockImplementation(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setImmediate(resolve));
        active -= 1;
        return none;
      });

      await Promise.all([
        service.lookup(a.id),
        service.lookup(b.id),
        service.lookup(a.id),
      ]);

      expect(peak).toBe(1);
      expect(fanart.artist).toHaveBeenCalledTimes(2);
    });
  });

  describe('backfill', () => {
    it('looks up only never-checked artists', async () => {
      const fresh = artist();
      artist({ imagesCheckedAt: new Date() });

      await expect(service.backfill()).resolves.toEqual({
        candidates: 1,
        checked: 1,
        failed: 0,
      });

      expect(fanart.artist).toHaveBeenCalledTimes(1);
      expect(fanart.artist).toHaveBeenCalledWith(fresh.mbid);
    });

    it('calls no source while music is disabled', async () => {
      artist();
      musicEnabled = false;

      await service.backfill();

      expect(fanart.artist).not.toHaveBeenCalled();
      expect(theAudioDb.artist).not.toHaveBeenCalled();
    });

    it('logs a rejected TheAudioDB key once per run, not once per artist', async () => {
      artist();
      artist();
      artist();
      theAudioDb.artist.mockResolvedValue(failed(true));
      const warn = Logger.prototype.warn as jest.Mock;

      await service.backfill();

      const rejections = warn.mock.calls.filter(([line]) =>
        String(line).includes('rejected the key'),
      );
      expect(rejections).toHaveLength(1);
    });
  });

  describe('recheckDue', () => {
    it('selects never-checked artists and artists missing a kind checked at least 30 days ago', async () => {
      const now = new Date('2026-12-01T12:00:00Z');
      const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
      const due = artist({ thumbUrl: FANART_THUMB, imagesCheckedAt: ago(31) });
      const never = artist();
      artist({ thumbUrl: FANART_THUMB, imagesCheckedAt: ago(10) });
      artist({
        logoUrl: FANART_LOGO,
        thumbUrl: FANART_THUMB,
        imagesCheckedAt: ago(31),
      });

      const summary = await service.recheckDue(now);

      expect(summary.candidates).toBe(2);
      expect(fanart.artist.mock.calls.map(([mbid]) => mbid)).toEqual([
        due.mbid,
        never.mbid,
      ]);
    });

    it('counts failed lookups separately from checked ones', async () => {
      artist();
      artist();
      fanart.artist.mockResolvedValueOnce(failed()).mockResolvedValueOnce(none);

      await expect(service.recheckDue()).resolves.toEqual({
        candidates: 2,
        checked: 1,
        failed: 1,
      });
    });

    it('calls no source while music is disabled', async () => {
      artist();
      musicEnabled = false;

      await expect(service.recheckDue()).resolves.toEqual({
        candidates: 0,
        checked: 0,
        failed: 0,
      });
      expect(fanart.artist).not.toHaveBeenCalled();
    });
  });
});
