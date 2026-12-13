import { MbTrack } from '@/clients/musicbrainz/types';
import { ensureGenres, MusicAlbumRow, toMusicAlbum, trackData } from './rows';

function track(recordingDisambiguation: string | null): MbTrack {
  return {
    recordingMbid: 'rec-1',
    discNumber: 1,
    position: 1,
    title: 'Perfect Strangers',
    durationMs: 300000,
    artistCredit: 'Dream Theater',
    artistMbids: [],
    recordingDisambiguation,
    artists: [],
  };
}

// This suite exists because every track row is written through trackData: if
// it stops carrying the recording disambiguation, a live recording's correct
// live candidates are rejected and the track reads no_match with no error
// anywhere; and a disambiguation longer than the column would make the whole
// album's createMany fail (Spec 139, REQ-5).
describe('trackData', () => {
  it('writes the recording disambiguation', () => {
    const live =
      'live, 1995-01-31: Ronnie Scott’s Jazz Club, London, England, UK';
    expect(trackData([track(live)])[0].recordingDisambiguation).toBe(live);
  });

  it('writes null when the recording has none', () => {
    expect(trackData([track(null)])[0].recordingDisambiguation).toBeNull();
  });

  it('cuts a disambiguation to the column width', () => {
    const written = trackData([track('x'.repeat(600))])[0]
      .recordingDisambiguation;
    expect(written).toHaveLength(512);
  });
});

// This suite exists because otherwise the album page shows the catalog genres of an album whose
// owner replaced them, or the hand list in vote or insertion order, with no error anywhere
// (Spec 144, REQ-2).
describe('toMusicAlbum genres', () => {
  const album = (overrides: { position: number; name: string }[]) =>
    toMusicAlbum({
      secondaryTypes: [],
      enrichedFrom: [],
      firstReleaseDate: null,
      genres: [
        { votes: 1, genre: { name: 'electronic' } },
        { votes: 5, genre: { name: 'pop' } },
      ],
      genreOverrides: overrides.map(({ position, name }) => ({
        position,
        genre: { name },
      })),
    } as unknown as MusicAlbumRow);

  it('returns the hand list in its own order', () => {
    expect(
      album([
        { position: 1, name: 'Synth-pop' },
        { position: 0, name: 'Indie Rock' },
      ]),
    ).toMatchObject({
      genres: ['Indie Rock', 'Synth-pop'],
      genresEdited: true,
    });
  });

  it('returns the catalog genres by votes with no hand list', () => {
    expect(album([])).toMatchObject({
      genres: ['pop', 'electronic'],
      genresEdited: false,
    });
  });
});

describe('ensureGenres', () => {
  // Spec 144, REQ-15
  it('stores every new name with a capital first letter', async () => {
    const createMany = jest.fn().mockResolvedValue({});
    const findMany = jest
      .fn()
      .mockResolvedValue([{ id: 1, name: 'Indie rock' }]);

    await ensureGenres({ musicGenre: { createMany, findMany } } as never, [
      { name: 'indie rock', votes: 2 },
    ]);

    expect(createMany).toHaveBeenCalledWith({
      data: [{ name: 'Indie rock' }],
      skipDuplicates: true,
    });
  });
});

// This suite exists because every existing web reader shows `title` and must show the hand title
// with no change, while the torrent search prefill reads `catalogTitle`: if `title` returned the
// catalog title, or `catalogTitle` the hand one, the page would silently show the wrong name
// (Spec 144, REQ-16 REQ-17).
describe('toMusicAlbum title', () => {
  const album = (titleOverride: string | null) =>
    toMusicAlbum({
      title: 'Catalog',
      titleOverride,
      secondaryTypes: [],
      enrichedFrom: [],
      firstReleaseDate: null,
      genres: [],
      genreOverrides: [],
    } as unknown as MusicAlbumRow);

  it('returns the hand title as title and keeps the catalog one apart', () => {
    const row = album('Mine');
    expect(row.title).toBe('Mine');
    expect(row.catalogTitle).toBe('Catalog');
    expect(row.titleEdited).toBe(true);
  });

  it('returns the catalog title for both when there is no hand title', () => {
    const row = album(null);
    expect(row.title).toBe('Catalog');
    expect(row.catalogTitle).toBe('Catalog');
    expect(row.titleEdited).toBe(false);
  });
});
