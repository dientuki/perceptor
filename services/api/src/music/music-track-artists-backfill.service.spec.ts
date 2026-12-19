import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicTrackArtistsBackfillService } from './music-track-artists-backfill.service';
import { TrackArtistLinksService } from './track-artist-links.service';
import { MusicCreditRepairService } from './music-credit-repair.service';

const { ITUNES, SPOTIFY } = MusicCatalogSource;

type Album = {
  id: number;
  source: MusicCatalogSource;
  creditedArtistsBackfilledAt: Date | null;
};
type Track = {
  id: number;
  albumId: number;
  artistCredit: string | null;
  artistMbids: string[];
  creditedArtists: unknown;
};

// This suite exists because the backfill guesses about data whose separators are gone: a
// Spotify "A, B" stored as one artist creates an artist that does not exist and tags it into
// the files, and a pass that does not remember what it did rewrites every track at every
// boot. Neither raises anywhere (Spec 154, REQ-10 REQ-12).
describe('MusicTrackArtistsBackfillService', () => {
  let albums: Album[];
  let tracks: Track[];
  let unlinked: number[];
  let writes: jest.Mock;
  let links: { link: jest.Mock };
  let service: MusicTrackArtistsBackfillService;

  const track = (
    id: number,
    albumId: number,
    artistCredit: string | null,
    mbids: string[] = [],
  ) => ({
    id,
    albumId,
    artistCredit,
    artistMbids: mbids,
    creditedArtists: [],
  });

  beforeEach(() => {
    albums = [
      { id: 1, source: ITUNES, creditedArtistsBackfilledAt: null },
      { id: 2, source: SPOTIFY, creditedArtistsBackfilledAt: null },
    ];
    tracks = [
      track(11, 1, 'Calvin Harris & Dua Lipa'),
      track(12, 1, 'Seal', ['mb-seal']),
      track(13, 1, 'A feat. B', ['mb-a', 'mb-unknown']),
      track(14, 1, null),
      track(21, 2, 'Seal, Mikey Dread'),
      track(22, 2, 'UB40'),
    ];
    unlinked = [1];
    writes = jest.fn();
    links = {
      link: jest.fn(async () => {
        unlinked = [];
      }),
    };
    const prisma = {
      musicAlbum: {
        findMany: jest.fn(async ({ where }) =>
          where.compilation
            ? unlinked.map((id) => ({ id }))
            : albums.filter(
                (album) => album.creditedArtistsBackfilledAt === null,
              ),
        ),
        updateMany: jest.fn(async ({ where, data }) => {
          writes();
          Object.assign(
            albums.find((album) => album.id === where.id)!,
            data,
          );
        }),
      },
      musicTrack: {
        findMany: jest.fn(async ({ where }) =>
          tracks.filter((row) => row.albumId === where.albumId),
        ),
        updateMany: jest.fn(async ({ where, data }) => {
          writes();
          Object.assign(
            tracks.find((row) => row.id === where.id)!,
            data,
          );
        }),
      },
      musicArtist: {
        findMany: jest.fn(async () => [{ mbid: 'mb-a', name: 'Artist A' }]),
      },
    };
    service = new MusicTrackArtistsBackfillService(
      prisma as unknown as PrismaService,
      links as unknown as TrackArtistLinksService,
      {
        run: jest.fn(async () => undefined),
      } as unknown as MusicCreditRepairService,
    );
  });

  const stored = (id: number) =>
    (
      tracks.find((row) => row.id === id)!.creditedArtists as {
        name: string;
        mbid: string | null;
      }[]
    ).map((artist) => [artist.name, artist.mbid]);

  it('fills each track only from what the database already separates', async () => {
    await service.run();

    expect(stored(11)).toEqual([['Calvin Harris & Dua Lipa', null]]);
    expect(stored(12)).toEqual([['Seal', 'mb-seal']]);
    expect(stored(13)).toEqual([]);
    expect(stored(14)).toEqual([]);
    expect(stored(21)).toEqual([]);
    expect(stored(22)).toEqual([['UB40', null]]);
    expect(links.link).toHaveBeenCalledWith(1);
  });

  it('writes nothing on a second run', async () => {
    await service.run();
    writes.mockClear();
    links.link.mockClear();

    await service.run();

    expect(writes).not.toHaveBeenCalled();
    expect(links.link).not.toHaveBeenCalled();
  });
});
