import {
  chooseRelease,
  LayoutTrack,
  matchTracks,
  ReleaseCandidate,
  sameDurations,
  sameReleaseTitle,
  withoutArtistPrefix,
} from './musicbrainz-release-match';

// This suite exists because a wrong release choice fails silently and for good:
// its MBIDs and ISRCs are written into filed tags, and its recording
// disambiguation makes the YouTube matcher accept a live version.
const tracks = (...durations: number[]): LayoutTrack[] =>
  durations.map((durationMs, index) => ({ discNumber: 1, position: index + 1, durationMs }));

const ALBUM = {
  title: 'Rise of the Triad (Original Game Soundtrack)',
  tracks: tracks(11_000, 200_000, 100_000),
};
const release = (
  mbid: string,
  durations = [11_000, 200_000, 100_000],
  title = 'Rise of the Triad',
  edition: Partial<ReleaseCandidate> = {},
): ReleaseCandidate => ({
  mbid,
  releaseGroupMbid: 'group',
  status: 'Official',
  date: null,
  country: null,
  trackCount: durations.length,
  title,
  tracks: tracks(...durations),
  ...edition,
});
const edition = (mbid: string, fields: Partial<ReleaseCandidate>) =>
  release(mbid, undefined, undefined, fields);

describe('chooseRelease', () => {
  it('takes the one release with the same title, count and durations', () => {
    expect(chooseRelease(ALBUM, [release('a', [13_900, 203_900, 100_000])])?.mbid).toBe('a');
  });

  it('refuses a release with one duration out of the window', () => {
    expect(chooseRelease(ALBUM, [release('a', [11_000, 204_100, 100_000])])).toBeNull();
  });

  it('refuses another title or another track count', () => {
    expect(chooseRelease(ALBUM, [release('a', undefined, 'Doom Eternal')])).toBeNull();
    expect(chooseRelease(ALBUM, [release('a', [11_000, 200_000, 100_000, 90_000])])).toBeNull();
  });

  // Spec 142, REQ-17
  it('picks within one release group by original year, then artist country', () => {
    const releases = [
      edition('a', { date: '2015-01-01', country: 'DE' }),
      edition('b', { date: '2016-01-01', country: 'JP' }),
      edition('c', { date: '2016-02-01', country: 'DE' }),
    ];
    const picked = chooseRelease(ALBUM, releases, new Set(), { year: 2016, country: 'DE' });

    expect(picked?.mbid).toBe('c');
  });

  it('takes none when the passing releases belong to different release groups', () => {
    const releases = [release('a'), edition('b', { releaseGroupMbid: 'other' })];

    expect(chooseRelease(ALBUM, releases)).toBeNull();
  });

  it('lets a barcode hit decide over the durations, and takes none of two groups', () => {
    const releases = [release('a'), release('b', [1, 2, 3], undefined, { releaseGroupMbid: 'other' })];
    expect(chooseRelease(ALBUM, releases, new Set(['b']))?.mbid).toBe('b');
    expect(chooseRelease(ALBUM, releases, new Set(['a', 'b']))).toBeNull();
  });
});

describe('matchTracks', () => {
  it('pairs by disc and position and skips a track whose duration is out of the window', () => {
    const theirs = tracks(11_000, 260_000, 100_000).reverse();

    expect(matchTracks(ALBUM.tracks, theirs).map(([mine]) => mine.position)).toEqual([1, 3]);
  });

  it('never pairs a track of unknown duration', () => {
    expect(matchTracks(tracks(11_000), [{ discNumber: 1, position: 1, durationMs: null }])).toEqual(
      [],
    );
  });
});

describe('sameDurations', () => {
  it('compares a disc-less list against the release in playing order', () => {
    const twoDiscs = [
      { discNumber: 2, position: 1, durationMs: 100_000 },
      { discNumber: 1, position: 1, durationMs: 11_000 },
    ];

    expect(sameDurations([11_000, 100_000], twoDiscs)).toBe(true);
    expect(sameDurations([100_000, 11_000], twoDiscs)).toBe(false);
    expect(sameDurations([11_000], twoDiscs)).toBe(false);
  });
});

describe('sameReleaseTitle', () => {
  // Spec 142, REQ-18
  it('drops a live venue bracket the release does not carry, and nothing else', () => {
    expect(sameReleaseTitle('Roots (Live In Buenos Aires / 2001)', 'Roots')).toBe(true);
    expect(sameReleaseTitle('Roots (Live)', 'Roots')).toBe(false);
    expect(sameReleaseTitle('Roots', 'Roots (Live In Buenos Aires)')).toBe(false);
    expect(sameReleaseTitle('Roots (Live at Leeds)', 'Roots (Live at Hull)')).toBe(false);
  });

  // Spec 142, REQ-23
  it('drops a leading artist name only when the caller names that artist', () => {
    expect(sameReleaseTitle("ZZ Top's Greatest Hits", 'Greatest Hits', 'ZZ Top')).toBe(true);
    expect(sameReleaseTitle('ZZ Top’s Greatest Hits', 'Greatest Hits', 'zz top')).toBe(true);
    expect(sameReleaseTitle('ZZ Top - Greatest Hits', 'Greatest Hits', 'ZZ Top')).toBe(true);
    expect(sameReleaseTitle('ZZ Top: Greatest Hits', 'Greatest Hits', 'ZZ Top')).toBe(true);
    expect(sameReleaseTitle("ZZ Top's Greatest Hits", 'Greatest Hits')).toBe(false);
    expect(sameReleaseTitle("ZZ Top's Greatest Hits", 'Greatest Hits', 'Beckett')).toBe(false);
    expect(sameReleaseTitle('Greatest Hits', "ZZ Top's Greatest Hits", 'ZZ Top')).toBe(false);
  });

  // Spec 142, REQ-23
  it('keeps a title that is the artist name alone or merely starts with it', () => {
    expect(withoutArtistPrefix('Metallica', 'Metallica')).toBe('Metallica');
    expect(withoutArtistPrefix("Metallica's", 'Metallica')).toBe("Metallica's");
    expect(withoutArtistPrefix('Queen II', 'Queen')).toBe('Queen II');
    expect(withoutArtistPrefix('Toto IV', 'Toto')).toBe('Toto IV');
    expect(withoutArtistPrefix('AC/DC - Live', 'AC/DC')).toBe('Live');
  });
});
