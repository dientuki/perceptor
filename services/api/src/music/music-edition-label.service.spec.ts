import { NotFoundException } from '@nestjs/common';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { RedisService } from '@/redis/redis.service';
import {
  editionCacheKey,
  MusicEditionLabelService,
} from './music-edition-label.service';

const MBID = '1dcebb0e-5d90-4e66-8ce6-ef03908d2bd2';

// The label is read on every album page view and MusicBrainz is gated to one
// request every 1.1 s, so the bugs this suite defends against are a label
// that goes to MusicBrainz on every view, a failure that is cached as if it
// were an answer, and a failed read that breaks the page instead of leaving
// the id (Spec 148, REQ-11 NFR-5 AC-13).
describe('MusicEditionLabelService (Spec 148, REQ-11)', () => {
  const store = new Map<string, string>();
  const redis = {
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    set: jest.fn((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve('OK');
    }),
  };
  const musicBrainz = { edition: jest.fn() };
  const service = new MusicEditionLabelService(
    redis as unknown as RedisService,
    musicBrainz as unknown as MusicBrainzClient,
  );
  const edition = {
    mbid: MBID,
    title: 'The Nexus',
    disambiguation: 'limited edition',
    format: 'CD',
    country: 'XE',
  };

  beforeEach(() => {
    store.clear();
    jest.clearAllMocks();
  });

  it('reads MusicBrainz once and serves the second view from Redis', async () => {
    musicBrainz.edition.mockResolvedValue(edition);
    expect(await service.labelOf(MBID, 'The Nexus')).toBe(
      'Limited Edition - CD - Europe',
    );
    expect(await service.labelOf(MBID, 'The Nexus')).toBe(
      'Limited Edition - CD - Europe',
    );
    expect(musicBrainz.edition).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      editionCacheKey(MBID),
      expect.any(String),
      'EX',
      30 * 24 * 60 * 60,
    );
  });

  it('caches an edition MusicBrainz does not know, for less time', async () => {
    musicBrainz.edition.mockRejectedValue(new NotFoundException());
    expect(await service.labelOf(MBID, 'The Nexus')).toBeNull();
    expect(await service.labelOf(MBID, 'The Nexus')).toBeNull();
    expect(musicBrainz.edition).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      editionCacheKey(MBID),
      'null',
      'EX',
      7 * 24 * 60 * 60,
    );
  });

  it('answers null and caches nothing when MusicBrainz is unavailable', async () => {
    musicBrainz.edition.mockRejectedValue(
      new CatalogSourceError('MUSICBRAINZ', 'unavailable'),
    );
    expect(await service.labelOf(MBID, 'The Nexus')).toBeNull();
    expect(redis.set).not.toHaveBeenCalled();
    musicBrainz.edition.mockResolvedValue(edition);
    expect(await service.labelOf(MBID, 'The Nexus')).toBe(
      'Limited Edition - CD - Europe',
    );
  });

  it('answers null when Redis fails', async () => {
    redis.get.mockRejectedValueOnce(new Error('redis down'));
    expect(await service.labelOf(MBID, 'The Nexus')).toBeNull();
  });
});
