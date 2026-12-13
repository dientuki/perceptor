import { mapItunesAlbum, mapItunesTracks } from './mappers';
import { ItunesRawResult } from './types';

// This suite exists because a compilation Apple reports that is not flagged is
// filed under an artist folder with no compilation tag, and a track credit split
// on a separator creates artists that do not exist. Neither raises
// (Spec 154, REQ-2 REQ-10).
describe('iTunes mappers', () => {
  const collection: ItunesRawResult = {
    wrapperType: 'collection',
    collectionType: 'Album',
    collectionId: 1,
    artistName: 'Various Artists',
    collectionName: 'Burlesque',
  };

  it.each([
    ['the collection artist is Various Artists', collection, true],
    [
      'a track result names Various Artists as the collection artist',
      {
        ...collection,
        artistName: 'Cher',
        collectionArtistName: 'Various Artists',
      },
      true,
    ],
    [
      'a single-artist collection is typed Compilation',
      {
        ...collection,
        artistName: 'Howard Shore',
        collectionType: 'Compilation',
      },
      false,
    ],
  ])('derives the compilation flag when %s', (_label, raw, expected) => {
    expect(mapItunesAlbum(raw).compilation).toBe(expected);
  });

  it('never splits a track credit', () => {
    const [track] = mapItunesTracks([
      {
        wrapperType: 'track',
        kind: 'song',
        artistId: 42,
        artistName: 'Calvin Harris & Dua Lipa',
        trackName: 'One Kiss',
      },
    ]);

    expect(track.artists).toEqual([
      {
        name: 'Calvin Harris & Dua Lipa',
        mbid: null,
        source: 'ITUNES',
        sourceId: '42',
      },
    ]);
  });
});
