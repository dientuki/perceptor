import { PrismaService } from '@/prisma/prisma.service';
import {
  buildMusicFileTags,
  effectiveFilingGenres,
  TaggedAlbum,
  TaggedTrack,
} from './music-file-tags';
import { MusicPrismaFake } from './testing/music-prisma.fake';

// This suite exists because a filing and a retag write whatever this builder returns into the
// library file (Spec 144, REQ-2 REQ-6): a hand list ignored or reordered, an artist fallback taken
// over the album's own genres, a missing cut, or provenance leaking into a retag all produce a
// successfully tagged file with the wrong tags and no error anywhere.
describe('music file tags', () => {
  let fake: MusicPrismaFake;
  let prisma: PrismaService;
  let album: TaggedAlbum;
  let track: TaggedTrack;

  beforeEach(() => {
    fake = new MusicPrismaFake();
    prisma = fake as unknown as PrismaService;
    const artist = fake.seed('musicArtist', { name: 'Beckett', mbid: null });
    album = fake.seed('musicAlbum', {
      artistId: artist.id,
      mbid: null,
      editionMbid: null,
      title: 'Caller on the Line',
    }) as unknown as TaggedAlbum;
    track = fake.seed('musicTrack', {
      albumId: album.id,
      discNumber: 1,
      position: 1,
      title: 'One',
      artistCredit: null,
      artistMbids: [],
      recordingMbid: null,
    }) as unknown as TaggedTrack;
  });

  const genre = (name: string) => fake.seed('musicGenre', { name }).id;
  const albumGenre = (name: string, votes: number) =>
    fake.seed('musicAlbumGenre', {
      albumId: album.id,
      genreId: genre(name),
      votes,
    });
  const appleGenre = (name: string) =>
    fake.seed('musicAlbumGenre', {
      albumId: album.id,
      genreId: genre(name),
      votes: 0,
      fromApple: true,
    });
  const artistGenre = (name: string) =>
    fake.seed('musicArtistGenre', {
      artistId: album.artistId,
      genreId: genre(name),
      votes: 9,
    });
  const handGenre = (name: string, position: number) =>
    fake.seed('musicAlbumGenreOverride', {
      albumId: album.id,
      genreId: genre(name),
      position,
    });
  const genres = (max = 3) =>
    effectiveFilingGenres(prisma, album.id, album.artistId, max);

  it('takes the hand list in its own order over album and artist genres', async () => {
    albumGenre('pop', 5);
    artistGenre('latin');
    handGenre('Synth-pop', 1);
    handGenre('Indie Rock', 0);

    expect(await genres()).toEqual(['Indie Rock', 'Synth-pop']);
  });

  // Spec 148, REQ-5
  it("keeps Apple's genre when four MusicBrainz genres exceed the maximum", async () => {
    appleGenre('Alternative');
    albumGenre('rock', 9);
    albumGenre('pop', 8);
    albumGenre('indie', 7);
    albumGenre('folk', 6);

    expect(await genres(3)).toEqual(['rock', 'pop', 'Alternative']);
  });

  it("files only Apple's genre at a maximum of one", async () => {
    appleGenre('Alternative');
    albumGenre('rock', 9);

    expect(await genres(1)).toEqual(['Alternative']);
  });

  it('ignores the Apple flag when a hand list exists', async () => {
    appleGenre('Alternative');
    albumGenre('rock', 9);
    handGenre('Folk', 0);

    expect(await genres(1)).toEqual(['Folk']);
  });

  it("takes the album's genres by votes with no hand list", async () => {
    albumGenre('electronic', 1);
    albumGenre('pop', 5);
    artistGenre('latin');

    expect(await genres()).toEqual(['pop', 'electronic']);
  });

  it("falls back to the artist's genres for an album with none", async () => {
    artistGenre('latin');

    expect(await genres()).toEqual(['latin']);
  });

  it('cuts the hand list at the maximum', async () => {
    handGenre('Indie Rock', 0);
    handGenre('Synth-pop', 1);

    expect(await genres(1)).toEqual(['Indie Rock']);
  });

  it('writes no provenance when none is given', async () => {
    expect(
      await buildMusicFileTags(prisma, track, album, 3, null),
    ).toMatchObject({
      title: 'One',
      provenanceProvider: null,
      provenanceSource: null,
      provenanceEncodedAt: null,
      provenanceSourceQuality: null,
    });
  });
});
