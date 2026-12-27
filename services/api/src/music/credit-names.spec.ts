import { MusicCatalogSource } from '@prisma/client';
import { CatalogTrackArtist } from './catalog/types';
import { creditDirectory, creditName, DirectoryArtist } from './credit-names';

// This suite exists because every failure of the naming rule is silent: two artists joined under
// one name, or one artist left split, is written into the tags of filed files with no error
// anywhere (Spec 180, REQ-1 REQ-2 REQ-3 REQ-4).
describe('creditName', () => {
  let nextId = 1;
  const artist = (
    name: string,
    data: Partial<DirectoryArtist> = {},
  ): DirectoryArtist => ({ id: nextId++, name, mbid: null, ...data });
  const entry = (
    name: string,
    data: Partial<CatalogTrackArtist> = {},
  ): CatalogTrackArtist => ({
    name,
    mbid: null,
    source: MusicCatalogSource.MUSICBRAINZ,
    sourceId: null,
    ...data,
  });
  const byMbid = (name: string, mbid: string) =>
    entry(name, { mbid, sourceId: mbid });
  const name = (
    credit: CatalogTrackArtist,
    artists: DirectoryArtist[],
    link: DirectoryArtist | null = null,
  ) => creditName(credit, link, creditDirectory(artists));

  it.each([
    ['DANCE WITH THE DEAD', 'Dance With the Dead'],
    ['Dance With The Dead', 'Dance With the Dead'],
    ['The Black Eyed Peas', 'Black Eyed Peas'],
    ['The B‐52’s', "The B-52's"],
    ['Guns N’ Roses', "Guns N' Roses"],
    ['Offspring', 'The Offspring'],
    ['Prodigy', 'The Prodigy'],
    ['SEATBELTS', 'Seatbelts'],
    ['KRISTINE', 'Kristine'],
    ['Mancha de Rolando', 'Mancha De Rolando'],
    ['シートベルツ', 'The Seatbelts'],
    ['植松伸夫', 'Nobuo Uematsu'],
    ['仲井戸麗市', 'Reichi Nakaido'],
    ['下川みくに', 'Mikuni Shimokawa'],
    ['アンティック-珈琲店-', 'An Cafe'],
  ])('writes %s as %s', (printed, known) => {
    expect(name(byMbid(printed, 'a'), [artist(known, { mbid: 'a' })])).toBe(
      known,
    );
  });

  it('reads the readable name of a Japanese artist', () => {
    const uematsu = artist('植松伸夫', {
      mbid: 'a',
      nameOverride: 'Nobuo Uematsu',
    });
    expect(name(byMbid('植松伸夫', 'a'), [uematsu])).toBe('Nobuo Uematsu');
  });

  it.each(['Rhapsody', 'Scotch Mist'])('keeps %s as printed', (printed) => {
    expect(
      name(byMbid(printed, 'a'), [artist('Rhapsody of Fire', { mbid: 'a' })]),
    ).toBe(printed);
  });

  it('never replaces a Latin name with a Japanese one', () => {
    expect(
      name(byMbid('Seatbelts', 'a'), [artist('シートベルツ', { mbid: 'a' })]),
    ).toBe('Seatbelts');
  });

  it('keeps Power Glove apart from Powerglove', () => {
    const powerglove = artist('Powerglove', { mbid: '09deef08' });
    expect(name(byMbid('Power Glove', 'e342f708'), [powerglove])).toBe(
      'Power Glove',
    );
    expect(name(entry('Power Glove'), [powerglove])).toBe('Power Glove');
    // Even once tied to the row, the two names are not the same name.
    expect(name(entry('Power Glove'), [powerglove], powerglove)).toBe(
      'Power Glove',
    );
  });

  it('never takes the name of a namesake holding another id', () => {
    const gunship = artist('Gunship', { mbid: 'other' });
    expect(name(byMbid('GUNSHIP', 'mine'), [gunship])).toBe('GUNSHIP');
  });

  it('refuses a stored link whose id conflicts', () => {
    const gunship = artist('Gunship', { mbid: 'other' });
    expect(name(byMbid('GUNSHIP', 'mine'), [gunship], gunship)).toBe('GUNSHIP');
  });

  it('takes the row holding a catalog link of the entry', () => {
    const row = artist('Gunship', {
      catalogLinks: [
        { source: MusicCatalogSource.ITUNES, sourceId: '42' },
      ],
    });
    const credit = entry('GUNSHIP', {
      source: MusicCatalogSource.ITUNES,
      sourceId: '42',
    });
    expect(name(credit, [row])).toBe('Gunship');
  });

  it('matches a credit with no id to the only namesake', () => {
    expect(name(entry('GUNSHIP'), [artist('Gunship')])).toBe('Gunship');
  });

  it('keeps the printed name between two namesakes', () => {
    expect(
      name(entry('GUNSHIP'), [artist('Gunship'), artist('gunship')]),
    ).toBe('GUNSHIP');
  });

  it('keeps an Apple joint line in Japanese', () => {
    const credit = entry('植松伸夫 & 浜渦正志', {
      source: MusicCatalogSource.ITUNES,
      sourceId: '7',
    });
    const row = artist('Nobuo Uematsu', {
      catalogLinks: [{ source: MusicCatalogSource.ITUNES, sourceId: '7' }],
    });
    expect(name(credit, [row])).toBe('植松伸夫 & 浜渦正志');
  });

  it('reads the main name of a guest with no row', () => {
    const credit = entry('BLiSS', { mbid: 'b', mainName: 'Bliss' });
    expect(name(credit, [])).toBe('Bliss');
    expect(name(byMbid('BLiSS', 'b'), [])).toBe('BLiSS');
  });

  // Spec 179, REQ-3 REQ-4
  it('reads the Latin main name of a Japanese guest with no row', () => {
    const credit = entry('山根ミチル', {
      mbid: 'y',
      mainName: 'Michiru Yamane',
    });
    expect(name(credit, [])).toBe('Michiru Yamane');
  });

  it('lets the artist row win over the Latin main name', () => {
    const credit = entry('山根ミチル', {
      mbid: 'y',
      mainName: 'Michiru Yamane',
    });
    const row = artist('山根ミチル', {
      mbid: 'y',
      nameOverride: 'Yamane Michiru',
    });
    expect(name(credit, [row])).toBe('Yamane Michiru');
  });

  it('keeps the printed name when the main name is Japanese', () => {
    const credit = entry('山根ミチル', { mbid: 'y', mainName: 'やまねみちる' });
    expect(name(credit, [])).toBe('山根ミチル');
  });

  it('keeps a Cyrillic credit beside a Latin main name', () => {
    const credit = entry('Кино', { mbid: 'k', mainName: 'Kino' });
    expect(name(credit, [])).toBe('Кино');
  });

  it('keeps a Various Artists entry as printed', () => {
    expect(name(entry('various artists'), [artist('Various Artists')])).toBe(
      'various artists',
    );
  });
});
