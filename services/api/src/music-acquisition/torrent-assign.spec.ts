import { AssignableAlbum, assignFiles } from './torrent-assign';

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
): Record<string, number | null> {
  return Object.fromEntries(assignFiles(paths, albums));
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
