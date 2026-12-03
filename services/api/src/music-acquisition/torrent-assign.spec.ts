import {
  AssignableAlbum,
  assignFiles,
  FolderChoice,
  folderChoicesOf,
} from './torrent-assign';

// This suite exists because a file assigned to the wrong album is matched against that album's
// tracks, and a release whose durations line up fills album B's tracks with album A's audio: the
// library reads COMPLETED and plays the wrong song, with no error anywhere. A file
// left unassigned when its folder names an album costs every other sharing album a probe and a
// chance to steal it. Every layout below is how real discography torrents are folded on public
// trackers; the album titles are MusicBrainz's.
const OK_COMPUTER: AssignableAlbum = { id: 1, title: 'OK Computer' };
const OKNOTOK: AssignableAlbum = {
  id: 2,
  title: 'OK Computer OKNOTOK 1997 2017',
};
const KID_A: AssignableAlbum = { id: 3, title: 'Kid A' };
const THE_BENDS: AssignableAlbum = { id: 4, title: 'The Bends' };

function assigned(
  paths: string[],
  albums: AssignableAlbum[],
  choices: FolderChoice[] = [],
): Record<string, number | null> {
  return Object.fromEntries(assignFiles(paths, albums, choices));
}

describe('assignFiles', () => {
  it('assigns year-prefixed album folders with format tags around the title', () => {
    const paths = [
      'Radiohead - Discography 1993-2016 [FLAC]/1995 - The Bends [FLAC]/01 - Planet Telex.flac',
      'Radiohead - Discography 1993-2016 [FLAC]/1997 - OK Computer [FLAC]/02 - Paranoid Android.flac',
      'Radiohead - Discography 1993-2016 [FLAC]/2000 - Kid A (CDP 7243 5 27753 2 3)/01 - Everything In Its Right Place.flac',
    ];

    expect(assigned(paths, [OK_COMPUTER, KID_A, THE_BENDS])).toEqual({
      [paths[0]]: THE_BENDS.id,
      [paths[1]]: OK_COMPUTER.id,
      [paths[2]]: KID_A.id,
    });
  });

  it('assigns CD1/CD2 subfolders to the album folder above them', () => {
    const paths = [
      'Radiohead - Discography/2017 - OK Computer OKNOTOK 1997-2017/CD1/01 - Airbag.flac',
      'Radiohead - Discography/2017 - OK Computer OKNOTOK 1997-2017/CD2/01 - I Promise.flac',
      'Radiohead - Discography/2000 - Kid A/CD1/01 - Everything In Its Right Place.flac',
    ];

    expect(assigned(paths, [OKNOTOK, KID_A])).toEqual({
      [paths[0]]: OKNOTOK.id,
      [paths[1]]: OKNOTOK.id,
      [paths[2]]: KID_A.id,
    });
  });

  it('gives a deluxe edition folder to the longer title, not the original it contains', () => {
    const paths = [
      'Radiohead/1997 - OK Computer/01 - Airbag.flac',
      'Radiohead/2017 - OK Computer OKNOTOK 1997-2017 [24-96]/01 - Airbag.flac',
    ];

    expect(assigned(paths, [OK_COMPUTER, OKNOTOK])).toEqual({
      [paths[0]]: OK_COMPUTER.id,
      [paths[1]]: OKNOTOK.id,
    });
  });

  it('gives a live album whose title contains a studio title to the live album', () => {
    const theWall = { id: 10, title: 'The Wall' };
    const liveWall = {
      id: 11,
      title: 'Is There Anybody Out There? The Wall Live 1980–81',
    };
    const paths = [
      'Pink Floyd - Discography/1979 - The Wall/CD1/01 - In the Flesh.flac',
      'Pink Floyd - Discography/2000 - Is There Anybody Out There_ The Wall Live 1980-81/CD1/01 - MC Atmos.flac',
    ];

    expect(assigned(paths, [theWall, liveWall])).toEqual({
      [paths[0]]: theWall.id,
      [paths[1]]: liveWall.id,
    });
  });

  it('leaves a file in a folder naming no sharing album unassigned', () => {
    const paths = [
      'Radiohead - Discography/Bonus/Talk Show Host.flac',
      'Radiohead - Discography/2007 - In Rainbows/01 - 15 Step.flac',
      'Radiohead - Discography/Radiohead - Discography.nfo',
    ];

    expect(assigned(paths, [OK_COMPUTER, KID_A])).toEqual({
      [paths[0]]: null,
      [paths[1]]: null,
      [paths[2]]: null,
    });
  });

  it('lets the deepest folder naming an album win over a parent naming another', () => {
    const metallica = { id: 20, title: 'Metallica' };
    const puppets = { id: 21, title: 'Master of Puppets' };
    const paths = [
      'Metallica - Discography 1983-2016 [FLAC]/1986 - Master of Puppets/01 - Battery.flac',
      'Metallica - Discography 1983-2016 [FLAC]/1991 - Metallica (The Black Album)/CD1/01 - Enter Sandman.flac',
    ];

    expect(assigned(paths, [metallica, puppets])).toEqual({
      [paths[0]]: puppets.id,
      [paths[1]]: metallica.id,
    });
  });

  it('reads only folders, never the file name, so a flat torrent assigns nothing', () => {
    const paths = [
      'Radiohead - Kid A - 01 - Everything In Its Right Place.flac',
      'Radiohead - OK Computer - 01 - Airbag.flac',
    ];

    expect(assigned(paths, [OK_COMPUTER, KID_A])).toEqual({
      [paths[0]]: null,
      [paths[1]]: null,
    });
  });

  it('gives every file to a single album, whatever its folders name', () => {
    const paths = [
      'Radiohead - Discography/1997 - OK Computer/01 - Airbag.flac',
      'Radiohead - Discography/2000 - Kid A/01 - Everything In Its Right Place.flac',
      'flat.cue',
    ];

    expect(assigned(paths, [KID_A])).toEqual({
      [paths[0]]: KID_A.id,
      [paths[1]]: KID_A.id,
      [paths[2]]: KID_A.id,
    });
  });

  it('leaves a file unassigned when its folder names two titles of equal length', () => {
    const blue = { id: 30, title: 'Weezer' };
    const green = { id: 31, title: 'Weezer' };
    const pinkerton = { id: 32, title: 'Pinkerton' };
    const paths = [
      'Weezer - Discography/1994 - Weezer (Blue Album)/01 - My Name Is Jonas.flac',
      'Weezer - Discography/1996 - Pinkerton/01 - Tired of Sex.flac',
    ];

    expect(assigned(paths, [blue, green, pinkerton])).toEqual({
      [paths[0]]: null,
      [paths[1]]: pinkerton.id,
    });
  });

  it('does not fall back to a parent folder once the deepest naming folder ties', () => {
    const blue = { id: 30, title: 'Weezer' };
    const green = { id: 31, title: 'Weezer' };
    const path =
      'Pinkerton Sessions/2001 - Weezer (Green Album)/01 - Don’t Let Go.flac';

    expect(
      assigned([path], [blue, green, { id: 32, title: 'Pinkerton' }]),
    ).toEqual({ [path]: null });
  });

  it('matches whole words only, so a title inside a longer word names nothing', () => {
    const amnesiac = { id: 40, title: 'Amnesiac' };
    const paths = ['Radiohead/2001 - Amnesiacs Anonymous (Bootleg)/01.flac'];

    expect(assigned(paths, [amnesiac, KID_A])).toEqual({ [paths[0]]: null });
  });
});

// Spec 132, REQ-6 AC-15. A choice honoured by the name rules but not here would show the folder under
// album B in the picker while the scan hands it to album A: A's tracks fill from B's audio and B
// reads not_in_torrent, with no error anywhere. The layout is the live Black Mages discography,
// whose 2004 folder omits the "II" and so names album I.
describe('assignFiles with folder choices', () => {
  const I = { id: 1, title: 'The Black Mages' };
  const II = { id: 2, title: 'The Black Mages II The Skies Above' };
  const III = { id: 3, title: 'The Black Mages III Darkness and Starlight' };
  const ROOT = 'The Black Mages - Discography';
  const first = `${ROOT}/2003 - The Black Mages/01 - Battle with the Four Fiends.flac`;
  const second = `${ROOT}/2004 - The Black Mages - The Skies Above/01 - Opening ~ Bombing Mission.flac`;
  const third = `${ROOT}/2008 - The Black Mages III - Darkness and Starlight/01 - Neo EXDEATH.flac`;

  it('reads the 2004 folder as album I when nobody chose', () => {
    expect(assigned([first, second, third], [I, II, III])).toEqual({
      [first]: I.id,
      [second]: I.id,
      [third]: III.id,
    });
  });

  it('lets a choice override what the folder name says', () => {
    const choices = [
      {
        folder: `${ROOT}/2004 - The Black Mages - The Skies Above`,
        albumId: II.id,
      },
    ];

    expect(assigned([first, second, third], [I, II, III], choices)).toEqual({
      [first]: I.id,
      [second]: II.id,
      [third]: III.id,
    });
  });

  it('lets a nested choice beat its parent folder choice', () => {
    const disc = `${ROOT}/2008 - The Black Mages III - Darkness and Starlight/CD2/01 - Dancing Mad.flac`;
    const choices = [
      {
        folder: `${ROOT}/2008 - The Black Mages III - Darkness and Starlight/CD2`,
        albumId: II.id,
      },
      { folder: ROOT, albumId: I.id },
    ];

    expect(assigned([third, disc], [I, II, III], choices)).toEqual({
      [third]: I.id,
      [disc]: II.id,
    });
  });

  it('leaves a folder chosen as unassigned with no album, whatever it names', () => {
    const choices = [
      {
        folder: `${ROOT}/2008 - The Black Mages III - Darkness and Starlight`,
        albumId: null,
      },
    ];

    expect(assigned([third], [I, II, III], choices)).toEqual({
      [third]: null,
    });
  });

  it('ignores a choice naming an album that left the torrent', () => {
    const choices = [
      {
        folder: `${ROOT}/2008 - The Black Mages III - Darkness and Starlight`,
        albumId: II.id,
      },
    ];

    expect(assigned([first, third], [I, III], choices)).toEqual({
      [first]: I.id,
      [third]: III.id,
    });
  });

  it('does not apply a choice to a sibling folder sharing its name as a prefix', () => {
    const bonus = `${ROOT}/2003 - The Black Mages Bonus/01 - Clash on the Big Bridge.flac`;
    const choices = [
      { folder: `${ROOT}/2003 - The Black Mages`, albumId: III.id },
    ];

    expect(assigned([first, bonus], [I, II, III], choices)).toEqual({
      [first]: III.id,
      [bonus]: I.id,
    });
  });

  it('gives every file to a single album, whatever the choices say', () => {
    const choices = [
      { folder: `${ROOT}/2003 - The Black Mages`, albumId: null },
      {
        folder: `${ROOT}/2008 - The Black Mages III - Darkness and Starlight`,
        albumId: 9,
      },
    ];

    expect(assigned([first, third], [III], choices)).toEqual({
      [first]: III.id,
      [third]: III.id,
    });
  });
});

describe('folderChoicesOf', () => {
  it('keeps well-formed entries, strips a trailing slash and drops the rest', () => {
    expect(
      folderChoicesOf([
        { folder: 'A/B/', albumId: 3 },
        { folder: 'C', albumId: null },
        { folder: 'D' },
        { folder: '', albumId: 1 },
        { folder: 'E', albumId: '2' },
        { folder: 'F', albumId: 1.5 },
        'G',
        null,
      ]),
    ).toEqual([
      { folder: 'A/B', albumId: 3 },
      { folder: 'C', albumId: null },
    ]);
  });

  it('reads a column that is not a list as no choices', () => {
    expect(folderChoicesOf(null)).toEqual([]);
    expect(folderChoicesOf({ folder: 'A', albumId: 1 })).toEqual([]);
  });
});
