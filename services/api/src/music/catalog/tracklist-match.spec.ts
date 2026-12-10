import { MusicCatalogSource } from '@prisma/client';
import {
  sameRelease,
  sameSingle,
  sameTracklist,
  TracklistAlbum,
  TracklistTrack,
  trackTitleKey,
} from './tracklist-match';

type Row = readonly [title: string, durationMs: number | null];

function tracks(rows: readonly Row[]): TracklistTrack[] {
  return rows.map(([title, durationMs], index) => ({
    title,
    durationMs,
    discNumber: 1,
    position: index + 1,
  }));
}

function album(
  source: MusicCatalogSource,
  title: string,
  rows: readonly Row[],
): TracklistAlbum {
  return { source, title, tracks: tracks(rows) };
}

function numbered(count: number): Row[] {
  return Array.from({ length: count }, (_, index): Row => [
    `Song ${index + 1}`,
    200_000,
  ]);
}

function withMisses(rows: readonly Row[], misses: number): Row[] {
  return rows.map(([title, durationMs], index): Row =>
    index < misses ? [`Other ${index + 1}`, durationMs] : [title, durationMs],
  );
}

// This suite exists because a wrong tracklist rule fails with no error anywhere
// (Spec 150, REQ-1 REQ-2 REQ-3): too loose, and two different records become one
// row and one of them disappears from the artist page; too strict, and the same
// record stays registered twice. The Wacken pair is the titles and durations
// iTunes and MusicBrainz answered for Dream Theater. The UB40 and Protomen
// shapes are written by hand after the cases measured on 2026-12-09, so their
// track titles and durations are illustrative.
describe('trackTitleKey', () => {
  it.each([
    ['Afterlife (Live at Wacken 2015)', 'Afterlife'],
    ['Stranger [Kygo Remix]', 'Stranger'],
    ['Find Me (feat. Kimera Morrell)', 'Find Me'],
    ['One in Ten - 2009 Remaster', 'One in Ten'],
    ['One in Ten – Live (Remastered)', 'One in Ten'],
  ])('reads %s as %s', (decorated, plain) => {
    expect(trackTitleKey(decorated)).toBe(trackTitleKey(plain));
  });

  it('keeps titles that are only a bracketed part apart', () => {
    expect(trackTitleKey('(Intro)')).not.toBe(trackTitleKey('(Outro)'));
  });
});

describe('sameTracklist', () => {
  const wackenApple = tracks([
    ['Afterlife (Live at Wacken 2015)', 335154],
    [
      'Metropolis - Pt. I: The Miracle and the Sleeper (Live at Wacken 2015)',
      617928,
    ],
    ['Burning My Soul (Live at Wacken 2015)', 342975],
    ['The Spirit Carries On (Live at Wacken 2015)', 464739],
    ['As I Am (Live at Wacken 2015)', 458601],
    ['Panic Attack (Live at Wacken 2015)', 459925],
    ['Constant Motion (Live at Wacken 2015)', 424731],
    ['Bridges in the Sky (Live at Wacken 2015)', 583427],
  ]);
  const wackenMusicBrainz = tracks([
    ['Afterlife', 335146],
    ['Metropolis, Pt I: The Miracle and the Sleeper', 617933],
    ['Burning My Soul', 342973],
    ['The Spirit Carries On', 464733],
    ['As I Am', 458600],
    ['Panic Attack', 459933],
    ['Constant Motion', 424733],
    ['Bridges in the Sky', 583440],
  ]);

  it('matches the two Live at Wacken (2015) rows', () => {
    expect(sameTracklist(wackenApple, wackenMusicBrainz)).toBe(true);
    expect(sameTracklist(wackenMusicBrainz, wackenApple)).toBe(true);
  });

  it('pairs tracks in disc and position order, not in the order given', () => {
    expect(sameTracklist([...wackenApple].reverse(), wackenMusicBrainz)).toBe(
      true,
    );
  });

  // Spec 150, AC-4
  it('keeps two concerts of one tour apart when only the setlist is equal', () => {
    const manchester = tracks([
      ['Food for Thought', 251000],
      ['One in Ten', 273000],
      ['Cherry Oh Baby', 198000],
      ['Kingston Town', 232000],
      ['Red Red Wine', 322000],
    ]);
    const birmingham = tracks([
      ['Food for Thought', 266000],
      ['One in Ten', 291000],
      ['Cherry Oh Baby', 214000],
      ['Kingston Town', 247000],
      ['Red Red Wine', 355000],
    ]);

    expect(sameTracklist(manchester, birmingham)).toBe(false);
  });

  it('never counts a track with no duration', () => {
    const unknown = tracks([
      ['Food for Thought', null],
      ['One in Ten', null],
    ]);
    const known = tracks([
      ['Food for Thought', 251000],
      ['One in Ten', 273000],
    ]);

    expect(sameTracklist(unknown, known)).toBe(false);
    expect(sameTracklist(unknown, unknown)).toBe(false);
  });

  it.each([
    [10, 1, true],
    [21, 1, true],
    [10, 2, false],
    [19, 2, false],
  ])(
    'answers for %i tracks with %i unmatched: %s',
    (count, misses, expected) => {
      const rows = numbered(count);

      expect(
        sameTracklist(tracks(rows), tracks(withMisses(rows, misses))),
      ).toBe(expected);
    },
  );

  it('requires the same number of tracks', () => {
    expect(sameTracklist(tracks(numbered(20)), tracks(numbered(21)))).toBe(
      false,
    );
  });

  it('leaves one-track releases to the single rule', () => {
    expect(sameTracklist(tracks(numbered(1)), tracks(numbered(1)))).toBe(false);
  });
});

describe('sameSingle', () => {
  const track: Row[] = [['Veridis Quo', 345000]];

  it('matches one track under equal album titles', () => {
    expect(
      sameSingle(
        album('ITUNES', 'Veridis Quo - Single', track),
        album('MUSICBRAINZ', 'Veridis Quo', track),
      ),
    ).toBe(true);
  });

  it('keeps apart two singles whose album titles differ', () => {
    const apple = album('ITUNES', 'Veridis Quo', track);
    const musicBrainz = album('MUSICBRAINZ', 'Aerodynamic', track);

    expect(sameSingle(apple, musicBrainz)).toBe(false);
    expect(sameRelease(apple, musicBrainz)).toBe(false);
  });

  it('keeps apart one title with another duration', () => {
    expect(
      sameSingle(
        album('ITUNES', 'Veridis Quo', track),
        album('MUSICBRAINZ', 'Veridis Quo', [['Veridis Quo', 240000]]),
      ),
    ).toBe(false);
  });
});

describe('sameRelease', () => {
  it('matches Terminator the Second across catalogs with 20 of 21 tracks equal', () => {
    const rows = numbered(21);

    expect(
      sameRelease(
        album('ITUNES', 'Terminator the Second', rows),
        album(
          'MUSICBRAINZ',
          'The Terminator the Second: A Tribute',
          withMisses(rows, 1),
        ),
      ),
    ).toBe(true);
  });

  // Spec 150, AC-13
  it('never joins two rows of one catalog, whatever their tracks say', () => {
    const rows: Row[] = [
      ['The Fight', 241000],
      ['This City Made Us', 305000],
    ];
    const mixed = rows.map(([title, durationMs]): Row => [
      `${title} (Mixed)`,
      durationMs,
    ]);
    const original = album('ITUNES', 'Act III: This City Made Us', rows);
    const djMix = album('ITUNES', 'Act III: This City Made Us (DJ Mix)', mixed);

    expect(sameTracklist(original.tracks, djMix.tracks)).toBe(true);
    expect(sameRelease(original, djMix)).toBe(false);
  });

  it('never joins two singles of one catalog', () => {
    const single = album('MUSICBRAINZ', 'Club', [['Club', 200000]]);

    expect(sameSingle(single, single)).toBe(true);
    expect(sameRelease(single, single)).toBe(false);
  });
});
