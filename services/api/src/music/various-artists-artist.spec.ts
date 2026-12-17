import { MusicCatalogSource } from '@prisma/client';
import { VARIOUS_ARTISTS_MBID } from '@/music-acquisition/library-path';
import { isVariousArtistsArtist } from './various-artists-artist';

// This suite exists because the predicate decides two things silently: a false negative lets a
// Various Artists album be unmarked and filed under a "Various Artists/" folder, and a false
// positive locks a real artist's album as a compilation forever, with no error anywhere
// (Spec 171, REQ-14).
describe('isVariousArtistsArtist', () => {
  const artist = (
    over: Partial<Parameters<typeof isVariousArtistsArtist>[0]> = {},
  ) => ({
    name: 'Someone',
    mbid: null,
    source: MusicCatalogSource.MUSICBRAINZ,
    sourceId: null,
    catalogLinks: [],
    ...over,
  });

  it('recognises the MusicBrainz MBID', () => {
    expect(isVariousArtistsArtist(artist({ mbid: VARIOUS_ARTISTS_MBID }))).toBe(
      true,
    );
  });

  it('recognises a MusicBrainz catalog link to the MBID', () => {
    expect(
      isVariousArtistsArtist(
        artist({
          catalogLinks: [
            {
              source: MusicCatalogSource.MUSICBRAINZ,
              sourceId: VARIOUS_ARTISTS_MBID,
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('recognises the name Various Artists in any catalog', () => {
    expect(
      isVariousArtistsArtist(
        artist({ name: 'various artists', source: MusicCatalogSource.ITUNES }),
      ),
    ).toBe(true);
  });

  it('recognises a Discogs artist row with id 194', () => {
    expect(
      isVariousArtistsArtist(
        artist({ source: MusicCatalogSource.DISCOGS, sourceId: '194' }),
      ),
    ).toBe(true);
  });

  it('recognises a Discogs catalog link to 194', () => {
    expect(
      isVariousArtistsArtist(
        artist({
          catalogLinks: [
            { source: MusicCatalogSource.DISCOGS, sourceId: '194' },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('recognises a Discogs artist named Various', () => {
    expect(
      isVariousArtistsArtist(
        artist({ name: 'Various', source: MusicCatalogSource.DISCOGS }),
      ),
    ).toBe(true);
  });

  it('judges the catalog name, never a readable override', () => {
    expect(
      isVariousArtistsArtist({
        ...artist({ name: 'Real Band' }),
        nameOverride: 'Various Artists',
      } as Parameters<typeof isVariousArtistsArtist>[0]),
    ).toBe(false);
  });

  it.each([
    ['a real artist', artist()],
    ['an artist named Various Something', artist({ name: 'Various Something' })],
    [
      'a non-Discogs artist named Various',
      artist({ name: 'Various', source: MusicCatalogSource.MUSICBRAINZ }),
    ],
    [
      'a Discogs artist with another id',
      artist({ source: MusicCatalogSource.DISCOGS, sourceId: '1940' }),
    ],
    [
      'an iTunes link with id 194',
      artist({
        catalogLinks: [{ source: MusicCatalogSource.ITUNES, sourceId: '194' }],
      }),
    ],
    [
      'an iTunes artist row with id 194',
      artist({ source: MusicCatalogSource.ITUNES, sourceId: '194' }),
    ],
  ])('is false for %s', (_label, value) => {
    expect(isVariousArtistsArtist(value)).toBe(false);
  });
});
