import { EditionCandidate, pickEdition } from './edition';

function release(overrides: Partial<EditionCandidate> & { mbid: string }): EditionCandidate {
  return { status: 'Official', trackCount: 10, date: '2000-01-01', ...overrides };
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
    const input = [release({ mbid: 'b', trackCount: 1 }), release({ mbid: 'a', trackCount: 2 })];
    pickEdition(input);
    expect(input.map((r) => r.mbid)).toEqual(['b', 'a']);
  });
});
