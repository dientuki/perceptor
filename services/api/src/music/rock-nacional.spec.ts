import { Logger } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import {
  applyRockNacional,
  applyRockNacionalSafely,
  isArgentine,
  isRockGenre,
  ROCK_NACIONAL,
  withRockNacionalFirst,
} from './rock-nacional';

// This suite exists because every failure of the Rock Nacional rule is silent: a word test loosened
// to a substring tags Rockabilly or Krautrock as Argentine rock, a dropped country check labels
// Foo Fighters, a missing write leaves an Argentine rock album without the genre, and a non-additive
// or non-idempotent write duplicates or removes genres. Each produces a normal-looking library with
// no error anywhere.
describe('isRockGenre', () => {
  it.each([
    'Rock',
    'Hard rock',
    'Blues rock',
    'Rock y Alternativo',
    'Alternativa y rock en español',
    'J-rock',
    'Rock and roll',
    'ROCK',
    'Róck',
    'Pop-Rock',
  ])('counts %s', (name) => {
    expect(isRockGenre(name)).toBe(true);
  });

  it.each([
    'Rockabilly',
    'Krautrock',
    'Rocksteady',
    'Heavy metal',
    'Rock Nacional',
    'rock nacional',
  ])('does not count %s', (name) => {
    expect(isRockGenre(name)).toBe(false);
  });
});

describe('isArgentine', () => {
  it('accepts only AR', () => {
    expect(isArgentine('AR')).toBe(true);
    expect(isArgentine('US')).toBe(false);
    expect(isArgentine(null)).toBe(false);
  });
});

describe('withRockNacionalFirst', () => {
  it('moves the genre to the front and keeps the rest in order', () => {
    expect(withRockNacionalFirst(['pop', 'Rock Nacional', 'rock'])).toEqual([
      'Rock Nacional',
      'pop',
      'rock',
    ]);
  });

  it('leaves a list without it untouched', () => {
    expect(withRockNacionalFirst(['pop', 'rock'])).toEqual(['pop', 'rock']);
  });
});

describe('applyRockNacional', () => {
  let fake: MusicPrismaFake;
  let prisma: PrismaService;

  beforeEach(() => {
    fake = new MusicPrismaFake();
    prisma = fake as unknown as PrismaService;
  });

  const artist = (country: string | null) =>
    fake.seed('musicArtist', { name: 'La Renga', mbid: null, country });
  const album = (artistId: number) =>
    fake.seed('musicAlbum', { artistId, mbid: null, title: 'Despedazando' });
  const genre = (name: string) => {
    const existing = fake.rows('musicGenre', { name })[0];
    return existing ?? fake.seed('musicGenre', { name });
  };
  const albumGenre = (albumId: number, name: string) =>
    fake.seed('musicAlbumGenre', {
      albumId,
      genreId: genre(name).id,
      votes: 3,
      fromApple: false,
    });
  const artistGenre = (artistId: number, name: string) =>
    fake.seed('musicArtistGenre', {
      artistId,
      genreId: genre(name).id,
      votes: 3,
    });
  const nameOf = (genreId: unknown) =>
    fake.rows('musicGenre', { id: genreId as number })[0].name;
  const albumNames = (albumId: number) =>
    fake.rows('musicAlbumGenre', { albumId }).map((row) => nameOf(row.genreId));
  const artistNames = (artistId: number) =>
    fake
      .rows('musicArtistGenre', { artistId })
      .map((row) => nameOf(row.genreId));

  it('adds the genre to the album and the artist for AR with a rock album genre', async () => {
    const a = artist('AR');
    const b = album(a.id);
    albumGenre(b.id, 'hard rock');

    await applyRockNacional(prisma, a.id, [b.id]);

    expect(albumNames(b.id)).toEqual(['hard rock', ROCK_NACIONAL]);
    expect(artistNames(a.id)).toEqual([ROCK_NACIONAL]);
  });

  it("adds the genre to the album from the artist's rock genre alone", async () => {
    const a = artist('AR');
    const b = album(a.id);
    artistGenre(a.id, 'punk rock');

    await applyRockNacional(prisma, a.id, [b.id]);

    expect(albumNames(b.id)).toEqual([ROCK_NACIONAL]);
    expect(artistNames(a.id)).toEqual(['punk rock', ROCK_NACIONAL]);
  });

  it('adds the genre to the artist when one album among several is rock', async () => {
    const a = artist('AR');
    const metal = album(a.id);
    const rock = album(a.id);
    albumGenre(metal.id, 'heavy metal');
    albumGenre(rock.id, 'rock');

    await applyRockNacional(prisma, a.id, [metal.id]);

    expect(artistNames(a.id)).toEqual([ROCK_NACIONAL]);
    expect(albumNames(metal.id)).toEqual(['heavy metal']);
    expect(albumNames(rock.id)).toEqual(['rock']);
  });

  it('writes only the targeted albums unless asked for all', async () => {
    const a = artist('AR');
    const first = album(a.id);
    const second = album(a.id);
    artistGenre(a.id, 'rock');

    await applyRockNacional(prisma, a.id, [first.id]);
    expect(albumNames(second.id)).toEqual([]);

    await applyRockNacional(prisma, a.id, 'all');
    expect(albumNames(second.id)).toEqual([ROCK_NACIONAL]);
  });

  it('adds nothing and creates no genre row for a non-Argentine rock artist', async () => {
    const a = artist('US');
    const b = album(a.id);
    albumGenre(b.id, 'rock');
    const genresBefore = fake.rows('musicGenre').length;

    await applyRockNacional(prisma, a.id, 'all');

    expect(fake.rows('musicGenre')).toHaveLength(genresBefore);
    expect(albumNames(b.id)).toEqual(['rock']);
    expect(artistNames(a.id)).toEqual([]);
  });

  it('adds nothing and creates no genre row for an Argentine artist with only metal genres', async () => {
    const a = artist('AR');
    const b = album(a.id);
    albumGenre(b.id, 'heavy metal');
    artistGenre(a.id, 'rockabilly');
    const genresBefore = fake.rows('musicGenre').length;

    await applyRockNacional(prisma, a.id, 'all');

    expect(fake.rows('musicGenre')).toHaveLength(genresBefore);
    expect(artistNames(a.id)).toEqual(['rockabilly']);
  });

  it('writes nothing on a second call', async () => {
    const a = artist('AR');
    const b = album(a.id);
    albumGenre(b.id, 'rock');
    await applyRockNacional(prisma, a.id, 'all');
    const albumRows = fake.rows('musicAlbumGenre').length;
    const artistRows = fake.rows('musicArtistGenre').length;
    const genreRows = fake.rows('musicGenre').length;

    await applyRockNacional(prisma, a.id, 'all');

    expect(fake.rows('musicAlbumGenre')).toHaveLength(albumRows);
    expect(fake.rows('musicArtistGenre')).toHaveLength(artistRows);
    expect(fake.rows('musicGenre')).toHaveLength(genreRows);
  });

  it('keeps existing genres and hand overrides as they are', async () => {
    const a = artist('AR');
    const b = album(a.id);
    albumGenre(b.id, 'blues rock');
    fake.seed('musicAlbumGenreOverride', {
      albumId: b.id,
      genreId: genre('Folk').id,
      position: 0,
    });

    await applyRockNacional(prisma, a.id, 'all');

    expect(albumNames(b.id)).toEqual(['blues rock', ROCK_NACIONAL]);
    expect(
      fake
        .rows('musicAlbumGenreOverride', { albumId: b.id })
        .map((row) => nameOf(row.genreId)),
    ).toEqual(['Folk']);
  });

  it('never marks an album as owing a retag', async () => {
    const a = artist('AR');
    const b = album(a.id);
    albumGenre(b.id, 'rock');

    await applyRockNacional(prisma, a.id, 'all');

    expect(fake.rows('musicAlbum', { id: b.id })[0].retagOwedAt).toBeNull();
  });

  it('creates the genre once on an empty table and reuses an existing one', async () => {
    const a = artist('AR');
    const first = album(a.id);
    albumGenre(first.id, 'rock');
    await applyRockNacional(prisma, a.id, 'all');

    const b = artist('AR');
    const second = album(b.id);
    albumGenre(second.id, 'rock');
    await applyRockNacional(prisma, b.id, 'all');

    expect(fake.rows('musicGenre', { name: ROCK_NACIONAL })).toHaveLength(1);
    expect(albumNames(second.id)).toContain(ROCK_NACIONAL);

    const seeded = new MusicPrismaFake();
    const existing = seeded.seed('musicGenre', { name: ROCK_NACIONAL });
    const c = seeded.seed('musicArtist', {
      name: 'X',
      mbid: null,
      country: 'AR',
    });
    const d = seeded.seed('musicAlbum', { artistId: c.id, mbid: null });
    seeded.seed('musicAlbumGenre', {
      albumId: d.id,
      genreId: seeded.seed('musicGenre', { name: 'rock' }).id,
      votes: 1,
      fromApple: false,
    });
    await applyRockNacional(seeded as unknown as PrismaService, c.id, 'all');
    expect(seeded.rows('musicGenre', { name: ROCK_NACIONAL })).toHaveLength(1);
    expect(seeded.rows('musicAlbumGenre', { albumId: d.id })).toContainEqual(
      expect.objectContaining({ genreId: existing.id }),
    );
  });

  it('swallows and logs a failure through the safe wrapper', async () => {
    const logger = { warn: jest.fn() } as unknown as Logger;
    const broken = {
      musicArtist: {
        findUnique: () => Promise.reject(new Error('db down')),
      },
    } as unknown as PrismaService;

    await expect(
      applyRockNacionalSafely(broken, logger, 1, [2]),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('db down'),
    );
  });
});
