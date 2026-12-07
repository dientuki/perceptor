import { MusicCatalogSource } from '@prisma/client';
import { mergeAlbums, mergeArtists, SourceSearchRows } from './merge-search';
import { CatalogAlbumSummary, CatalogArtist } from './types';

const { MUSICBRAINZ, DISCOGS, ITUNES } = MusicCatalogSource;

function artist(source: MusicCatalogSource, sourceId: string, name = 'Beckett'): CatalogArtist {
  return {
    source,
    sourceId,
    sourceUrl: null,
    mbid: source === MUSICBRAINZ ? sourceId : null,
    name,
    sortName: name,
    disambiguation: null,
    artistType: null,
    country: null,
    genres: [],
  };
}

function album(
  source: MusicCatalogSource,
  sourceId: string,
  title: string,
  year = 2019,
): CatalogAlbumSummary {
  return {
    source,
    sourceId,
    sourceUrl: null,
    mbid: source === MUSICBRAINZ ? sourceId : null,
    title,
    artistName: 'Beckett',
    artistSourceId: null,
    artistMbid: null,
    primaryType: 'Album',
    secondaryTypes: [],
    firstReleaseDate: String(year),
    year,
    barcode: null,
    coverUrl: null,
    coverOriginalUrl: null,
    genres: [],
  };
}

function rows(source: MusicCatalogSource, extra: Partial<SourceSearchRows>): SourceSearchRows {
  return { source, artists: [], albums: [], ...extra };
}

// This suite exists because a wrong merge raises nothing: two namesakes folded
// into one row make the second impossible to add, a lower-priority identity on
// a merged row registers the album a second time beside the MusicBrainz one,
// and a missed merge shows the same album twice (Spec 140, REQ-5).
describe('search merge', () => {
  it('keeps the highest-priority identity whatever order the sources arrive in', () => {
    const merged = mergeAlbums([
      rows(ITUNES, { albums: [album(ITUNES, '9', 'Roots - EP')] }),
      rows(DISCOGS, { albums: [album(DISCOGS, 'master:5', 'Roots')] }),
      rows(MUSICBRAINZ, { albums: [album(MUSICBRAINZ, 'mb-1', 'Roots')] }),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].primary.sourceId).toBe('mb-1');
    expect(merged[0].alsoIn).toEqual([DISCOGS, ITUNES]);
  });

  it('lists unmatched rows after the MusicBrainz ranking, in each source order', () => {
    const merged = mergeAlbums([
      rows(MUSICBRAINZ, {
        albums: [album(MUSICBRAINZ, 'mb-1', 'One'), album(MUSICBRAINZ, 'mb-2', 'Two')],
      }),
      rows(ITUNES, { albums: [album(ITUNES, '3', 'Three'), album(ITUNES, '1', 'One')] }),
    ]);

    expect(merged.map((row) => row.primary.title)).toEqual(['One', 'Two', 'Three']);
  });

  it('never folds two rows of one catalog on their own', () => {
    const merged = mergeAlbums([
      rows(ITUNES, {
        albums: [album(ITUNES, '1', 'Roots'), album(ITUNES, '2', 'Roots (Deluxe Edition)')],
      }),
    ]);

    expect(merged).toHaveLength(2);
  });

  it('does not merge artists by name alone', () => {
    const merged = mergeArtists(
      [
        rows(MUSICBRAINZ, { artists: [artist(MUSICBRAINZ, 'mb-a')] }),
        rows(ITUNES, { artists: [artist(ITUNES, '77')] }),
      ],
      [],
    );

    expect(merged).toHaveLength(2);
  });

  it('merges artists a stored link ties together', () => {
    const merged = mergeArtists(
      [
        rows(MUSICBRAINZ, { artists: [artist(MUSICBRAINZ, 'mb-a')] }),
        rows(ITUNES, { artists: [artist(ITUNES, '77'), artist(ITUNES, '88')] }),
      ],
      [
        { artistId: 1, source: MUSICBRAINZ, sourceId: 'mb-a' },
        { artistId: 1, source: ITUNES, sourceId: '77' },
        { artistId: 2, source: ITUNES, sourceId: '88' },
      ],
    );

    expect(merged.map((row) => [row.primary.sourceId, row.alsoIn])).toEqual([
      ['mb-a', [ITUNES]],
      ['88', []],
    ]);
  });
});
