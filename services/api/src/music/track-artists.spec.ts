import {
  KnownArtist,
  parseCreditedArtists,
  resolveTrackArtist,
  splitSpotifyArtistLine,
  wholeCredit,
} from './track-artists';

// This suite exists because a credit split wrong, or resolved to the wrong row,
// raises nothing: a name holding a comma or "&" becomes two artists that do not
// exist, and a guess between namesakes lists a compilation on a stranger's page
// forever (Spec 154, REQ-10 REQ-11).
describe('track artists', () => {
  const names = (line: string) =>
    splitSpotifyArtistLine(line).map((artist) => artist.name);

  it('splits a Spotify line on a comma followed by U+00A0', () => {
    expect(names('Seal, Mikey Dread')).toEqual(['Seal', 'Mikey Dread']);
  });

  it('keeps a comma followed by an ordinary space inside the name', () => {
    expect(names('Earth, Wind & Fire')).toEqual(['Earth, Wind & Fire']);
  });

  it('never splits a whole credit such as an Apple one', () => {
    expect(wholeCredit('Calvin Harris & Dua Lipa', 'ITUNES', '1')).toEqual([
      {
        name: 'Calvin Harris & Dua Lipa',
        mbid: null,
        source: 'ITUNES',
        sourceId: '1',
      },
    ]);
    expect(wholeCredit('  ', 'ITUNES', '1')).toEqual([]);
  });

  it('drops stored entries it cannot read', () => {
    expect(
      parseCreditedArtists([
        { name: 'Seal', source: 'SPOTIFY' },
        { name: '' },
        'UB40',
        null,
      ]),
    ).toEqual([
      { name: 'Seal', mbid: null, source: 'SPOTIFY', sourceId: null },
    ]);
  });

  describe('resolution', () => {
    const artist = (
      id: number,
      name: string,
      mbid: string | null = null,
      catalogLinks: KnownArtist['catalogLinks'] = [],
    ): KnownArtist => ({ id, name, mbid, catalogLinks });
    const entry = {
      name: 'Seal',
      mbid: 'mb-seal',
      source: 'DISCOGS' as const,
      sourceId: '9',
    };

    it('takes the MBID over a link and a name', () => {
      const known = [
        artist(1, 'Seal'),
        artist(2, 'Other', null, [{ source: 'DISCOGS', sourceId: '9' }]),
        artist(3, 'Renamed', 'mb-seal'),
      ];

      expect(resolveTrackArtist(entry, known)).toEqual({
        outcome: 'found',
        artistId: 3,
      });
    });

    it('takes a catalog link over a name', () => {
      const known = [
        artist(1, 'Seal'),
        artist(2, 'Other', null, [{ source: 'DISCOGS', sourceId: '9' }]),
      ];

      expect(resolveTrackArtist(entry, known)).toEqual({
        outcome: 'found',
        artistId: 2,
      });
    });

    it('takes the only namesake, ignoring case', () => {
      expect(resolveTrackArtist(entry, [artist(4, 'SEAL')])).toEqual({
        outcome: 'found',
        artistId: 4,
      });
    });

    it('guesses nothing between two namesakes', () => {
      expect(
        resolveTrackArtist(entry, [artist(1, 'Seal'), artist(2, 'seal')]),
      ).toEqual({
        outcome: 'ambiguous',
      });
    });

    it('reports an artist that is not there yet', () => {
      expect(resolveTrackArtist(entry, [artist(1, 'UB40')])).toEqual({
        outcome: 'missing',
      });
    });
  });
});
