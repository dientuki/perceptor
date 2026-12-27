import { PrismaService } from '@/prisma/prisma.service';
import {
  buildMusicFileTags,
  effectiveFilingGenres,
  musicTagSettings,
  TaggedAlbum,
  TaggedTrack,
} from './music-file-tags';
import { loadCreditDirectory } from '@/music/credit-names';
import { toMusicTrack } from '@/music/rows';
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

  // Spec 175, REQ-8 REQ-9
  describe('Rock Nacional', () => {
    it('files it first in the votes branch even with the fewest votes', async () => {
      albumGenre('rock', 9);
      albumGenre('pop', 8);
      albumGenre('Rock Nacional', 1);

      expect(await genres(3)).toEqual(['Rock Nacional', 'rock', 'pop']);
      expect(await genres(2)).toEqual(['Rock Nacional', 'rock']);
      expect(await genres(1)).toEqual(['Rock Nacional']);
    });

    it('files it first in the artist fallback branch', async () => {
      artistGenre('latin');
      fake.seed('musicArtistGenre', {
        artistId: album.artistId,
        genreId: genre('Rock Nacional'),
        votes: 0,
      });

      expect(await genres(3)).toEqual(['Rock Nacional', 'latin']);
      expect(await genres(1)).toEqual(['Rock Nacional']);
    });

    it("keeps Apple's genre second in the Apple branch", async () => {
      appleGenre('Alternative');
      albumGenre('rock', 9);
      albumGenre('pop', 8);
      albumGenre('Rock Nacional', 1);

      expect(await genres(3)).toEqual(['Rock Nacional', 'rock', 'Alternative']);
      expect(await genres(2)).toEqual(['Rock Nacional', 'Alternative']);
      expect(await genres(1)).toEqual(['Rock Nacional']);
    });

    it('neither adds nor reorders it in the hand branch', async () => {
      albumGenre('Rock Nacional', 1);
      handGenre('Folk', 0);
      handGenre('Blues', 1);

      expect(await genres(3)).toEqual(['Folk', 'Blues']);
    });
  });

  // Spec 154, REQ-3 REQ-5 REQ-15
  describe('compilations', () => {
    const tags = (map: Record<string, string> = {}) =>
      buildMusicFileTags(prisma, track, album, musicTagSettings(map), null);

    beforeEach(() => {
      track.artistCredit = 'Seal, Mikey Dread';
      track.creditedArtists = [
        { name: 'Seal', mbid: null, source: 'SPOTIFY', sourceId: null },
        { name: 'Mikey Dread', mbid: null, source: 'SPOTIFY', sourceId: null },
      ];
    });

    it("writes the Setting as album artist for a compilation with no MusicBrainz id, keeping the track's credit", async () => {
      album.compilation = true;

      expect(
        await tags({ music_compilations_album_artist: 'Varios Artistas' }),
      ).toMatchObject({
        albumArtist: 'Varios Artistas',
        compilation: true,
        artist: 'Seal, Mikey Dread',
        artists: ['Seal', 'Mikey Dread'],
      });
    });

    it('falls back to Various Artists with no stored Setting', async () => {
      album.compilation = true;

      expect((await tags()).albumArtist).toBe('Various Artists');
    });

    it('keeps the artist as album artist for any other album, and still lists the track artists', async () => {
      album.compilation = false;

      expect(
        await tags({ music_compilations_album_artist: 'Varios Artistas' }),
      ).toMatchObject({
        albumArtist: 'Beckett',
        compilation: false,
        artists: ['Seal', 'Mikey Dread'],
      });
    });

    it('lists no artists for a track with no stored credit', async () => {
      track.creditedArtists = [];

      expect((await tags()).artists).toEqual([]);
    });
  });

  // Spec 169, REQ-6 REQ-9
  describe('hand names', () => {
    it('writes the hand track title, album artist and credit, keeping catalog names without overrides', async () => {
      const build = () =>
        buildMusicFileTags(prisma, track, album, musicTagSettings({}), null);
      expect(await build()).toMatchObject({
        title: 'One',
        albumArtist: 'Beckett',
      });

      track.titleOverride = 'Uno';
      fake.rows('musicArtist')[0].nameOverride = 'Beck';
      const tags = await build();
      expect(tags.title).toBe('Uno');
      expect(tags.albumArtist).toBe('Beck');
      expect(tags.artist).toBe('Beck');
    });

    it('rewrites a linked credited artist inside the credit and the artists list', async () => {
      const seal = fake.seed('musicArtist', {
        name: 'シール',
        nameOverride: 'Shiru',
        mbid: null,
      });
      track.artistCredit = 'シール, Mikey Dread';
      track.creditedArtists = [
        { name: 'シール', mbid: null, source: 'MUSICBRAINZ', sourceId: null },
        { name: 'Mikey Dread', mbid: null, source: 'SPOTIFY', sourceId: null },
      ];
      fake.seed('musicTrackArtist', {
        trackId: track.id,
        position: 0,
        name: 'シール',
        artistId: seal.id,
      });

      const tags = await buildMusicFileTags(
        prisma,
        track,
        album,
        musicTagSettings({}),
        null,
      );
      expect(tags.artist).toBe('Shiru, Mikey Dread');
      expect(tags.artists).toEqual(['Shiru', 'Mikey Dread']);
    });
  });

  // Spec 180, REQ-5
  describe('resolved credits', () => {
    const printed = (name: string, mbid: string) => ({
      name,
      mbid,
      source: 'MUSICBRAINZ',
      sourceId: mbid,
    });

    it.each([false, true])(
      'writes the credit the page shows (compilation: %s)',
      async (compilation) => {
        fake.seed('musicArtist', {
          name: 'Dance With the Dead',
          mbid: 'dwtd',
        });
        album.compilation = compilation;
        track.artistCredit = 'DANCE WITH THE DEAD feat. BLiSS';
        track.creditedArtists = [
          printed('DANCE WITH THE DEAD', 'dwtd'),
          { ...printed('BLiSS', 'bliss'), mainName: 'Bliss' },
        ];

        const tags = await buildMusicFileTags(
          prisma,
          track,
          album,
          musicTagSettings({}),
          null,
        );
        const shown = toMusicTrack(
          {
            ...track,
            titleOverride: null,
            album: { compilation },
            trackArtists: [],
            artistOverrides: [],
          } as never,
          await loadCreditDirectory(prisma),
        ).artistCredit;

        expect(shown).toBe('Dance With the Dead feat. Bliss');
        expect(tags.artist).toBe(shown);
        expect(tags.artists).toEqual(['Dance With the Dead', 'Bliss']);
      },
    );
  });

  // Spec 173, REQ-5
  describe('hand artists', () => {
    it('writes ARTIST, ARTISTS and the MBIDs from the hand list on a non-compilation, keeping a plain name', async () => {
      const nanase = fake.seed('musicArtist', {
        name: 'Hikaru Nanase',
        nameOverride: 'Nanase Hikaru',
        mbid: 'mbid-nanase',
      });
      const noMbid = fake.seed('musicArtist', { name: 'Seal', mbid: null });
      track.artistCredit = 'Beckett';
      track.creditedArtists = [
        { name: 'Beckett', mbid: null, source: 'SPOTIFY', sourceId: null },
      ];
      track.artistMbids = ['mbid-catalog'];
      fake.seed('musicTrackArtistOverride', {
        trackId: track.id,
        position: 1,
        artistId: noMbid.id,
        name: null,
      });
      fake.seed('musicTrackArtistOverride', {
        trackId: track.id,
        position: 0,
        artistId: nanase.id,
        name: null,
      });
      fake.seed('musicTrackArtistOverride', {
        trackId: track.id,
        position: 2,
        artistId: null,
        name: 'Plain Name',
      });

      const tags = await buildMusicFileTags(
        prisma,
        track,
        album,
        musicTagSettings({}),
        null,
      );

      expect(tags.artist).toBe('Nanase Hikaru, Seal, Plain Name');
      expect(tags.artists).toEqual(['Nanase Hikaru', 'Seal', 'Plain Name']);
      expect(tags.artistMbids).toEqual(['mbid-nanase']);
    });

    it('does not fall back to the album artist MBID when no hand entry has one', async () => {
      fake.rows('musicArtist')[0].mbid = 'mbid-album';
      fake.seed('musicTrackArtistOverride', {
        trackId: track.id,
        position: 0,
        artistId: null,
        name: 'Plain Name',
      });

      const tags = await buildMusicFileTags(
        prisma,
        track,
        album,
        musicTagSettings({}),
        null,
      );

      expect(tags.artistMbids).toEqual([]);
      expect(tags.albumArtistMbid).toBe('mbid-album');
    });
  });

  // Spec 144, REQ-17
  it('writes the hand title as ALBUM and the catalog title when there is none', async () => {
    const build = (row: TaggedAlbum) =>
      buildMusicFileTags(prisma, track, row, musicTagSettings({}), null);
    expect((await build(album)).album).toBe('Caller on the Line');
    expect((await build({ ...album, titleOverride: 'Mine' })).album).toBe(
      'Mine',
    );
  });

  it('writes no provenance when none is given', async () => {
    expect(
      await buildMusicFileTags(
        prisma,
        track,
        album,
        musicTagSettings({}),
        null,
      ),
    ).toMatchObject({
      title: 'One',
      provenanceProvider: null,
      provenanceSource: null,
      provenanceEncodedAt: null,
      provenanceSourceQuality: null,
    });
  });
});

// This suite exists because the quality is only a number handed to the worker (Spec 153, REQ-1
// NFR-6): read from the wrong key, or a bad stored value passed through, every cover is still
// written and embedded, just at a quality nobody asked for, with no error anywhere.
describe('musicTagSettings cover quality', () => {
  it.each(['1', '50', '100'])('reads a stored quality of %s', (stored) => {
    expect(musicTagSettings({ music_cover_quality: stored }).coverQuality).toBe(
      Number(stored),
    );
  });

  it.each([undefined, '', 'abc', '75.5', '0', '101'])(
    'falls back to 75 for %s',
    (stored) => {
      expect(
        musicTagSettings(
          stored === undefined ? {} : { music_cover_quality: stored },
        ).coverQuality,
      ).toBe(75);
    },
  );
});
