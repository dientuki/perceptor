import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { ArtistImagesService } from './artist-images.service';
import { TrackArtistLinksService } from './track-artist-links.service';

const { ITUNES, SPOTIFY, MUSICBRAINZ } = MusicCatalogSource;
const VARIOUS = '89ad4ac3-39f7-470e-963a-56509c546377';

type Artist = {
  id: number;
  name: string;
  mbid: string | null;
  catalogLinks: { source: MusicCatalogSource; sourceId: string }[];
};
type Link = {
  trackId: number;
  position: number;
  name: string;
  artistId: number | null;
};

const entry = (
  name: string,
  mbid: string | null = null,
  source: MusicCatalogSource = SPOTIFY,
) => ({
  name,
  mbid,
  source,
  sourceId: mbid,
});

// This suite exists because a wrong link raises nothing: a compilation linked
// twice lists doubled artists, one linked before Apple's credit was separated
// creates an artist named "A & B" forever, and linking the Various Artists
// entry puts every compilation on that artist's page (Spec 154, REQ-11 REQ-12).
describe('TrackArtistLinksService', () => {
  let album: {
    compilation: boolean;
    source: MusicCatalogSource;
    editionSource: MusicCatalogSource | null;
    enrichmentCheckedAt: Date | null;
    artistId: number;
  };
  let tracks: { id: number; creditedArtists: unknown }[];
  let artists: Artist[];
  let links: Link[];
  let overrides: { trackId: number; position: number; artistId: number }[];
  let overrideCalls: jest.Mock;
  let writes: number;
  let create: jest.Mock;
  let images: { lookup: jest.Mock };
  let service: TrackArtistLinksService;

  beforeEach(() => {
    album = {
      compilation: true,
      source: SPOTIFY,
      editionSource: null,
      enrichmentCheckedAt: null,
      artistId: 1,
    };
    artists = [
      { id: 1, name: 'Various Artists', mbid: VARIOUS, catalogLinks: [] },
    ];
    tracks = [
      { id: 10, creditedArtists: [entry('Seal'), entry('Mikey Dread')] },
    ];
    links = [];
    overrides = [{ trackId: 10, position: 0, artistId: 1 }];
    overrideCalls = jest.fn();
    writes = 0;
    create = jest.fn(({ data }) => {
      const id = artists.length + 1;
      artists.push({ id, name: data.name, mbid: data.mbid, catalogLinks: [] });
      return Promise.resolve({ id });
    });
    images = { lookup: jest.fn() };
    const prisma = {
      musicAlbum: {
        findUnique: jest.fn(async () => ({
          ...album,
          tracks: tracks.map((track) => ({
            ...track,
            trackArtists: links.filter((link) => link.trackId === track.id),
          })),
        })),
      },
      musicArtist: { findMany: jest.fn(async () => [...artists]), create },
      musicTrackArtist: {
        deleteMany: jest.fn(async ({ where }) => {
          writes += 1;
          links = links.filter((link) => link.trackId !== where.trackId);
        }),
        createMany: jest.fn(async ({ data }) => {
          writes += 1;
          links.push(...data);
        }),
      },
      musicTrackArtistOverride: {
        findMany: overrideCalls,
        deleteMany: overrideCalls,
        createMany: overrideCalls,
        update: overrideCalls,
      },
      $transaction: jest.fn((fn) => fn(prisma)),
    };
    service = new TrackArtistLinksService(
      prisma,
      images as unknown as ArtistImagesService,
    );
  });

  const linked = () =>
    links.map((link) => [link.position, link.name, link.artistId]);

  it('creates the missing artists with no discography claim and links them in credit order', async () => {
    await service.link(5);

    expect(linked()).toEqual([
      [0, 'Seal', 2],
      [1, 'Mikey Dread', 3],
    ]);
    for (const [call] of create.mock.calls) {
      expect(call.data).not.toHaveProperty('discographySyncedAt');
      expect(call.data).not.toHaveProperty('catalogLinks');
      expect(call.data).not.toHaveProperty('users');
    }
    expect(images.lookup).toHaveBeenCalledTimes(2);
  });

  it('gives a MusicBrainz artist its MBID and catalog link', async () => {
    tracks[0].creditedArtists = [entry('Seal', 'mb-seal', MUSICBRAINZ)];

    await service.link(5);

    expect(create.mock.calls[0][0].data).toMatchObject({
      mbid: 'mb-seal',
      catalogLinks: { create: { source: MUSICBRAINZ, sourceId: 'mb-seal' } },
    });
  });

  it('never links the Various Artists album artist', async () => {
    tracks[0].creditedArtists = [
      entry('Various Artists'),
      entry('VA', VARIOUS, MUSICBRAINZ),
      entry('Seal'),
    ];

    await service.link(5);

    expect(linked()).toEqual([[2, 'Seal', 2]]);
  });

  it("links the album's own artist when an owner switched a real artist's album to compilation", async () => {
    artists[0] = { id: 1, name: 'Howard Shore', mbid: null, catalogLinks: [] };
    tracks[0].creditedArtists = [entry('Howard Shore'), entry('Enya')];

    await service.link(5);

    expect(linked()).toEqual([
      [0, 'Howard Shore', 1],
      [1, 'Enya', 2],
    ]);
  });

  it('links an ambiguous name to nobody', async () => {
    artists.push(
      { id: 2, name: 'Seal', mbid: null, catalogLinks: [] },
      { id: 3, name: 'SEAL', mbid: null, catalogLinks: [] },
    );
    tracks[0].creditedArtists = [entry('Seal')];

    await service.link(5);

    expect(linked()).toEqual([[0, 'Seal', null]]);
    expect(create).not.toHaveBeenCalled();
  });

  it('creates one row for an artist named on two tracks', async () => {
    tracks = [
      { id: 10, creditedArtists: [entry('UB40')] },
      { id: 11, creditedArtists: [entry('UB40')] },
    ];

    await service.link(5);

    expect(create).toHaveBeenCalledTimes(1);
    expect(links.map((link) => link.artistId)).toEqual([2, 2]);
  });

  it('links nothing on an ITUNES compilation before enrichment', async () => {
    album.source = ITUNES;

    await service.link(5);

    expect(links).toEqual([]);
    expect(create).not.toHaveBeenCalled();

    album.enrichmentCheckedAt = new Date();
    await service.link(5);

    expect(links).toHaveLength(2);
  });

  it('links nothing for an album that is not a compilation', async () => {
    album.compilation = false;

    await service.link(5);

    expect(links).toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });

  it('relink replaces the rows instead of appending, and writes nothing when unchanged', async () => {
    await service.link(5);
    tracks[0].creditedArtists = [entry('Seal')];
    await service.link(5);

    expect(linked()).toEqual([[0, 'Seal', 2]]);

    const before = writes;
    await service.link(5);
    expect(writes).toBe(before);
  });

  // Spec 173, REQ-6
  it('leaves the hand rows of a track alone while it relinks the catalog credits', async () => {
    await service.link(5);
    await service.link(5);

    expect(overrideCalls).not.toHaveBeenCalled();
    expect(overrides).toEqual([{ trackId: 10, position: 0, artistId: 1 }]);
    expect(linked()).toEqual([
      [0, 'Seal', 2],
      [1, 'Mikey Dread', 3],
    ]);
  });

  it('does not fail its caller', async () => {
    create.mockRejectedValue(new Error('database gone'));

    await expect(service.link(5)).resolves.toBeUndefined();
  });
});
