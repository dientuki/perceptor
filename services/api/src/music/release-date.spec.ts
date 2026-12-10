/**
 * This test exists because otherwise a re-read replaces a stored day with the
 * year a catalog still lists, and the album drops off the calendar with no
 * error anywhere; or a month-only date is placed on an invented day, which
 * reads as a real release date.
 */
// Spec 145, REQ-7 REQ-11 NFR-4
import {
  isDueRelease,
  isFullDay,
  isNewRelease,
  preferredReleaseDate,
  releaseSortKey,
  utcToday,
} from './release-date';

describe('preferredReleaseDate', () => {
  it.each([
    ['2027-03-14', '2027'],
    ['2027-03-14', '2027-03'],
    ['2027-03', '2028'],
  ])('never lets the less precise %s -> %s win', (stored, incoming) => {
    expect(preferredReleaseDate(stored, incoming)).toBeNull();
  });

  it.each([
    ['2027', '2027-03-14'],
    ['2027', '2027-03'],
    ['2027-03', '2027-03-14'],
  ])('writes the more precise date over %s: %s', (stored, incoming) => {
    expect(preferredReleaseDate(stored, incoming)).toBe(incoming);
  });

  it('writes a different date of the same precision', () => {
    expect(preferredReleaseDate('2027-03-14', '2027-04-02')).toBe('2027-04-02');
  });

  it('writes nothing when the date did not change', () => {
    expect(preferredReleaseDate('2027-03-14', '2027-03-14')).toBeNull();
  });

  it('writes any date over none, and nothing when the catalog carries none', () => {
    expect(preferredReleaseDate(null, '2027')).toBe('2027');
    expect(preferredReleaseDate('2027', null)).toBeNull();
    expect(preferredReleaseDate('2027', '')).toBeNull();
    expect(preferredReleaseDate(null, '')).toBeNull();
  });
});

describe('isFullDay', () => {
  it('accepts only a full day', () => {
    expect(isFullDay('2027-04-02')).toBe(true);
    expect(isFullDay('2027-04')).toBe(false);
    expect(isFullDay('2027')).toBe(false);
    expect(isFullDay(null)).toBe(false);
  });
});

// This block exists because the window decides what gets downloaded with nobody watching: an
// off-by-one acquires a release before YouTube carries it or never offers it, a year-only date
// read as a day is downloaded on an invented one, and an unbounded look-back downloads back
// catalogue, all of it as successful runs.
// Spec 155, REQ-1 REQ-2 REQ-6 NFR-4
describe('isNewRelease', () => {
  const today = '2026-12-10';

  it('keeps day -30 and drops day -31', () => {
    expect(isNewRelease('2026-11-10', today)).toBe(true);
    expect(isNewRelease('2026-11-09', today)).toBe(false);
  });

  it('keeps any future date', () => {
    expect(isNewRelease('2028-05-01', today)).toBe(true);
    expect(isNewRelease('2027-01', today)).toBe(true);
    expect(isNewRelease('2027', today)).toBe(true);
  });

  it('keeps a month until it ends', () => {
    expect(isNewRelease('2026-12', '2026-12-31')).toBe(true);
    expect(isNewRelease('2026-12', '2027-01-01')).toBe(false);
  });

  it('keeps a year until it ends', () => {
    expect(isNewRelease('2026', '2026-12-31')).toBe(true);
    expect(isNewRelease('2026', '2027-01-01')).toBe(false);
  });

  it('never counts an album with no date', () => {
    expect(isNewRelease(null, today)).toBe(false);
    expect(isNewRelease('', today)).toBe(false);
  });
});

describe('isDueRelease', () => {
  it('is due two days after the release, not one', () => {
    expect(isDueRelease('2027-03-14', '2027-03-15')).toBe(false);
    expect(isDueRelease('2027-03-14', '2027-03-16')).toBe(true);
  });

  it('stops being due once the release leaves the window', () => {
    expect(isDueRelease('2026-11-10', '2026-12-10')).toBe(true);
    expect(isDueRelease('2026-11-09', '2026-12-10')).toBe(false);
  });

  it('is never due on a partial date', () => {
    expect(isDueRelease('2027-03', '2027-03-31')).toBe(false);
    expect(isDueRelease('2027', '2027-12-31')).toBe(false);
  });
});

describe('releaseSortKey', () => {
  it('puts a partial date after the full days of its period', () => {
    const dates = ['2028-01-01', '2027', '2027-03', '2027-04-01', '2027-03-31'];

    expect(dates.sort((a, b) => releaseSortKey(a).localeCompare(releaseSortKey(b)))).toEqual([
      '2027-03-31',
      '2027-03',
      '2027-04-01',
      '2027',
      '2028-01-01',
    ]);
  });
});

describe('utcToday', () => {
  it('takes the UTC calendar day', () => {
    expect(utcToday(new Date('2026-12-10T23:30:00-03:00'))).toBe('2026-12-11');
  });
});
