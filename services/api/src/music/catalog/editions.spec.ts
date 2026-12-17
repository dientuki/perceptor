import { hasEditionMarker } from './album-match';
import { defaultEdition, groupEditions } from './editions';

let nextId = 0;

function collection(
  title: string,
  primaryType = 'Album',
  extra: Partial<{
    sourceId: string;
    firstReleaseDate: string | null;
    artistSourceId: string;
    secondaryTypes: string[];
  }> = {},
) {
  return {
    sourceId: String(++nextId),
    title,
    primaryType,
    secondaryTypes: [] as string[],
    firstReleaseDate: '2021-03-05' as string | null,
    artistName: 'Firewind',
    artistSourceId: '1',
    ...extra,
  };
}

const titles = (albums: ReturnType<typeof collection>[]) =>
  groupEditions(albums).map((group) => group.map((album) => album.title));

// This suite exists because a wrong grouping raises nothing: two different
// records folded into one album show and acquire the other one's track list, and
// a missed group registers the same record twice, both acquirable and filed into
// two folders (Spec 142, REQ-6 AC-4 AC-5).
describe('Apple edition grouping', () => {
  it.each([
    ['Ghostlights', 'Ghostlights (Deluxe Edition)'],
    ['OK Computer', 'OK Computer (Expanded Edition)'],
    ['Primetime', 'Primetime (Bonus Track Version)'],
    ['Paranoid', 'Paranoid (Remastered)'],
    ['Abbey Road', 'Abbey Road (50th Anniversary Edition) [Super Deluxe]'],
    ['Ghostlights', 'Ghostlights (Japan Edition)'],
    ['Ghostlights', 'Ghostlights (Karaoke Version)'],
    ['Ghostlights', 'Ghostlights [Instrumental Version]'],
    [
      'Rise of the Triad (Original Game Soundtrack)',
      'Rise of the Triad (Original Game Soundtrack) [Deluxe Edition]',
    ],
  ])('groups %s with %s', (standard, edition) => {
    expect(titles([collection(standard), collection(edition)])).toEqual([
      [standard, edition],
    ]);
  });

  it('keeps a single named after its album apart', () => {
    expect(
      titles([collection('Ghostlights'), collection('Ghostlights', 'Single')]),
    ).toHaveLength(2);
  });

  it('keeps a compilation apart from the album of the same title', () => {
    expect(
      titles([
        collection('Ghostlights'),
        collection('Ghostlights', 'Album', { secondaryTypes: ['Compilation'] }),
      ]),
    ).toHaveLength(2);
  });

  it('keeps the same title of another artist id apart', () => {
    expect(
      titles([
        collection('Immortals'),
        collection('Immortals', 'Album', { artistSourceId: '2' }),
      ]),
    ).toHaveLength(2);
  });

  it.each([
    ['Greatest Hits', 'Greatest Hits, Vol. 2'],
    ['Greatest Hits', 'Greatest Hits (Volume 2 Remastered)'],
    ['Now (Vol. 1 Edition)', 'Now (Vol. 2 Edition)'],
    ['Vocal Free', 'Vocal Free (Instrumentals)'],
    ['Shine', 'Shine (Acoustic Version)'],
    ['Shine', 'Shine (Live Version)'],
  ])('keeps %s apart from %s', (left, right) => {
    expect(titles([collection(left), collection(right)])).toHaveLength(2);
  });

  it('does not read a soundtrack subtitle as an edition marker', () => {
    expect(
      hasEditionMarker('Rise of the Triad (Original Game Soundtrack)'),
    ).toBe(false);
    expect(hasEditionMarker('Ghostlights (Deluxe Edition)')).toBe(true);
  });

  // Spec 142, REQ-16
  describe('default edition', () => {
    const edition = (
      sourceId: string,
      extra: {
        title?: string;
        date?: string | null;
        tracks?: number;
        storefront?: string;
      } = {},
    ) => ({
      ...collection(extra.title ?? 'X', 'Album', {
        sourceId,
        firstReleaseDate: extra.date === undefined ? '2004-01-01' : extra.date,
      }),
      storefront: extra.storefront ?? 'US',
      trackCount: extra.tracks ?? 10,
    });
    const picked = (
      group: ReturnType<typeof edition>[],
      country: string | null = null,
    ) => defaultEdition(group, country).sourceId;

    it.each(['X (Karaoke Version)', 'X [Instrumental Version]'])(
      'never takes %s over a normal edition',
      (title) => {
        const other = edition('1', { title, tracks: 20, storefront: 'JP' });
        const normal = edition('2', { date: '2010-01-01' });

        expect(picked([other, normal], 'JP')).toBe('2');
      },
    );

    it('takes a karaoke version when the group has nothing else', () => {
      expect(picked([edition('1', { title: 'X (Karaoke Version)' })])).toBe(
        '1',
      );
    });

    it('prefers the earliest release year over a reissue with more tracks', () => {
      expect(
        picked([
          edition('1', { date: '2014-01-01', tracks: 20 }),
          edition('2'),
        ]),
      ).toBe('2');
    });

    it('prefers the artist country storefront over more tracks elsewhere', () => {
      const group = [
        edition('1', { tracks: 20 }),
        edition('2', { storefront: 'JP' }),
      ];

      expect(picked(group, 'JP')).toBe('2');
    });

    it('applies the year before the storefront', () => {
      const group = [
        edition('1', { date: '2014-01-01', storefront: 'JP' }),
        edition('2'),
      ];

      expect(picked(group, 'JP')).toBe('2');
    });

    it('skips the storefront filter when no edition was read from that country', () => {
      expect(picked([edition('1'), edition('2', { tracks: 12 })], 'JP')).toBe(
        '2',
      );
    });

    it('skips the year filter when the only edition of that year is karaoke', () => {
      const group = [
        edition('1', { title: 'X (Karaoke Version)', date: '2001-01-01' }),
        edition('2', { date: '2004-01-01' }),
        edition('3', { date: '2005-01-01', tracks: 12 }),
      ];

      expect(picked(group)).toBe('3');
    });

    it('takes the most tracks, whatever the title says', () => {
      const group = [
        edition('1'),
        edition('2', { title: 'X (Deluxe Edition)', tracks: 14 }),
      ];

      expect(picked(group)).toBe('2');
    });

    it('breaks a track tie by the earliest date, an undated edition last', () => {
      const group = [
        edition('1', { date: null }),
        edition('2', { date: '2004-06-01' }),
        edition('3', { date: '2004-02-01' }),
      ];

      expect(picked(group)).toBe('3');
    });

    it('breaks a date tie by the lowest collection id, compared as a number', () => {
      expect(picked([edition('1000'), edition('999')])).toBe('999');
    });
  });

  // Spec 150, REQ-16
  it('groups the three Knockin collections as one edition group', () => {
    const knockin = [
      "COWBOY BEBOP Knockin'on heaven's door Original Soundtrack FUTURE BLUES",
      "COWBOY BEBOP - Knockin' on Heaven's Door (Original Motion Picture Soundtrack - Future Blues)",
      "[COWBOY BEBOP Knockin'on heaven's door] Original Soundtrack FUTURE BLUES -limited edition-",
    ].map((title) => collection(title));
    expect(titles(knockin)).toHaveLength(1);
  });

  // Spec 150, REQ-16
  it('keeps Heaven and a contraction-free neighbour apart', () => {
    expect(
      titles([collection("Heaven's Door"), collection('Heaven Door')]),
    ).toHaveLength(2);
  });
});
