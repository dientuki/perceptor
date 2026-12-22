import { AutoSearchRow, orderForAutoSearch } from './episode-order';

// This suite defends against an order that starves episodes with no error anywhere: the sweep
// searches only the first 20 rows of this order, so a new episode queued behind an old series'
// backlog, or a never-found episode that stays at the front, means some episodes are simply never
// searched while every run still reads SUCCESS.
describe('orderForAutoSearch', () => {
  const NOW = new Date('2026-09-26T15:30:00.000Z');
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  const row = (
    id: number,
    released: string,
    overrides: Partial<AutoSearchRow> = {},
  ): AutoSearchRow => ({
    id,
    episodeNumber: id,
    releaseDate: day(released),
    lastAutoSearchAt: null,
    season: { seasonNumber: 1 },
    ...overrides,
  });

  const ids = (rows: AutoSearchRow[]) =>
    orderForAutoSearch(rows, NOW).map((r) => r.id);

  it('puts a new episode ahead of a 100-episode backlog', () => {
    const backlog = Array.from({ length: 100 }, (_, i) =>
      row(i + 1, '2018-01-01'),
    );
    expect(ids([...backlog, row(500, '2026-09-25')])[0]).toBe(500);
  });

  it('takes recent episodes oldest first, whether searched or not', () => {
    expect(
      ids([
        row(1, '2026-09-24'),
        row(2, '2026-09-20', { lastAutoSearchAt: day('2026-09-25') }),
      ]),
    ).toEqual([2, 1]);
  });

  it('puts never searched before already searched, oldest air date first', () => {
    expect(
      ids([
        row(1, '2017-01-01', { lastAutoSearchAt: day('2026-01-01') }),
        row(2, '2020-01-01'),
        row(3, '2019-01-01'),
      ]),
    ).toEqual([3, 2, 1]);
  });

  it('puts the one searched longest ago first', () => {
    expect(
      ids([
        row(1, '2017-01-01', { lastAutoSearchAt: day('2026-09-20') }),
        row(2, '2019-01-01', { lastAutoSearchAt: day('2026-09-01') }),
      ]),
    ).toEqual([2, 1]);
  });

  it('breaks a shared air date by season, episode and id', () => {
    expect(
      ids([
        row(1, '2018-01-01', {
          episodeNumber: 1,
          season: { seasonNumber: 2 },
        }),
        row(2, '2018-01-01', { episodeNumber: 2 }),
        row(4, '2018-01-01', { episodeNumber: 1 }),
        row(3, '2018-01-01', { episodeNumber: 1 }),
      ]),
    ).toEqual([3, 4, 2, 1]);
  });

  it('counts exactly 14 UTC days back as recent and 15 as backlog', () => {
    expect(
      ids([row(1, '2026-09-11'), row(2, '2018-01-01'), row(3, '2026-09-12')]),
    ).toEqual([3, 2, 1]);
  });
});
