import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { rejectionKey } from '@/music-acquisition/testing/music-harness';
import { MusicAlbumGenresService } from './music-album-genres.service';

const OWNER = 'owner';

// This suite exists because a hand genre list is shared by every owner of an album and ends up in
// the tags of its files (Spec 144, REQ-1 REQ-4 AC-9): a list accepted past its limits, a
// case-duplicate stored twice, an order lost on the way to the rows, a reset that leaves the old
// list, or a missing ownership clause all answer successfully.
describe('MusicAlbumGenresService', () => {
  let genres: { id: number; name: string }[];
  let overrides: { albumId: number; genreId: number; position: number }[];
  let service: MusicAlbumGenresService;

  const sameName = (a: string, b: string) =>
    a.toLowerCase() === b.toLowerCase();

  beforeEach(() => {
    genres = [{ id: 1, name: 'rock' }];
    overrides = [{ albumId: 10, genreId: 1, position: 0 }];
    const prisma = {
      musicAlbum: {
        findFirst: jest.fn(async ({ where }) =>
          where.users.some.userId === OWNER ? { id: 10 } : null,
        ),
        findUniqueOrThrow: jest.fn(async () => ({
          id: 10,
          secondaryTypes: [],
          enrichedFrom: [],
          firstReleaseDate: null,
          genres: [{ votes: 1, genre: { name: 'pop' } }],
          genreOverrides: overrides.map((row) => ({
            position: row.position,
            genre: genres.find((genre) => genre.id === row.genreId)!,
          })),
        })),
      },
      musicGenre: {
        createMany: jest.fn(async ({ data }) => {
          for (const { name } of data)
            if (!genres.some((genre) => sameName(genre.name, name)))
              genres.push({ id: genres.length + 1, name });
        }),
        findMany: jest.fn(async () => genres),
        findFirst: jest.fn(
          async ({ where }) =>
            genres.find((genre) => sameName(genre.name, where.name)) ?? null,
        ),
      },
      musicAlbumGenreOverride: {
        deleteMany: jest.fn(async () => {
          overrides = [];
        }),
        createMany: jest.fn(async ({ data }) => {
          overrides.push(...data);
        }),
      },
      $queryRaw: jest.fn(async () => []),
      $transaction: jest.fn(async (fn) => fn(prisma)),
    };
    service = new MusicAlbumGenresService(
      prisma as unknown as PrismaService,
      { assertMusicEnabled: jest.fn() } as unknown as MediaCapabilitiesService,
    );
  });

  it.each([
    ['no name', []],
    ['eleven names', Array.from({ length: 11 }, (_, i) => `g${i}`)],
    ['a blank name', ['pop', '   ']],
    ['a name of 192 characters', ['x'.repeat(192)]],
  ])('refuses %s and keeps the stored list', async (_label, list) => {
    expect(await rejectionKey(service.set(10, list, OWNER))).toBe(
      ERROR_KEYS.MUSIC_GENRES_INVALID,
    );
    expect(overrides).toEqual([{ albumId: 10, genreId: 1, position: 0 }]);
  });

  it('replaces the list in order, trimmed, one name per case-duplicate, reusing a known genre', async () => {
    const album = await service.set(
      10,
      [' Indie Rock ', 'ROCK', 'indie rock'],
      OWNER,
    );

    expect(album.genres).toEqual(['Indie Rock', 'rock']);
    expect(album.genresEdited).toBe(true);
    expect(overrides).toEqual([
      { albumId: 10, genreId: 2, position: 0 },
      { albumId: 10, genreId: 1, position: 1 },
    ]);
  });

  it('goes back to the catalog genres on null', async () => {
    const album = await service.set(10, null, OWNER);

    expect(overrides).toEqual([]);
    expect(album).toMatchObject({ genres: ['pop'], genresEdited: false });
  });

  it('answers not_available to a user who does not own the album', async () => {
    expect(await rejectionKey(service.set(10, ['pop'], 'stranger'))).toBe(
      ERROR_KEYS.MUSIC_NOT_AVAILABLE,
    );
    expect(overrides).toHaveLength(1);
  });
});
