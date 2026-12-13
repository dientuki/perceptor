import { EditionCandidate, pickEdition, pickEditionMatching } from './edition';

function release(
  overrides: Partial<EditionCandidate> & { mbid: string },
): EditionCandidate {
  return {
    status: 'Official',
    trackCount: 10,
    date: '2000-01-01',
    country: null,
    ...overrides,
  };
}

// This suite exists because the edition picked at registration decides an
// album's whole tracklist, and a wrong pick is invisible: the album simply
// lacks its bonus tracks, or carries a bootleg's tracklist, with no error
// anywhere (Spec 125, REQ-8 AC-8). Each case below pins one rung of the
// ladder — Official first, then most tracks, then earliest date, then lowest
// mbid — so dropping or reordering any rung fails here.
describe('pickEdition', () => {
  it('prefers an Official release over a bootleg with more tracks', () => {
    const picked = pickEdition([
      release({ mbid: 'b', status: 'Bootleg', trackCount: 30 }),
      release({ mbid: 'a', status: 'Official', trackCount: 12 }),
    ]);
    expect(picked?.mbid).toBe('a');
  });

  it('picks the Official release with the most tracks', () => {
    const picked = pickEdition([
      release({ mbid: 'standard', trackCount: 10, date: '1999-01-01' }),
      release({ mbid: 'deluxe', trackCount: 18, date: '2010-01-01' }),
    ]);
    expect(picked?.mbid).toBe('deluxe');
  });

  it('breaks a track-count tie by the earliest date', () => {
    const picked = pickEdition([
      release({ mbid: 'a-later', date: '2005-03-01' }),
      release({ mbid: 'z-earlier', date: '2001-06-15' }),
    ]);
    expect(picked?.mbid).toBe('z-earlier');
  });

  it('ranks a dated release before an undated one on a track-count tie', () => {
    const picked = pickEdition([
      release({ mbid: 'a-undated', date: null }),
      release({ mbid: 'z-dated', date: '2020-01-01' }),
    ]);
    expect(picked?.mbid).toBe('z-dated');
  });

  it('breaks a full tie by the lowest mbid', () => {
    const picked = pickEdition([
      release({ mbid: 'c3' }),
      release({ mbid: 'a1' }),
      release({ mbid: 'b2' }),
    ]);
    expect(picked?.mbid).toBe('a1');
  });

  it('falls back to every release when the group has no Official one', () => {
    const picked = pickEdition([
      release({ mbid: 'promo', status: 'Promotion', trackCount: 4 }),
      release({ mbid: 'bootleg', status: 'Bootleg', trackCount: 14 }),
      release({ mbid: 'unknown', status: null, trackCount: 9 }),
    ]);
    expect(picked?.mbid).toBe('bootleg');
  });

  it('answers null for a group with no release', () => {
    expect(pickEdition([])).toBeNull();
  });

  it('does not reorder the caller array', () => {
    const input = [
      release({ mbid: 'b', trackCount: 1 }),
      release({ mbid: 'a', trackCount: 2 }),
    ];
    pickEdition(input);
    expect(input.map((r) => r.mbid)).toEqual(['b', 'a']);
  });
});

// A skipped or misordered filter registers a later reissue or a foreign pressing,
// and its track list is acquired with no error anywhere (Spec 142, REQ-16).
describe('pickEdition by original year and artist country', () => {
  const origin = { year: 2004, country: 'JP' };
  const home = release({ mbid: 'home', date: '2004-05-01', country: 'JP' });

  it('prefers the original year over a later reissue with more tracks', () => {
    const picked = pickEdition(
      [
        release({
          mbid: 'reissue',
          date: '2014-01-01',
          country: 'JP',
          trackCount: 20,
        }),
        home,
      ],
      origin,
    );
    expect(picked?.mbid).toBe('home');
  });

  it('prefers the artist country over a foreign edition with more tracks', () => {
    const picked = pickEdition(
      [
        release({
          mbid: 'abroad',
          date: '2004-01-01',
          country: 'US',
          trackCount: 20,
        }),
        home,
      ],
      origin,
    );
    expect(picked?.mbid).toBe('home');
  });

  it('applies the year before the country', () => {
    const picked = pickEdition(
      [
        release({ mbid: 'home-reissue', date: '2014-01-01', country: 'JP' }),
        release({ mbid: 'abroad-original', date: '2004-01-01', country: 'US' }),
      ],
      origin,
    );
    expect(picked?.mbid).toBe('abroad-original');
  });

  it('skips the year filter when no edition is from that year', () => {
    const picked = pickEdition(
      [
        release({ mbid: 'abroad', date: '2010-01-01', country: 'US' }),
        release({ mbid: 'home', date: '2012-01-01', country: 'JP' }),
      ],
      origin,
    );
    expect(picked?.mbid).toBe('home');
  });

  it('skips the country filter when no edition is from that country', () => {
    const picked = pickEdition(
      [
        release({ mbid: 'small', date: '2004-01-01', country: 'US' }),
        release({
          mbid: 'big',
          date: '2004-02-01',
          country: 'GB',
          trackCount: 12,
        }),
      ],
      origin,
    );
    expect(picked?.mbid).toBe('big');
  });
});

// Spec 129, REQ-15b. A Spotify album link knows its year and track count; without
// them the most-tracks rule registers a ten-year-later super deluxe box instead
// of the thirteen-track album the user linked.
describe('pickEditionMatching', () => {
  const editions = [
    release({ mbid: 'standard', trackCount: 13, date: '2013-05-17' }),
    release({ mbid: 'vinyl-2013', trackCount: 13, date: '2013-05-20' }),
    release({ mbid: 'super-deluxe', trackCount: 22, date: '2023-11-17' }),
    release({ mbid: 'bonus-2013', trackCount: 14, date: '2013-05-21' }),
  ];

  it('narrows to the year, then to the track count, then applies the usual ladder', () => {
    expect(
      pickEditionMatching(editions, { year: 2013, trackCount: 13 })?.mbid,
    ).toBe('standard');
  });

  it('keeps the year when no edition of that year has the same track count', () => {
    expect(
      pickEditionMatching(editions, { year: 2013, trackCount: 9 })?.mbid,
    ).toBe('bonus-2013');
  });

  it('narrows by track count alone when no edition carries the year', () => {
    expect(
      pickEditionMatching(editions, { year: 1999, trackCount: 22 })?.mbid,
    ).toBe('super-deluxe');
  });

  it('falls back to the track count when the year is unknown', () => {
    expect(
      pickEditionMatching(editions, { year: null, trackCount: 13 })?.mbid,
    ).toBe('standard');
  });

  it('falls back to pickEdition when nothing matches', () => {
    expect(
      pickEditionMatching(editions, { year: 1999, trackCount: 5 })?.mbid,
    ).toBe('super-deluxe');
  });

  it('never trades an Official release for a matching bootleg', () => {
    const picked = pickEditionMatching(
      [
        release({ mbid: 'boot', status: 'Bootleg', trackCount: 13 }),
        release({ mbid: 'off', trackCount: 22 }),
      ],
      { year: null, trackCount: 13 },
    );
    expect(picked?.mbid).toBe('off');
  });
});
