// This suite exists because the readable title and name (spec 169) must reach
// every display through the mappers while the catalog value stays available
// for matchers; a mapper that returned the raw column would show the Japanese
// text with no error anywhere.
import { MusicCatalogSource } from '@prisma/client';
import { creditDirectory } from './credit-names';
import {
  toMusicAlbum,
  toMusicArtist,
  toMusicTrack,
  toMusicTrackArtists,
} from './rows';

const artistRow = (nameOverride: string | null) =>
  ({
    id: 7,
    mbid: null,
    source: MusicCatalogSource.MUSICBRAINZ,
    name: '藤間仁',
    nameOverride,
    disambiguation: null,
    artistType: null,
    country: null,
    logoUrl: null,
    thumbUrl: null,
    discographySyncedAt: null,
    genres: [],
  }) as never;

const trackRow = (extra: object = {}) =>
  ({
    id: 1,
    recordingMbid: null,
    discNumber: 1,
    position: 1,
    title: 'ソウゲンノカゼ',
    titleOverride: null,
    durationMs: 1000,
    status: 'MISSING',
    youtubeVideoId: null,
    youtubeChosenByUser: false,
    artistCredit: '藤間仁 & Other',
    creditedArtists: [
      { name: '藤間仁', source: 'MUSICBRAINZ' },
      { name: 'Other', source: 'MUSICBRAINZ' },
    ],
    filePath: null,
    fileAdopted: false,
    ...extra,
  }) as never;

const directory = creditDirectory([]);

describe('readable names in the row mappers', () => {
  it('returns the override as name and the raw value as catalogName', () => {
    const artist = toMusicArtist(artistRow('Fujima Jin'));
    expect(artist.name).toBe('Fujima Jin');
    expect(artist.catalogName).toBe('藤間仁');
    expect(artist.nameEdited).toBe(true);
    expect(toMusicArtist(artistRow(null)).nameEdited).toBe(false);
  });

  it('returns the override as title and the raw value as catalogTitle', () => {
    const track = toMusicTrack(
      trackRow({ titleOverride: 'Sougen no Kaze' }),
      directory,
    );
    expect(track.title).toBe('Sougen no Kaze');
    expect(track.catalogTitle).toBe('ソウゲンノカゼ');
    expect(track.titleEdited).toBe(true);
    expect(toMusicTrack(trackRow(), directory).title).toBe('ソウゲンノカゼ');
  });

  it('rebuilds the credit and the compilation credits with the effective name', () => {
    const trackArtists = [
      { position: 0, name: '藤間仁', artist: artistRow('Fujima Jin') },
      { position: 1, name: 'Other', artist: null },
    ];
    const row = trackRow({ trackArtists, album: { compilation: true } });
    const renamed = creditDirectory([
      { id: 7, name: '藤間仁', nameOverride: 'Fujima Jin', mbid: null },
    ]);
    expect(toMusicTrack(row, renamed).artistCredit).toBe('Fujima Jin & Other');
    expect(
      toMusicTrackArtists(row as never, renamed).map((a) => a.name),
    ).toEqual([
      'Fujima Jin',
      'Other',
    ]);
  });
});

// This block exists because the display order of genres is the only thing that puts Rock Nacional
// first on the album and artist pages: a mapper that sorted by votes alone shows it last with no
// error anywhere, and a hand list must stay exactly as its owner left it.
describe('genre order in the row mappers', () => {
  const link = (name: string, votes: number) => ({ votes, genre: { name } });

  it('lists Rock Nacional first on an artist despite fewer votes', () => {
    const artist = toMusicArtist({
      ...(artistRow(null) as object),
      genres: [link('rock', 9), link('Rock Nacional', 0), link('pop', 5)],
    } as never);
    expect(artist.genres).toEqual(['Rock Nacional', 'rock', 'pop']);
  });

  it('keeps the owner order of a hand genre list', () => {
    const album = toMusicAlbum({
      id: 1,
      source: MusicCatalogSource.MUSICBRAINZ,
      title: 'Album',
      titleOverride: null,
      enrichedFrom: [],
      secondaryTypes: [],
      firstReleaseDate: null,
      coverUpload: null,
      genres: [link('rock', 9), link('Rock Nacional', 0)],
      genreOverrides: [
        { position: 0, genre: { name: 'Folk' } },
        { position: 1, genre: { name: 'Blues' } },
      ],
    } as never);
    expect(album.genres).toEqual(['Folk', 'Blues']);
  });
});

// This block exists because a page that keeps the printed spelling raises nothing: the same artist
// is then listed twice by any player that groups by track artist (Spec 180, REQ-5 REQ-6).
describe('resolved credits in the row mappers', () => {
  const known = creditDirectory([
    { id: 1, name: 'Dance With the Dead', mbid: 'dwtd' },
    { id: 2, name: 'Bliss', mbid: 'bliss' },
  ]);
  const printed = (name: string, mbid: string) => ({
    name,
    mbid,
    source: 'MUSICBRAINZ',
    sourceId: mbid,
  });
  const row = (extra: object = {}) =>
    trackRow({
      artistCredit: 'DANCE WITH THE DEAD feat. BLiSS',
      creditedArtists: [
        printed('DANCE WITH THE DEAD', 'dwtd'),
        printed('BLiSS', 'bliss'),
      ],
      trackArtists: [],
      artistOverrides: [],
      album: { compilation: false },
      ...extra,
    });

  it('resolves both artists and keeps the joiner on a non-compilation', () => {
    expect(toMusicTrack(row(), known).artistCredit).toBe(
      'Dance With the Dead feat. Bliss',
    );
    expect(toMusicTrackArtists(row() as never, known)).toEqual([]);
  });

  it('keeps a hand credit exactly', () => {
    const edited = row({
      artistOverrides: [{ position: 0, name: 'BLiSS', artist: null }],
    });
    expect(toMusicTrack(edited, known).artistCredit).toBe('BLiSS');
  });
});
