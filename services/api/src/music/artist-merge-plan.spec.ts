import {
  MergeArtist,
  pickSurvivor,
  refusal,
  splitDeviceRules,
  splitFollows,
  splitGenres,
  splitLinks,
} from './artist-merge-plan';

// This suite exists because a merge keeps one artist row and deletes the other: the wrong
// survivor loses the identity that later searches resolve by, and merging two different artists
// joins their discographies, with no error anywhere.
const artist = (over: Partial<MergeArtist> = {}): MergeArtist => ({
  id: 5,
  mbid: null,
  source: 'APPLE',
  albumCount: 1,
  links: [],
  ...over,
});

describe('pickSurvivor', () => {
  it('prefers the row with an MBID over every later rule', () => {
    const withMbid = artist({
      id: 9,
      mbid: 'x',
      source: 'APPLE',
      albumCount: 0,
    });
    const other = artist({ id: 1, source: 'MUSICBRAINZ', albumCount: 50 });
    expect(pickSurvivor(withMbid, other).id).toBe(9);
    expect(pickSurvivor(other, withMbid).id).toBe(9);
  });

  it('prefers a MusicBrainz source when MBID does not decide', () => {
    const mb = artist({ id: 9, source: 'MUSICBRAINZ', albumCount: 0 });
    const other = artist({ id: 1, albumCount: 50 });
    expect(pickSurvivor(mb, other).id).toBe(9);
    expect(pickSurvivor(other, mb).id).toBe(9);
  });

  it('prefers more albums when MBID and source tie', () => {
    const big = artist({ id: 9, albumCount: 4 });
    const small = artist({ id: 1, albumCount: 2 });
    expect(pickSurvivor(big, small).id).toBe(9);
    expect(pickSurvivor(small, big).id).toBe(9);
  });

  it('prefers the lower id when everything else ties', () => {
    expect(pickSurvivor(artist({ id: 9 }), artist({ id: 3 })).id).toBe(3);
    expect(pickSurvivor(artist({ id: 3 }), artist({ id: 9 })).id).toBe(3);
  });
});

describe('refusal', () => {
  it('refuses two different MBIDs', () => {
    expect(refusal(artist({ mbid: 'a' }), artist({ mbid: 'b' }))).toBe(
      'mbid_conflict',
    );
  });

  it('does not refuse equal MBIDs or a single MBID', () => {
    expect(refusal(artist({ mbid: 'a' }), artist({ mbid: 'a' }))).toBeNull();
    expect(refusal(artist({ mbid: 'a' }), artist())).toBeNull();
  });

  it('refuses same-source links with different ids, from either side', () => {
    const a = artist({ links: [{ source: 'DISCOGS', sourceId: '1' }] });
    const b = artist({ links: [{ source: 'DISCOGS', sourceId: '2' }] });
    expect(refusal(a, b)).toBe('link_conflict');
    expect(refusal(b, a)).toBe('link_conflict');
  });

  it('does not refuse same-source links with the same id, or different sources', () => {
    const a = artist({ links: [{ source: 'DISCOGS', sourceId: '1' }] });
    expect(
      refusal(a, artist({ links: [{ source: 'DISCOGS', sourceId: '1' }] })),
    ).toBeNull();
    expect(
      refusal(a, artist({ links: [{ source: 'APPLE', sourceId: '2' }] })),
    ).toBeNull();
  });
});

describe('relation splits', () => {
  it('drops a follow both rows hold and moves the rest', () => {
    const r = splitFollows(
      [{ userId: 'u1' }],
      [{ userId: 'u1' }, { userId: 'u2' }],
    );
    expect(r.drop).toEqual([{ userId: 'u1' }]);
    expect(r.move).toEqual([{ userId: 'u2' }]);
  });

  it('drops a genre both rows hold and moves the rest', () => {
    const r = splitGenres([{ genreId: 1 }], [{ genreId: 1 }, { genreId: 2 }]);
    expect(r.drop).toEqual([{ genreId: 1 }]);
    expect(r.move).toEqual([{ genreId: 2 }]);
  });

  it('drops a device rule held for the same device and kind, moves another kind or device', () => {
    const r = splitDeviceRules(
      [{ deviceId: 1, kind: 'ARTIST' }],
      [
        { deviceId: 1, kind: 'ARTIST' },
        { deviceId: 2, kind: 'ARTIST' },
        { deviceId: 1, kind: 'ALBUM' },
      ],
    );
    expect(r.drop).toEqual([{ deviceId: 1, kind: 'ARTIST' }]);
    expect(r.move).toEqual([
      { deviceId: 2, kind: 'ARTIST' },
      { deviceId: 1, kind: 'ALBUM' },
    ]);
  });

  it('moves a catalog link only when the survivor lacks that source', () => {
    const r = splitLinks(
      [{ source: 'DISCOGS' }],
      [{ source: 'DISCOGS' }, { source: 'APPLE' }],
    );
    expect(r.drop).toEqual([{ source: 'DISCOGS' }]);
    expect(r.move).toEqual([{ source: 'APPLE' }]);
  });
});
