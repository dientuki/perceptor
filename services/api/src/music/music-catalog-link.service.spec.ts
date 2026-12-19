import { NotFoundException } from '@nestjs/common';
import { MusicCatalogLinkReason, MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { itunesError } from '@/clients/itunes/errors';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { VARIOUS_ARTISTS_MBID } from '@/music-acquisition/library-path';
import { MusicCatalogLinkService } from './music-catalog-link.service';
import { MusicArtistMergeService } from './music-artist-merge.service';

import { applyRockNacionalSafely } from './rock-nacional';

jest.mock('./rock-nacional', () => ({
  ...jest.requireActual<object>('./rock-nacional'),
  applyRockNacionalSafely: jest.fn().mockResolvedValue(undefined),
}));

const applier = jest.mocked(applyRockNacionalSafely);

const { MUSICBRAINZ, ITUNES } = MusicCatalogSource;

function album(source: MusicCatalogSource, title: string, year: number) {
  return {
    source,
    title,
    artistName: 'Beckett',
    year,
    barcode: null,
    secondaryTypes: [],
  };
}

// This suite exists because a wrong link raises nothing: a namesake's albums
// land in the followed artist's discography and get acquired by its followers,
// and a check stamped after a catalog failed is never retried, so the artist
// stays unlinked for good (Spec 140, REQ-11 NFR-5 AC-7).
describe('MusicCatalogLinkService', () => {
  let service: MusicCatalogLinkService;
  let prisma: {
    musicArtist: {
      findUniqueOrThrow: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    musicArtistCatalogLink: { findUnique: jest.Mock; create: jest.Mock };
  };
  let catalog: {
    enabledSources: jest.Mock;
    searchArtists: jest.Mock;
    albumsOfArtist: jest.Mock;
  };
  let musicBrainz: { artistUrlRelations: jest.Mock; artist: jest.Mock };
  let merges: { merge: jest.Mock };
  let theirs: Record<string, ReturnType<typeof album>[]>;

  const candidates = (...ids: string[]) =>
    ids.map((sourceId) => ({
      sourceId,
      name: 'Beckett',
      sourceUrl: `https://apple/${sourceId}`,
    }));
  const both = [album(ITUNES, 'First', 2010), album(ITUNES, 'Second', 2015)];

  beforeEach(() => {
    applier.mockClear();
    theirs = {};
    prisma = {
      musicArtist: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 7,
          name: 'Beckett',
          mbid: 'mb-a',
          catalogLinks: [{ source: MUSICBRAINZ, sourceId: 'mb-a' }],
          albums: [],
        }),
        findUnique: jest.fn().mockResolvedValue({ name: 'Beckett' }),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      musicArtistCatalogLink: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };
    catalog = {
      enabledSources: jest.fn().mockResolvedValue([MUSICBRAINZ, ITUNES]),
      searchArtists: jest.fn().mockResolvedValue(candidates('1')),
      albumsOfArtist: jest.fn(async (source: MusicCatalogSource, id: string) =>
        source === MUSICBRAINZ
          ? [
              album(MUSICBRAINZ, 'First', 2010),
              album(MUSICBRAINZ, 'Second', 2015),
            ]
          : (theirs[id] ?? []),
      ),
    };
    musicBrainz = {
      artistUrlRelations: jest.fn().mockResolvedValue([]),
      artist: jest.fn().mockResolvedValue({ country: 'AR' }),
    };
    merges = {
      merge: jest.fn().mockResolvedValue({ merged: true, survivorId: 99 }),
    };
    service = new MusicCatalogLinkService(
      prisma as unknown as PrismaService,
      catalog as unknown as CatalogSourcesService,
      musicBrainz as unknown as MusicBrainzClient,
      merges as unknown as MusicArtistMergeService,
    );
  });

  const written = () =>
    prisma.musicArtistCatalogLink.create.mock.calls.map((call) => call[0].data);

  it('links through a MusicBrainz URL relationship without searching by name', async () => {
    musicBrainz.artistUrlRelations.mockResolvedValue([
      { source: ITUNES, kind: 'artist', id: '42' },
    ]);

    await expect(service.link(7)).resolves.toBe(true);

    expect(written()).toEqual([
      expect.objectContaining({
        artistId: 7,
        source: ITUNES,
        sourceId: '42',
        linkedBy: MusicCatalogLinkReason.URL_RELATION,
      }),
    ]);
    expect(catalog.searchArtists).not.toHaveBeenCalled();
    expect(prisma.musicArtist.update).toHaveBeenCalled();
  });

  it('links the one namesake that shares two albums', async () => {
    theirs['1'] = both;

    await service.link(7);

    expect(written()).toEqual([
      expect.objectContaining({
        sourceId: '1',
        linkedBy: MusicCatalogLinkReason.DISCOGRAPHY_OVERLAP,
      }),
    ]);
  });

  it('links nothing on a single shared album, even listed in two editions', async () => {
    theirs['1'] = [
      album(ITUNES, 'First', 2010),
      album(ITUNES, 'First (Deluxe Edition)', 2012),
    ];

    await service.link(7);

    expect(written()).toEqual([]);
    expect(prisma.musicArtist.update).toHaveBeenCalled();
  });

  it('links a Spotify artist on the one album it has', async () => {
    prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
      id: 7,
      name: 'Beckett',
      mbid: null,
      source: MusicCatalogSource.SPOTIFY,
      catalogLinks: [{ source: MusicCatalogSource.SPOTIFY, sourceId: 'sp-1' }],
      albums: [
        {
          ...album(MusicCatalogSource.SPOTIFY, 'First', 2010),
          firstReleaseDate: '2010-01-01',
        },
      ],
    });
    catalog.enabledSources.mockResolvedValue([ITUNES]);
    theirs['1'] = [album(ITUNES, 'First', 2010)];

    await service.link(7);

    expect(written()).toEqual([
      expect.objectContaining({ source: ITUNES, sourceId: '1' }),
    ]);
  });

  it('links nothing when two namesakes both pass', async () => {
    catalog.searchArtists.mockResolvedValue(candidates('1', '2'));
    theirs['1'] = both;
    theirs['2'] = both;

    await service.link(7);

    expect(written()).toEqual([]);
  });

  it('never re-links a candidate another artist holds', async () => {
    theirs['1'] = both;
    prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
      artistId: 99,
    });

    await service.link(7);

    expect(written()).toEqual([]);
  });

  describe('merging a row with the artist that holds its catalog id', () => {
    // Spec 168, REQ-1
    it('merges when the one passing candidate is held by a same-named row', async () => {
      theirs['1'] = both;
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 99,
      });

      await expect(service.link(7)).resolves.toBe(true);

      expect(merges.merge).toHaveBeenCalledWith(7, 99, expect.any(String));
      expect(prisma.musicArtist.update).not.toHaveBeenCalled();
      expect(written()).toEqual([]);
    });

    it('does not merge when the holder has another name', async () => {
      theirs['1'] = both;
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 99,
      });
      prisma.musicArtist.findUnique.mockResolvedValue({ name: 'Other' });

      await service.link(7);

      expect(merges.merge).not.toHaveBeenCalled();
    });

    it('does not merge when the held candidate fails the overlap test', async () => {
      theirs['1'] = [album(ITUNES, 'Unrelated', 1999)];
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 99,
      });

      await service.link(7);

      expect(merges.merge).not.toHaveBeenCalled();
    });

    it('logs ambiguous and merges nothing with two passing candidates', async () => {
      catalog.searchArtists.mockResolvedValue(candidates('1', '2'));
      theirs['1'] = both;
      theirs['2'] = both;
      const log = jest.spyOn(
        (service as unknown as { logger: { log: () => void } }).logger,
        'log',
      );

      await service.link(7);

      expect(merges.merge).not.toHaveBeenCalled();
      expect(written()).toEqual([]);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('ambiguous'));
    });

    it('merges nothing when two held candidates pass', async () => {
      catalog.searchArtists.mockResolvedValue(candidates('1', '2'));
      theirs['1'] = both;
      theirs['2'] = both;
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 99,
      });

      await service.link(7);

      expect(merges.merge).not.toHaveBeenCalled();
    });
  });

  it('compares an artist with no MBID and no albums through its own catalog discography', async () => {
    prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
      id: 7,
      name: 'Beckett',
      mbid: null,
      catalogLinks: [{ source: ITUNES, sourceId: '1' }],
      albums: [],
    });
    theirs['1'] = both;
    catalog.searchArtists.mockResolvedValue(candidates('mb-a'));

    await service.link(7);

    expect(written()).toEqual([
      expect.objectContaining({ source: MUSICBRAINZ, sourceId: 'mb-a' }),
    ]);
  });

  // Spec 142, REQ-3
  describe('an artist registered from Apple', () => {
    const mbArtists = (...ids: string[]) =>
      ids.map((sourceId) => ({
        sourceId,
        name: 'Beckett',
        sourceUrl: `https://mb/${sourceId}`,
      }));
    const appleRef = (id: string) => [{ source: ITUNES, kind: 'artist', id }];

    beforeEach(() => {
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        id: 7,
        name: 'Beckett',
        mbid: null,
        source: ITUNES,
        catalogLinks: [{ source: ITUNES, sourceId: '1' }],
        albums: [],
      });
      theirs['1'] = both;
    });

    it('links the MusicBrainz artist whose URL relationships point at it, and keeps its MBID', async () => {
      catalog.searchArtists.mockResolvedValue(mbArtists('mb-other', 'mb-a'));
      musicBrainz.artistUrlRelations.mockImplementation(async (id: string) =>
        appleRef(id === 'mb-a' ? '1' : '999'),
      );

      await expect(service.link(7)).resolves.toBe(true);

      expect(written()).toEqual([
        expect.objectContaining({
          source: MUSICBRAINZ,
          sourceId: 'mb-a',
          linkedBy: MusicCatalogLinkReason.URL_RELATION,
        }),
      ]);
      expect(prisma.musicArtist.update).toHaveBeenCalledWith({
        where: { id: 7 },
        data: { mbid: 'mb-a' },
      });
    });

    it('falls back to two shared albums when no relationship points at it', async () => {
      catalog.searchArtists.mockResolvedValue(mbArtists('mb-a'));

      await service.link(7);

      expect(written()).toEqual([
        expect.objectContaining({
          source: MUSICBRAINZ,
          sourceId: 'mb-a',
          linkedBy: MusicCatalogLinkReason.DISCOGRAPHY_OVERLAP,
        }),
      ]);
    });

    it('links nothing between two namesakes that both share the albums', async () => {
      catalog.searchArtists.mockResolvedValue(mbArtists('mb-a', 'mb-b'));

      await service.link(7);

      expect(written()).toEqual([]);
      expect(prisma.musicArtist.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { mbid: expect.anything() } }),
      );
    });

    it('does not guess by name when a relationship could not be read', async () => {
      catalog.searchArtists.mockResolvedValue(mbArtists('mb-a'));
      musicBrainz.artistUrlRelations.mockRejectedValue(new Error('503'));

      await expect(service.link(7)).resolves.toBe(false);

      expect(written()).toEqual([]);
    });

    // An Apple or Spotify catalog names no country, so an artist linked to
    // MusicBrainz kept an empty country for good and every lookup by country
    // missed it, with no error anywhere (Spec 142, REQ-3 REQ-16).
    describe('country', () => {
      beforeEach(() => {
        catalog.searchArtists.mockResolvedValue(mbArtists('mb-a'));
        musicBrainz.artistUrlRelations.mockResolvedValue(appleRef('1'));
      });

      it('copies the MusicBrainz country when the link is written', async () => {
        await expect(service.link(7)).resolves.toBe(true);

        expect(musicBrainz.artist).toHaveBeenCalledWith('mb-a');
        expect(prisma.musicArtist.updateMany).toHaveBeenCalledWith({
          where: { id: 7, country: null },
          data: { country: 'AR' },
        });
      });

      // Spec 175, REQ-7
      it('applies Rock Nacional to every album once it stores AR', async () => {
        await service.link(7);

        expect(applier).toHaveBeenCalledWith(prisma, expect.anything(), 7, 'all');
      });

      it('applies nothing when the stored country is not AR', async () => {
        musicBrainz.artist.mockResolvedValue({ country: 'UY' });

        await service.link(7);

        expect(prisma.musicArtist.updateMany).toHaveBeenCalled();
        expect(applier).not.toHaveBeenCalled();
      });

      it('applies nothing when the country was already set', async () => {
        prisma.musicArtist.updateMany.mockResolvedValue({ count: 0 });

        await service.link(7);

        expect(musicBrainz.artist).toHaveBeenCalled();
        expect(applier).not.toHaveBeenCalled();
      });

      it('keeps a country the artist already has', async () => {
        prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
          id: 7,
          name: 'Beckett',
          mbid: null,
          source: ITUNES,
          country: 'UY',
          catalogLinks: [{ source: ITUNES, sourceId: '1' }],
          albums: [],
        });

        await service.link(7);

        expect(musicBrainz.artist).not.toHaveBeenCalled();
        expect(prisma.musicArtist.updateMany).not.toHaveBeenCalled();
      });

      it('writes no country when MusicBrainz names none', async () => {
        musicBrainz.artist.mockResolvedValue({ country: null });

        await service.link(7);

        expect(prisma.musicArtist.updateMany).not.toHaveBeenCalled();
      });

      it('still links when the country cannot be read', async () => {
        musicBrainz.artist.mockRejectedValue(new Error('503'));

        await expect(service.link(7)).resolves.toBe(true);

        expect(written()).toEqual([
          expect.objectContaining({ source: MUSICBRAINZ, sourceId: 'mb-a' }),
        ]);
        expect(prisma.musicArtist.update).toHaveBeenCalledWith({
          where: { id: 7 },
          data: { mbid: 'mb-a' },
        });
      });
    });
  });

  it('leaves the artist unchecked when the catalog fails', async () => {
    catalog.searchArtists.mockRejectedValue(itunesError('unavailable'));

    await expect(service.link(7)).resolves.toBe(false);

    expect(prisma.musicArtist.update).not.toHaveBeenCalled();
  });

  it('does not guess by name when the URL relationships could not be read', async () => {
    musicBrainz.artistUrlRelations.mockRejectedValue(new Error('503'));
    theirs['1'] = both;

    await expect(service.link(7)).resolves.toBe(false);

    expect(written()).toEqual([]);
  });

  it('falls back to the overlap rule when MusicBrainz answers it has no relationships page', async () => {
    musicBrainz.artistUrlRelations.mockRejectedValue(new NotFoundException());
    theirs['1'] = both;

    await service.link(7);

    expect(written()).toHaveLength(1);
  });

  // Spec 140, Amendments 0.5.0: a compilation placeholder has no discography
  // to compare, and paging MusicBrainz's through the 1.1 s gate held a
  // playlist import's enrichment for minutes.
  describe.each([
    ['its name', { name: 'Various Artists', mbid: null, catalogLinks: [] }],
    [
      'its name in another case',
      { name: 'various  ARTISTS', mbid: null, catalogLinks: [] },
    ],
    [
      'its MusicBrainz id',
      { name: 'Varios', mbid: VARIOUS_ARTISTS_MBID, catalogLinks: [] },
    ],
    [
      'a stored MusicBrainz link',
      {
        name: 'Varios',
        mbid: null,
        catalogLinks: [{ source: MUSICBRAINZ, sourceId: VARIOUS_ARTISTS_MBID }],
      },
    ],
  ])('an artist recognised by %s', (_label, artist) => {
    it('answers complete without asking any catalog', async () => {
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        id: 189,
        albums: [],
        ...artist,
      });

      await expect(service.link(189)).resolves.toBe(true);

      expect(catalog.enabledSources).not.toHaveBeenCalled();
      expect(catalog.searchArtists).not.toHaveBeenCalled();
      expect(catalog.albumsOfArtist).not.toHaveBeenCalled();
      expect(musicBrainz.artistUrlRelations).not.toHaveBeenCalled();
      expect(written()).toEqual([]);
      expect(prisma.musicArtist.update).toHaveBeenCalledWith({
        where: { id: 189 },
        data: { catalogLinksCheckedAt: expect.any(Date) },
      });
    });
  });

  it('still compares the discography of an artist whose name merely contains Various', async () => {
    prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
      id: 8,
      name: 'Various Cruelties',
      mbid: null,
      catalogLinks: [],
      albums: ['First', 'Second'].map((title) => ({
        source: ITUNES,
        title,
        firstReleaseDate: '2010',
        barcode: null,
        secondaryTypes: [],
      })),
    });

    await service.link(8);

    expect(catalog.searchArtists).toHaveBeenCalled();
  });
});
