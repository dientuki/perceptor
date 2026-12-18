import {
  MatchableAlbum,
  normalizeAlbumTitle,
  normalizeArtistName,
  sameAlbum,
} from './album-match';

function musicBrainz(
  title: string,
  year: number | null,
  barcode: string | null = null,
): MatchableAlbum {
  return { source: 'MUSICBRAINZ', title, artistName: 'Beckett', year, barcode };
}

function itunes(
  title: string,
  year: number | null,
  barcode: string | null = null,
): MatchableAlbum {
  return { source: 'ITUNES', title, artistName: 'Beckett', year, barcode };
}

const within = { withinArtist: true };

// This suite exists because the matcher is wrong without any error anywhere
// when it misses (Spec 140, REQ-5 AC-1): the same album is registered twice,
// both acquirable and filed into two folders, and a false match means an album
// is never registered at all. The Beckett pairs are the titles and years that
// MusicBrainz, Discogs and the iTunes API answered for that artist on
// 2026-12-07.
describe('sameAlbum', () => {
  it.each([
    ['The Off-World Project', 2014, 'The Off-World Project', 2014],
    ['Search of 34', 2014, 'Search Of 34', 2014],
    ['PRIMETIME', 2016, 'Primetime', 2016],
    ['AirGames Anthology', 2017, 'Airgames Anthology - EP', 2017],
    ['FIVE', 2017, 'Five', 2017],
    ['Lost Sectors. Volume 1', 2018, 'Lost Sectors, Vol. 1', 2019],
    ['Lost Sectors. Volume 3', 2018, 'Lost Sectors, Vol. 3', 2019],
    ['Top Run', 2020, 'Top-Run (Original Game Soundtrack) - EP', 2020],
  ])('matches %s (%i) with %s (%i)', (left, leftYear, right, rightYear) => {
    expect(
      sameAlbum(musicBrainz(left, leftYear), itunes(right, rightYear), within),
    ).toBe(true);
    expect(
      sameAlbum(itunes(right, rightYear), musicBrainz(left, leftYear), within),
    ).toBe(true);
  });

  it.each([
    ['Lost Sectors. Volume 3', 'Lost Sectors, Vol. 4'],
    ['Vocal Free', 'Vocal Free (Instrumentals)'],
    ['Retrograde', 'Retrograde (Instrumental Version)'],
    ['Shine', 'Shine (Acoustic Version)'],
    ['Moonlight Kiss', 'Moonlight Kiss [Van Derand "Sunset" Remix] - Single'],
    ['Blue Lines', 'Blue Lines (2012 Remix Mix/Master)'],
    ['Blue Lines', 'Blue Lines (Instrumental Mix/Master)'],
    ['Blue Lines', 'Blue Lines (Live 2012 Mix/Master)'],
    ['Blue Lines', 'Blue Lines (Acoustic Mix/Master)'],
    ['Blue Lines', 'Blue Lines [Karaoke Mix/Master]'],
    ['Blue Lines', 'Blue Lines (Demo Mix/Master)'],
    ['?', '!'],
  ])('keeps %s apart from %s', (left, right) => {
    expect(
      sameAlbum(musicBrainz(left, 2020), itunes(right, 2020), within),
    ).toBe(false);
  });

  it.each([
    'Primetime (Deluxe Edition)',
    'Primetime (Remastered 2015)',
    'Primetime [Expanded]',
    'Primetime (10th Anniversary Edition)',
    'Primetime (Bonus Track Version)',
    'Primetime (2012 Mix/Master)',
    'Primetime [Mix / Master]',
    'The Primetime - Single',
    'Prímetime',
  ])('drops the edition marker or decoration in %s', (title) => {
    expect(sameAlbum(musicBrainz('Primetime', 2016), itunes(title, 2016))).toBe(
      true,
    );
  });

  it.each([
    ['Tapeless - テープレス', 'Tapeless', 2019],
    ['Top-Run: Soundtrack', 'Top Run', 2020],
    ['Top-Run: Soundtrack', 'Top-Run (Original Game Soundtrack) - EP', 2020],
  ])('matches the Discogs title %s with %s', (discogs, other, year) => {
    const left: MatchableAlbum = {
      ...itunes(discogs, year),
      source: 'DISCOGS',
    };
    for (const right of [musicBrainz(other, year), itunes(other, year)]) {
      expect(sameAlbum(left, right, within)).toBe(true);
      expect(sameAlbum(right, left, within)).toBe(true);
    }
  });

  it.each([
    ['Tapeless', 'Tapeless - リミックス'],
    ['Tapeless', 'Tapeless - インストゥルメンタル'],
    ['Tapeless', 'Tapeless - ライブ'],
    ['Tapeless', 'Tapeless - 第二章'],
    ['Tapeless', 'Tapeless - テープレス 2'],
    ['Tapeless', 'Tapeless - Remixes'],
    ['Tapeless - 朝', 'Tapeless - 夜'],
    ['Top Run', 'Top Run: Remixes'],
    ['Top Run', 'Top-Run: Soundtrack Vol. 2'],
    ['Top Run Vol. 1: Soundtrack', 'Top Run Vol. 2: Soundtrack'],
  ])('does not take the suffix off %s versus %s', (left, right) => {
    expect(
      sameAlbum(musicBrainz(left, 2020), itunes(right, 2020), within),
    ).toBe(false);
    expect(
      sameAlbum(itunes(right, 2020), musicBrainz(left, 2020), within),
    ).toBe(false);
  });

  // MusicBrainz and Spotify, Nobuo Uematsu, 2026-12-11.
  it.each([
    [
      'Final Fantasy VII: Original Soundtrack',
      'FINAL FANTASY VII Original Soundtrack',
    ],
    ['Top Run - Original Game Soundtrack', 'Top Run Original Game Soundtrack'],
  ])(
    'matches %s with %s, which has no separator before the soundtrack suffix',
    (left, right) => {
      expect(
        sameAlbum(musicBrainz(left, 1997), itunes(right, 1997), within),
      ).toBe(true);
      expect(
        sameAlbum(itunes(right, 1997), musicBrainz(left, 1997), within),
      ).toBe(true);
    },
  );

  it.each([
    [
      'Top Run Vol. 1 Original Soundtrack',
      'Top Run Vol. 2 Original Soundtrack',
    ],
    ['Top Run', 'Top Run Soundtrack Remixes'],
  ])('keeps %s apart from %s', (left, right) => {
    expect(
      sameAlbum(musicBrainz(left, 2020), itunes(right, 2020), within),
    ).toBe(false);
  });

  it('matches a later Mix/Master reissue inside one artist', () => {
    expect(
      sameAlbum(
        musicBrainz('Blue Lines', 1991),
        itunes('Blue Lines (2012 Mix/Master)', 2012),
        within,
      ),
    ).toBe(true);
  });

  it('matches a barcode whatever the titles say, ignoring leading zeros', () => {
    expect(
      sameAlbum(
        musicBrainz('One title', 2000, '0075678164521'),
        itunes('Another', 2020, '75678164521'),
      ),
    ).toBe(true);
  });

  it('does not treat two missing barcodes as the same barcode', () => {
    expect(
      sameAlbum(musicBrainz('One', 2000, ''), itunes('Two', 2000, null)),
    ).toBe(false);
  });

  it('accepts a later year only inside one artist and only from a non-MusicBrainz source', () => {
    expect(
      sameAlbum(
        musicBrainz('Retrograde', 2015),
        itunes('Retrograde', 2022),
        within,
      ),
    ).toBe(true);
    expect(
      sameAlbum(musicBrainz('Retrograde', 2015), itunes('Retrograde', 2022)),
    ).toBe(false);
    expect(
      sameAlbum(
        musicBrainz('Retrograde', 2022),
        itunes('Retrograde', 2015),
        within,
      ),
    ).toBe(false);
  });

  it('never merges two MusicBrainz albums, whatever they share', () => {
    const album = musicBrainz('FIVE', 2017, '123');
    expect(sameAlbum(album, { ...album })).toBe(false);
    expect(sameAlbum(album, { ...album }, within)).toBe(false);
  });

  it('keeps the same title by another artist apart outside a discography', () => {
    expect(
      sameAlbum(musicBrainz('Shine', 2021), {
        ...itunes('Shine', 2021),
        artistName: 'Collective Soul',
      }),
    ).toBe(false);
  });
});

// This suite exists because the wider title normalization feeds every album
// matcher and edition key: a rule too loose joins two different records into
// one album, a rule too tight (or one that splits a contraction) leaves the
// same record registered twice, with no error either way (Spec 150, REQ-16
// AC-15). The Knockin' and Tank! titles are the ones Apple answered for The
// Seatbelts on 2026-12-17.
describe('normalizeAlbumTitle (Spec 150, REQ-16)', () => {
  const knockin = [
    "COWBOY BEBOP Knockin'on heaven's door Original Soundtrack FUTURE BLUES",
    "COWBOY BEBOP - Knockin' on Heaven's Door (Original Motion Picture Soundtrack - Future Blues)",
    "[COWBOY BEBOP Knockin'on heaven's door] Original Soundtrack FUTURE BLUES -limited edition-",
  ];

  it('reads the three Knockin titles as one', () => {
    for (const title of knockin) {
      expect(normalizeAlbumTitle(title)).toBe(
        'cowboy bebop knockin on heavens door future blues',
      );
    }
  });

  it('reads both Tank! spellings as one', () => {
    expect(normalizeAlbumTitle('COWBOY BEBOP Tank! the! Best!')).toBe(
      'cowboy bebop tank the best',
    );
    expect(normalizeAlbumTitle('Cowboy Bebop Tank! The! Best!')).toBe(
      'cowboy bebop tank the best',
    );
  });

  it('drops an edition marker written between dashes at the end', () => {
    expect(normalizeAlbumTitle('Future Blues -limited edition-')).toBe(
      'future blues',
    );
    expect(normalizeAlbumTitle('Future Blues - Deluxe Edition -')).toBe(
      'future blues',
    );
  });

  it('keeps dashed text that is not an edition marker', () => {
    expect(normalizeAlbumTitle('Future -Blues-')).toBe('future blues');
    expect(normalizeAlbumTitle('Album -Live-')).toBe('album live');
  });

  it('drops the original soundtrack phrase wherever it stands', () => {
    expect(normalizeAlbumTitle('Cowboy Bebop Original Soundtrack Vol 1')).toBe(
      'cowboy bebop volume 1',
    );
    expect(
      normalizeAlbumTitle('The Cover Up (Original Motion Picture Soundtrack)'),
    ).toBe(normalizeAlbumTitle('The Cover Up'));
  });

  it('keeps the rest of a bracket that holds the soundtrack phrase', () => {
    expect(normalizeAlbumTitle('Heat (Original Soundtrack Vol. 2)')).toBe(
      'heat volume 2',
    );
    expect(
      normalizeAlbumTitle(
        'X (Original Motion Picture Soundtrack - Future Blues)',
      ),
    ).toBe('x future blues');
  });

  it('keeps an English contraction as one word', () => {
    expect(normalizeAlbumTitle("Heaven's Door")).toBe('heavens door');
    expect(normalizeAlbumTitle("Don't Stop")).toBe('dont stop');
    expect(normalizeAlbumTitle("I'll Be There")).toBe('ill be there');
    expect(normalizeAlbumTitle("You're Mine")).toBe('youre mine');
    expect(normalizeAlbumTitle("We've Come")).toBe('weve come');
    expect(normalizeAlbumTitle("I'd Rather")).toBe('id rather');
    expect(normalizeAlbumTitle("I'm Here")).toBe('im here');
  });

  it('breaks an apostrophe between two letters that is not a contraction', () => {
    expect(normalizeAlbumTitle("Knockin'on")).toBe('knockin on');
    expect(normalizeAlbumTitle("Knockin' on")).toBe('knockin on');
  });

  it('leaves artist names exactly as they were', () => {
    expect(normalizeArtistName("Sinéad O'Connor")).toBe('sinead oconnor');
  });

  it('matches the three Knockin collections as one album inside the artist', () => {
    const apple = (title: string): MatchableAlbum => ({
      source: 'ITUNES',
      title,
      artistName: 'SEATBELTS',
      year: null,
      barcode: null,
    });
    expect(sameAlbum(apple(knockin[0]), apple(knockin[2]), within)).toBe(true);
  });
});

// A connector written one way in one catalog and another way in the next
// (`&`, `'n'`, `and`) splits one album in two, so the artist linker finds no
// shared album and a second artist row is registered beside the first, with no
// error anywhere (Spec 150, REQ-19 AC-20). The Intoxicados titles are the ones
// Spotify and MusicBrainz answered on 2026-12-18; the initials are titles
// stored on `ptor` that the rule must leave alone.
describe('normalizeAlbumTitle connectors (Spec 150, REQ-19)', () => {
  it('reads every spelling of rock and roll as one', () => {
    const key = normalizeAlbumTitle('No Es Solo Rock And Roll');
    expect(key).toBe('no es solo rock and roll');
    for (const title of [
      'No es sólo rock ’n’ roll',
      "No Es Solo Rock 'N' Roll",
      'No es solo rock & roll',
      'No Es Solo Rock N Roll',
      "No es solo rock'n'roll",
      "No es solo Rock N' Roll",
    ]) {
      expect(normalizeAlbumTitle(title)).toBe(key);
    }
  });

  it('reads an ampersand as and', () => {
    expect(normalizeAlbumTitle('Black Clouds & Silver Linings')).toBe(
      normalizeAlbumTitle('Black Clouds and Silver Linings'),
    );
    expect(normalizeAlbumTitle('S&M')).toBe('s and m');
  });

  it('leaves an n inside initials alone', () => {
    expect(normalizeAlbumTitle('Rock Masters: Live D.N.A.')).toBe(
      'rock masters live d n a',
    );
    expect(normalizeAlbumTitle('Tres hombres in N.Y.C.')).toBe(
      'tres hombres in n y c',
    );
  });

  it('matches the Spotify album with its MusicBrainz release group inside the artist', () => {
    const spotify: MatchableAlbum = {
      source: 'SPOTIFY',
      title: 'No Es Solo Rock And Roll',
      artistName: 'Intoxicados',
      year: 2003,
      barcode: '602498079089',
    };
    const releaseGroup: MatchableAlbum = {
      source: 'MUSICBRAINZ',
      title: 'No es sólo rock ’n’ roll',
      artistName: 'Intoxicados',
      year: 2003,
      barcode: null,
    };
    expect(sameAlbum(spotify, releaseGroup, within)).toBe(true);
  });

  it('leaves artist names exactly as they were', () => {
    expect(normalizeArtistName('Guns N’ Roses')).toBe('guns n roses');
    expect(normalizeArtistName('Simon & Garfunkel')).toBe('simon garfunkel');
  });
});
