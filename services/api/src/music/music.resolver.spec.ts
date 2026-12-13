import { MusicReplaceService } from '@/music-acquisition/music-replace.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import type { ModuleRef } from '@nestjs/core';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import type { AuthPrincipal } from '@/auth/auth.types';
import type { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { ERROR_KEYS } from '@/i18n/error-keys';
import type { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import type { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { RedisService } from '@/redis/redis.service';
import { MusicLibraryService } from './music-library.service';
import type { MusicRegistrationService } from './music-registration.service';
import type { MusicSearchService } from './music-search.service';
import { MusicResolver } from './music.resolver';
import { TrackArtistLinksService } from './track-artist-links.service';
import type { MusicNewReleasesService } from './music-new-releases.service';

const USER: AuthPrincipal = {
  type: 'user',
  id: 'user-a',
  username: 'a',
  jti: 'a',
};

// This suite exists because the two edition arguments are both optional in the schema, so nothing
// but this check stops an Apple collection id being read as a MusicBrainz release id, or the
// reverse: the caller would get `edition_not_in_album` or a silently ignored argument instead of
// being told the reference is wrong (Spec 142, REQ-13 AC-13).
describe('MusicResolver.setMusicAlbumEdition', () => {
  let resolver: MusicResolver;
  let album: { source: string; mbid: string | null };
  let musicBrainz: { release: jest.Mock };

  beforeEach(() => {
    album = { source: 'ITUNES', mbid: 'release-group' };
    musicBrainz = { release: jest.fn() };
    const library = new MusicLibraryService(
      {
        musicAlbum: {
          findFirst: jest.fn(async () => ({
            id: 10,
            editionMbid: null,
            ...album,
          })),
        },
      } as unknown as PrismaService,
      musicBrainz as unknown as MusicBrainzClient,
      {} as MusicRegistrationService,
      {} as MusicAcquisitionService,
      {} as CatalogSourcesService,
      {} as MusicEnrichmentService,
      {} as ModuleRef,
      { exists: jest.fn().mockResolvedValue(0) } as unknown as RedisService,
      {} as MusicReplaceService,
      {} as MusicConvertQueueService,
      {} as TitleStatusService,
      { link: jest.fn() } as unknown as TrackArtistLinksService,
    );
    resolver = new MusicResolver(
      { assertMusicEnabled: jest.fn() } as unknown as MediaCapabilitiesService,
      {} as MusicSearchService,
      {} as MusicRegistrationService,
      library,
      {} as MusicNewReleasesService,
    );
  });

  const refusal = (key: string) => ({
    status: 400,
    response: { i18n: { key } },
  });

  it.each([
    ['both arguments', 'ITUNES', 'release', '900'],
    ['neither argument', 'ITUNES', null, null],
    ['editionSourceId on a MUSICBRAINZ album', 'MUSICBRAINZ', null, '900'],
  ])(
    'refuses %s as an invalid reference',
    async (_, source, editionMbid, editionSourceId) => {
      album.source = source;

      await expect(
        resolver.setMusicAlbumEdition(10, USER, editionMbid, editionSourceId),
      ).rejects.toMatchObject(
        refusal(ERROR_KEYS.MUSIC_INVALID_CATALOG_REFERENCE),
      );
      expect(musicBrainz.release).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['SPOTIFY', null],
    ['DISCOGS', 'release-group'],
  ])('answers that a %s album has one edition', async (source, mbid) => {
    album.source = source;
    album.mbid = mbid;

    await expect(
      resolver.setMusicAlbumEdition(10, USER, null, '900'),
    ).rejects.toMatchObject(refusal(ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED));
  });
});
