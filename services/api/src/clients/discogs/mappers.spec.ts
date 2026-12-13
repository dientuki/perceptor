import { mapDiscogsAlbum, mapDiscogsTrack } from './mappers';

// This suite exists because a Discogs Various release that is not flagged is
// filed under an artist folder with no compilation tag, and a track whose own
// artist list is not carried over is tagged and linked as one artist. Neither
// raises (Spec 154, REQ-2 REQ-10).
describe('Discogs mappers', () => {
  const album = (artistId: number, name: string) =>
    mapDiscogsAlbum(
      'release:1',
      { id: 1, title: 'Record', artists: [{ id: artistId, name }] },
      null,
      [],
    );

  it('flags artist 194 as a compilation and nothing else', () => {
    expect(album(194, 'Various').compilation).toBe(true);
    expect(album(7, 'Howard Shore').compilation).toBe(false);
  });

  it("keeps the track's own artists, in order, with their ids", () => {
    const track = mapDiscogsTrack(
      {
        discNumber: 1,
        position: 1,
        title: 'Lips Like Sugar',
        durationMs: null,
        artists: [
          { id: 1, name: 'Seal', join: ',' },
          { id: 2, name: 'Mikey Dread (2)' },
        ],
      },
      'Various Artists',
    );

    expect(track.artists).toEqual([
      { name: 'Seal', mbid: null, source: 'DISCOGS', sourceId: '1' },
      { name: 'Mikey Dread', mbid: null, source: 'DISCOGS', sourceId: '2' },
    ]);
  });

  it("falls back to the album's artists for a track that lists none", () => {
    const track = mapDiscogsTrack(
      {
        discNumber: 1,
        position: 1,
        title: 'One',
        durationMs: null,
        artists: [],
      },
      'Howard Shore',
      [{ id: 7, name: 'Howard Shore' }],
    );

    expect(track.artists).toEqual([
      { name: 'Howard Shore', mbid: null, source: 'DISCOGS', sourceId: '7' },
    ]);
  });
});
