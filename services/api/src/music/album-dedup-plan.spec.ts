import { MusicCatalogSource } from '@prisma/client';
import { DedupPlan, DedupRow, planAlbumDedup } from './album-dedup-plan';

const { ITUNES, MUSICBRAINZ, SPOTIFY, DISCOGS } = MusicCatalogSource;
const FOLLOWER = 'follower';

type Tracks = readonly (readonly [title: string, durationMs: number | null])[];

const SONGS: Tracks = [
  ['Afterlife', 241_000],
  ['Invincible', 187_000],
  ['The Nexus', 202_000],
];
const OTHER_SONGS: Tracks = [
  ['Drop Dead Cynical', 190_000],
  ['Digital World', 220_000],
  ['Trinity', 200_000],
];

function tracks(rows: Tracks): DedupRow['tracks'] {
  return rows.map(([title, durationMs], index) => ({
    id: index + 1,
    title,
    durationMs,
    discNumber: 1,
    position: index + 1,
  }));
}

function row(
  id: number,
  source: MusicCatalogSource,
  overrides: Partial<DedupRow> = {},
): DedupRow {
  return {
    id,
    source,
    sourceId: `${source}-${id}`,
    title: 'The Nexus',
    primaryType: 'Album',
    year: 2013,
    barcode: null,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, id)),
    tracks: tracks(SONGS),
    ownerIds: [FOLLOWER],
    started: false,
    hasSource: false,
    hasOverride: false,
    hasRetag: false,
    hasClean: false,
    matchedTrackIds: [],
    busy: false,
    ...overrides,
  };
}

function plan(...rows: DedupRow[]): DedupPlan<DedupRow> {
  return planAlbumDedup(rows, [FOLLOWER]);
}

function folds(result: DedupPlan<DedupRow>) {
  return result.folds.map((fold) => ({
    survivor: fold.survivor.id,
    folded: fold.folded.map((r) => r.id).sort((a, b) => a - b),
  }));
}

function skips(result: DedupPlan<DedupRow>) {
  return result.skips.map((skip) => ({
    reason: skip.reason,
    ids: skip.rows.map((r) => r.id).sort((a, b) => a - b),
  }));
}

const dropped = (result: DedupPlan<DedupRow>) => result.drops.map((r) => r.id);

const ANCHORS: [string, Partial<DedupRow>][] = [
  ['a started track', { started: true }],
  ['a media source', { hasSource: true }],
  ['a genre override', { hasOverride: true }],
  ['a retag', { hasRetag: true }],
  ['a clean', { hasClean: true }],
];
const TOUCHES: [string, Partial<DedupRow>][] = [
  ...ANCHORS,
  ['a playlist match', { matchedTrackIds: [1] }],
];

// This suite exists because a wrong plan deletes user state with no error
// anywhere (Spec 150, REQ-9 REQ-10 REQ-11 REQ-12): the pass removes whatever
// the planner names, once, and cascades take the owners, files' records and
// playlist matches with it. Row shapes follow the cases measured on 2026-12-09;
// track titles and durations are illustrative.
describe('planAlbumDedup groups', () => {
  it('folds The Nexus although MusicBrainz holds the later year, keeping the downloaded row', () => {
    const result = plan(
      row(852, MUSICBRAINZ, { year: 2013, started: true }),
      row(1088, ITUNES, { year: 2012 }),
    );

    expect(folds(result)).toEqual([{ survivor: 852, folded: [1088] }]);
    expect(result.skips).toEqual([]);
  });

  it.each<[string, Partial<DedupRow>]>([
    ['title and year', { year: 2013 }],
    ['barcode', { title: 'Nexus Tour Edition', barcode: '602537' }],
  ])('folds on %s when the tracklists differ', (_rule, other) => {
    const result = plan(
      row(1, ITUNES, { barcode: '0602537' }),
      row(2, MUSICBRAINZ, { tracks: tracks(OTHER_SONGS), ...other }),
    );

    expect(folds(result)).toEqual([{ survivor: 1, folded: [2] }]);
  });

  it('keeps a one-track soundtrack cut apart from the single of the same title', () => {
    const result = plan(
      row(1, ITUNES, {
        title: 'La Grange (From "RAW" Original Soundtrack)',
        tracks: tracks([['La Grange', 231_000]]),
      }),
      row(2, MUSICBRAINZ, {
        title: 'La Grange',
        tracks: tracks([
          ['La Grange', 231_000],
          ['Just Got Paid', 267_000],
          ['Tush', 134_000],
        ]),
      }),
    );

    expect(result).toEqual({ folds: [], skips: [], drops: [] });
  });

  it('folds rows of different lengths that carry one barcode', () => {
    const result = plan(
      row(1, ITUNES, { barcode: '0602537' }),
      row(2, MUSICBRAINZ, {
        barcode: '602537',
        tracks: tracks([...SONGS, ['Bonus Track', 180_000]]),
      }),
    );

    expect(folds(result)).toEqual([{ survivor: 1, folded: [2] }]);
  });

  it('never folds two rows of one catalog, whatever they share', () => {
    const result = plan(
      row(1, ITUNES, { barcode: '602537' }),
      row(2, ITUNES, { barcode: '602537' }),
    );

    expect(result).toEqual({ folds: [], skips: [], drops: [] });
  });

  it('keeps a second row of one catalog out of a group a third catalog would chain it into', () => {
    const result = plan(
      row(1, ITUNES, { title: 'Interstella 5555' }),
      row(2, ITUNES, { title: 'Discovery' }),
      row(3, MUSICBRAINZ, { title: 'Discovery' }),
    );

    expect(folds(result)).toEqual([{ survivor: 2, folded: [3] }]);
    expect(skips(result)).toEqual([{ reason: 'same_catalog', ids: [1, 3] }]);
  });

  it('does not merge two groups through a link when they share a catalog', () => {
    const result = plan(
      row(1, ITUNES, { title: 'A', barcode: '1', tracks: [] }),
      row(2, MUSICBRAINZ, { title: 'A', barcode: '9', tracks: [] }),
      row(3, ITUNES, { title: 'B', tracks: [] }),
      row(4, SPOTIFY, { title: 'B', barcode: '9', tracks: [] }),
    );

    expect(folds(result)).toEqual([
      { survivor: 1, folded: [2] },
      { survivor: 3, folded: [4] },
    ]);
    expect(skips(result)).toEqual([{ reason: 'same_catalog', ids: [2, 4] }]);
  });

  it('gives a contested row to the candidate of its own primary type', () => {
    const result = plan(
      row(1, ITUNES, { primaryType: 'EP' }),
      row(2, ITUNES),
      row(3, MUSICBRAINZ),
    );

    expect(folds(result)).toEqual([{ survivor: 2, folded: [3] }]);
  });

  it('gives a contested row to the oldest of two equal candidates, in any input order', () => {
    const result = plan(
      row(3, MUSICBRAINZ),
      row(1, ITUNES, { createdAt: new Date('2026-05-01') }),
      row(2, ITUNES, { createdAt: new Date('2026-04-01') }),
    );

    expect(folds(result)).toEqual([{ survivor: 2, folded: [3] }]);
  });
});

describe('planAlbumDedup survivor', () => {
  it.each(TOUCHES)(
    'prefers a row with %s over a higher-priority catalog',
    (_what, touch) => {
      const result = plan(row(1, ITUNES), row(2, DISCOGS, touch));

      expect(folds(result)).toEqual([{ survivor: 2, folded: [1] }]);
    },
  );

  it.each([
    [ITUNES, MUSICBRAINZ],
    [MUSICBRAINZ, SPOTIFY],
    [SPOTIFY, DISCOGS],
  ])('with nothing touched, keeps %s over %s', (higher, lower) => {
    const result = plan(row(1, lower), row(2, higher));

    expect(folds(result)).toEqual([{ survivor: 2, folded: [1] }]);
  });
});

describe('planAlbumDedup skips', () => {
  it.each<[string, Partial<DedupRow>, Partial<DedupRow>]>([
    ['two started rows', { started: true }, { started: true }],
    ['a started row and a sourced one', { started: true }, { hasSource: true }],
  ])('leaves %s unfolded', (_what, first, second) => {
    const result = plan(row(1, ITUNES, first), row(2, MUSICBRAINZ, second));

    expect(result.folds).toEqual([]);
    expect(skips(result)).toEqual([{ reason: 'two_started', ids: [1, 2] }]);
  });

  it.each(ANCHORS.slice(2))(
    'leaves the group unfolded when a second row has %s that cannot be moved',
    (_what, anchor) => {
      const result = plan(
        row(1, ITUNES, { hasOverride: true }),
        row(2, MUSICBRAINZ, anchor),
      );

      expect(result.folds).toEqual([]);
      expect(skips(result)).toEqual([{ reason: 'two_touched', ids: [1, 2] }]);
    },
  );

  it.each(ANCHORS)(
    'folds a row touched only by a playlist match into the row with %s',
    (_what, anchor) => {
      const result = plan(
        row(1, ITUNES, { matchedTrackIds: [1] }),
        row(2, DISCOGS, anchor),
      );

      expect(folds(result)).toEqual([{ survivor: 2, folded: [1] }]);
      expect(result.skips).toEqual([]);
    },
  );

  it('folds two rows touched only by playlist matches, by priority', () => {
    const result = plan(
      row(1, MUSICBRAINZ, { matchedTrackIds: [1] }),
      row(2, ITUNES, { matchedTrackIds: [2] }),
    );

    expect(folds(result)).toEqual([{ survivor: 2, folded: [1] }]);
    expect(result.skips).toEqual([]);
  });

  it.each<[string, Partial<DedupRow>]>([
    ['an anchored survivor', { started: true }],
    ['a survivor with its own matches', { matchedTrackIds: [1] }],
  ])(
    'skips when a match would have no place on %s of another length',
    (_what, survivor) => {
      const result = plan(
        row(1, ITUNES, { ...survivor, barcode: '602537' }),
        row(2, MUSICBRAINZ, {
          barcode: '602537',
          tracks: tracks([...SONGS, ['Bonus Track', 180_000]]),
          matchedTrackIds: [4],
        }),
      );

      expect(result.folds).toEqual([]);
      expect(skips(result)).toEqual([
        { reason: 'match_unplaceable', ids: [1, 2] },
      ]);
    },
  );

  it('folds rows of different lengths when only the survivor holds matches', () => {
    const result = plan(
      row(1, ITUNES, { barcode: '602537' }),
      row(2, MUSICBRAINZ, {
        barcode: '602537',
        tracks: tracks([...SONGS, ['Bonus Track', 180_000]]),
        matchedTrackIds: [4],
      }),
    );

    expect(folds(result)).toEqual([{ survivor: 2, folded: [1] }]);
  });

  it('leaves a group unfolded while any of its rows has work in flight', () => {
    const result = plan(
      row(1, ITUNES),
      row(2, MUSICBRAINZ, { hasSource: true, busy: true }),
    );

    expect(result.folds).toEqual([]);
    expect(skips(result)).toEqual([{ reason: 'in_flight', ids: [1, 2] }]);
  });
});

describe('planAlbumDedup Discogs drops', () => {
  const alone = (overrides: Partial<DedupRow> = {}) =>
    row(7, DISCOGS, { title: 'King Biscuit Flower Hour', ...overrides });

  it('drops an untouched Discogs row whose owners all follow the artist', () => {
    expect(dropped(plan(alone()))).toEqual([7]);
  });

  it('keeps a Discogs row owned by someone who does not follow the artist', () => {
    expect(dropped(plan(alone({ ownerIds: [FOLLOWER, 'searcher'] })))).toEqual(
      [],
    );
  });

  it.each(TOUCHES)('keeps a Discogs row with %s', (_what, touch) => {
    expect(dropped(plan(alone(touch)))).toEqual([]);
  });

  it('keeps a Discogs row with work in flight', () => {
    expect(dropped(plan(alone({ busy: true })))).toEqual([]);
  });

  it('drops no row of another catalog', () => {
    const result = plan(
      row(1, ITUNES, { title: 'A', tracks: [] }),
      row(2, MUSICBRAINZ, { title: 'B', tracks: [] }),
      row(3, SPOTIFY, { title: 'C', tracks: [] }),
    );

    expect(result.drops).toEqual([]);
  });

  it('folds a matching Discogs row instead of dropping it, so its owners move', () => {
    const result = plan(row(1, ITUNES), row(2, DISCOGS));

    expect(folds(result)).toEqual([{ survivor: 1, folded: [2] }]);
    expect(result.drops).toEqual([]);
  });

  it('still drops an untouched Discogs row of a group that is skipped', () => {
    const result = plan(
      row(1, ITUNES, { started: true }),
      row(2, MUSICBRAINZ, { started: true }),
      row(3, DISCOGS),
    );

    expect(result.folds).toEqual([]);
    expect(dropped(result)).toEqual([3]);
  });
});
