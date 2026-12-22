import {
  albumOfYoutubeList,
  betterFit,
  fitOfList,
  pairListWithTracks,
  searchTermsOfList,
} from './youtube-list-as-album';

const entry = (
  title: string,
  over: { videoId?: string; artistLine?: string; official?: boolean } = {},
) => ({
  videoId: over.videoId ?? `v:${title}`,
  title,
  artistLine: over.artistLine ?? 'Joel Gustafsson',
  artistIsMusicArtist: over.official ?? false,
  durationMs: 200_000,
});
const track = (title: string, artistCredit: string) => ({
  title,
  artistCredit,
  durationMs: 200_000,
});

// Titles as the two real Guardians of the Galaxy lists carry them. A wrong pair downloads another
// song under a track's name, and a wrong album registers a cover record: neither reports anything.
const LIST = [
  entry('1. Sweet - Fox On The Run'),
  entry('2. Fleetwood Mac - The Chain'),
  entry('4. Cat Stevens - Father and Son'),
  entry('5. Parliament - Flash Light'),
  entry('Do You Realize?? - The Flaming Lips'),
  entry('Bonus: David Bowie - Suffragette city'),
];
const RECORD = [
  track('Fox On the Run', 'Sweet'),
  track('The Chain (2004 Remaster)', 'Fleetwood Mac'),
  track('Southern Nights', 'Glen Campbell'),
  track('Father and Son', 'Cat Stevens'),
  track('Flashlight', 'Parliament'),
  track('Do You Realize??', 'The Flaming Lips'),
];

describe('a YouTube list declared as a record', () => {
  it('pairs by title when a video is missing and a bonus is added', () => {
    expect(
      pairListWithTracks(LIST, RECORD).map((pair) => pair?.title ?? null),
    ).toEqual([
      '1. Sweet - Fox On The Run',
      '2. Fleetwood Mac - The Chain',
      null,
      '4. Cat Stevens - Father and Son',
      '5. Parliament - Flash Light',
      'Do You Realize?? - The Flaming Lips',
    ]);
  });

  it('accepts the record and refuses the same songs by another artist', () => {
    const covers = RECORD.map((song) => track(song.title, 'One Piano'));

    expect(fitOfList('Awesome Mix', LIST, RECORD)).not.toBeNull();
    expect(fitOfList('Awesome Mix', LIST, covers)).toBeNull();
  });

  it('refuses a record that shares only some songs', () => {
    expect(fitOfList('Awesome Mix', LIST, RECORD.slice(0, 3))).toBeNull();
  });

  it('reads the artist from the list title when no entry names it', () => {
    const songs = ['Uno', 'Dos', 'Tres'];

    expect(
      fitOfList(
        'Divididos - Vivo Acá',
        songs.map((song) => entry(song)),
        songs.map((song) => track(song, 'Divididos')),
      ),
    ).not.toBeNull();
  });

  it('prefers the edition closest to the list', () => {
    const five = LIST.slice(0, 5);
    const same = RECORD.filter((song) => song.title !== 'Southern Nights');
    const exact = fitOfList('Awesome Mix', five, same)!;
    const longer = fitOfList('Awesome Mix', five, RECORD)!;

    expect(betterFit(exact, longer)).toBeLessThan(0);
  });

  it('never takes the uploading channel for the album artist', () => {
    expect(albumOfYoutubeList('Awesome Mix', LIST).albumArtist).toBe(
      'Various Artists',
    );
    expect(
      albumOfYoutubeList(' Dynamo ', [
        entry('Uno', { artistLine: 'Soda Stereo', official: true }),
        entry('Dos', { artistLine: 'Soda Stereo - Topic' }),
        entry('', { videoId: '', artistLine: '' }),
      ]),
    ).toEqual({ albumTitle: 'Dynamo', albumArtist: 'Soda Stereo' });
  });

  it('searches without brackets, with the artist first when it is known', () => {
    expect(
      searchTermsOfList({
        albumTitle: 'Divididos - Vivo Acá (CD 1 & 2) [Full Album]',
        albumArtist: 'Various Artists',
      }),
    ).toEqual(['Divididos Vivo Acá']);
    expect(
      searchTermsOfList({ albumTitle: 'Dynamo', albumArtist: 'Soda Stereo' }),
    ).toEqual(['Soda Stereo Dynamo', 'Dynamo']);
  });
});
