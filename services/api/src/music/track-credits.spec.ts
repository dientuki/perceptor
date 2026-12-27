/**
 * A hand artist list that loses to a catalog link, or a catalog name that picks up a readable
 * (romaji) override, is silent: the wrong artist is tagged into every filed track and sent to the
 * YouTube matcher, and nothing throws. These cases pin which source wins and which name each field
 * carries.
 */
import { EMPTY_CREDIT_DIRECTORY } from './credit-names';
import { catalogCredits, effectiveCredits } from './track-credits';

type Artist = { id: number; name: string; nameOverride: string | null };

const albumArtist: Artist = { id: 1, name: 'Yuki Kajiura', nameOverride: null };
const nanase: Artist = { id: 7, name: '七瀬光', nameOverride: 'Hikaru Nanase' };

const credited = (names: string[]) =>
  names.map((name) => ({
    name,
    mbid: null,
    source: 'MUSICBRAINZ',
    sourceId: null,
  }));

describe('effectiveCredits', () => {
  it('lets hand rows win over compilation links, in position order', () => {
    const credits = effectiveCredits({
      creditedArtists: credited(['Someone']),
      album: { compilation: true },
      trackArtists: [{ position: 0, name: 'Someone', artist: albumArtist }],
      artistOverrides: [
        { position: 1, name: 'Plain Name', artist: null },
        { position: 0, name: null, artist: nanase },
      ],
    }, EMPTY_CREDIT_DIRECTORY);
    expect(credits.map((c) => c.artistId)).toEqual([7, null]);
    expect(credits[1].name).toBe('Plain Name');
  });

  it('gives an empty list for a non-compilation track with no hand list', () => {
    expect(
      effectiveCredits({
        creditedArtists: credited(['Yuki Kajiura']),
        album: { compilation: false },
        trackArtists: [],
        artistOverrides: [],
      }, EMPTY_CREDIT_DIRECTORY),
    ).toEqual([]);
  });

  it('keeps catalogName as the catalog name while nameOverride is set', () => {
    const [entry] = effectiveCredits({
      creditedArtists: [],
      album: { compilation: false },
      trackArtists: [],
      artistOverrides: [{ position: 0, name: null, artist: nanase }],
    }, EMPTY_CREDIT_DIRECTORY);
    expect(entry.catalogName).toBe('七瀬光');
    expect(entry.name).toBe('Hikaru Nanase');
  });
});

describe('catalogCredits', () => {
  const base = { trackArtists: [], album: { compilation: false } };

  it('links an entry equal to the album artist, case-insensitively', () => {
    const [entry] = catalogCredits(
      { ...base, creditedArtists: credited(['yuki KAJIURA']) },
      albumArtist,
    );
    expect(entry.artistId).toBe(1);
  });

  it('keeps any other credit as a plain name', () => {
    const [entry] = catalogCredits(
      { ...base, creditedArtists: credited(['Mystery Guest']) },
      albumArtist,
    );
    expect(entry).toMatchObject({ artistId: null, name: 'Mystery Guest' });
  });

  it('yields the album artist alone when the track has no separated credit', () => {
    const entries = catalogCredits(
      { ...base, creditedArtists: [] },
      albumArtist,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].artistId).toBe(1);
  });
});
