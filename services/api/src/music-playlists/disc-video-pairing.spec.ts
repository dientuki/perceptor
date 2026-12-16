import { ERROR_KEYS } from '@/i18n/error-keys';

import {
  buildCatalogDurationSegments,
  catalogCutForDisc,
  discRunOffset,
  outOfWindowCount,
  pairEntriesByTitle,
  pairSegmentsByTitle,
  pairSegmentsWithTracks,
  playlistDiscOffset,
  segmentWindowMs,
  validateReviewedSegments,
} from './disc-video-pairing';

const S = 1000;

// This suite exists because a segment paired with the wrong track, or a catalog-duration cut over
// a video that is not the disc, files every later track with the wrong audio and no error anywhere (Spec 162, REQ-5 REQ-6).
// The windows are max(8 s, 8 %) per segment and max(10 s, 2 %) in total.
describe('pairSegmentsWithTracks', () => {
  const tracks = [
    { title: 'One', titleOverride: null, durationMs: 200 * S },
    { title: 'Two', titleOverride: null, durationMs: null },
  ];

  it('fails a count mismatch with both counts', () => {
    const result = pairSegmentsWithTracks(
      [{ startMs: 0, endMs: 200 * S }],
      tracks,
    );
    expect(result).toEqual({
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_COUNT_MISMATCH,
      params: { segments: 1, tracks: 2 },
    });
  });

  it('names the first segment outside max(8 s, 8 %) by position', () => {
    const result = pairSegmentsWithTracks(
      [
        { startMs: 0, endMs: 217 * S },
        { startMs: 217 * S, endMs: 300 * S },
      ],
      tracks,
    );
    expect(result).toEqual({
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_DURATION_MISMATCH,
      params: { position: 1, title: 'One', segment: '3:37', track: '3:20' },
    });
  });

  it('passes the edge of the window and a track with no duration', () => {
    const result = pairSegmentsWithTracks(
      [
        { startMs: 0, endMs: 216 * S },
        { startMs: 216 * S, endMs: 9999 * S },
      ],
      tracks,
    );
    expect(result.ok).toBe(true);
  });
});

describe('buildCatalogDurationSegments', () => {
  it('lays tracks end to end when the sum fits the video', () => {
    const result = buildCatalogDurationSegments(
      [
        { title: 'One', titleOverride: null, durationMs: 100 * S },
        { title: 'Two', titleOverride: null, durationMs: 200 * S },
      ],
      305 * S,
    );
    expect(result).toEqual({
      ok: true,
      segments: [
        { startMs: 0, endMs: 100 * S },
        { startMs: 100 * S, endMs: 300 * S },
      ],
    });
  });

  it('fails when a track duration is unknown', () => {
    const result = buildCatalogDurationSegments(
      [
        { title: 'One', titleOverride: null, durationMs: 100 * S },
        { title: 'Two', titleOverride: null, durationMs: null },
      ],
      100 * S,
    );
    expect(result).toMatchObject({
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_TRACK_DURATION_UNKNOWN,
    });
  });

  it('fails when the sum is outside max(10 s, 2 %) of the video', () => {
    const tracks = [
      { title: 'One', titleOverride: null, durationMs: 1000 * S },
    ];
    expect(buildCatalogDurationSegments(tracks, 1020 * S).ok).toBe(true);
    expect(buildCatalogDurationSegments(tracks, 1021 * S)).toEqual({
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_VIDEO_DURATION_MISMATCH,
      params: { video: '17:01', tracks: '16:40' },
    });
  });
});

// This suite exists because a reviewed cut that overlaps its neighbour, runs past the video or
// sits outside its window files two tracks with each other's audio and no error anywhere (Spec 162, REQ-19).
describe('validateReviewedSegments', () => {
  const tracks = [
    { title: 'One', titleOverride: null, durationMs: 200 * S },
    { title: 'Two', titleOverride: null, durationMs: 200 * S },
    { title: 'Three', titleOverride: null, durationMs: null },
  ];
  const good = [
    { startMs: 0, endMs: 200 * S },
    { startMs: 200 * S, endMs: 400 * S },
    { startMs: 400 * S, endMs: 450 * S },
  ];
  const video = 450 * S;
  const invalid = (position: number) => ({
    ok: false,
    key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID,
    params: { position },
  });
  const edit = (
    index: number,
    patch: Partial<{ startMs: number; endMs: number }>,
  ) => good.map((s, i) => (i === index ? { ...s, ...patch } : s));

  it('computes the window as max(8 s, 8 %)', () => {
    expect(segmentWindowMs(60 * S)).toBe(8 * S);
    expect(segmentWindowMs(200 * S)).toBe(16 * S);
  });

  it('accepts a valid cut', () => {
    expect(validateReviewedSegments(good, tracks, video, false)).toMatchObject({
      ok: true,
    });
  });

  it('refuses a count mismatch at the first missing or extra position', () => {
    expect(
      validateReviewedSegments(good.slice(0, 2), tracks, video, true),
    ).toEqual(invalid(3));
    expect(
      validateReviewedSegments(
        [...good, { startMs: 450 * S, endMs: 451 * S }],
        tracks,
        video,
        true,
      ),
    ).toEqual(invalid(4));
  });

  it('refuses a negative start', () => {
    expect(
      validateReviewedSegments(edit(0, { startMs: -1 }), tracks, video, true),
    ).toEqual(invalid(1));
  });

  it('refuses an end past the video', () => {
    expect(
      validateReviewedSegments(
        edit(2, { endMs: video + 1 }),
        tracks,
        video,
        true,
      ),
    ).toEqual(invalid(3));
  });

  it('refuses a start not before its end', () => {
    expect(
      validateReviewedSegments(
        edit(1, { startMs: 400 * S }),
        tracks,
        video,
        true,
      ),
    ).toEqual(invalid(2));
    expect(
      validateReviewedSegments(
        edit(1, { startMs: 401 * S }),
        tracks,
        video,
        true,
      ),
    ).toEqual(invalid(2));
  });

  it('refuses an overlap with the previous cut', () => {
    expect(
      validateReviewedSegments(
        edit(1, { startMs: 199 * S }),
        tracks,
        video,
        true,
      ),
    ).toEqual(invalid(2));
  });

  it('accepts a gap between cuts', () => {
    const gap = edit(0, { endMs: 190 * S });
    expect(validateReviewedSegments(gap, tracks, video, false)).toMatchObject({
      ok: true,
    });
  });

  it('refuses an out-of-window cut unless acceptOutOfWindow', () => {
    const long = edit(0, { endMs: 230 * S }).map((s, i) =>
      i === 1 ? { startMs: 230 * S, endMs: 400 * S } : s,
    );
    const refused = validateReviewedSegments(long, tracks, video, false);
    expect(refused).toMatchObject({
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_DURATION_MISMATCH,
      params: { position: 1 },
    });
    expect(validateReviewedSegments(long, tracks, video, true)).toMatchObject({
      ok: true,
    });
  });

  it('puts a structural refusal ahead of acceptOutOfWindow', () => {
    expect(
      validateReviewedSegments(
        edit(1, { startMs: 199 * S }),
        tracks,
        video,
        true,
      ),
    ).toEqual(invalid(2));
  });

  describe('El Concierto Subacuatico (album 4042, disc 1)', () => {
    const clock = (m: number, s: number) => (m * 60 + s) * S;
    const durations = Array.from({ length: 21 }, () => clock(4, 0));
    durations[6] = clock(3, 58);
    durations[7] = clock(4, 49);
    durations[19] = clock(4, 1);
    durations[20] = clock(2, 6);
    const discTracks = durations.map((durationMs, i) => ({
      title: `Track ${i + 1}`,
      titleOverride: null,
      durationMs,
    }));
    // The description's proposal: row 7 is 26 s short, row 8 21 s long, rows 20 and 21 carry surplus.
    const lengths = durations.map((d) => d);
    lengths[6] = clock(3, 32);
    lengths[7] = clock(5, 10);
    lengths[19] = clock(5, 32);
    lengths[20] = clock(2, 18);
    const proposal: { startMs: number; endMs: number }[] = [];
    let cursor = 0;
    for (const length of lengths) {
      proposal.push({ startMs: cursor, endMs: cursor + length });
      cursor += length;
    }
    const videoMs = cursor;

    it('fails at position 7 as proposed', () => {
      expect(
        validateReviewedSegments(proposal, discTracks, videoMs, false),
      ).toMatchObject({
        ok: false,
        key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_DURATION_MISMATCH,
        params: { position: 7, segment: '3:32', track: '3:58' },
      });
    });

    it('passes once row 8 starts 26 s later and rows 20 and 21 are trimmed', () => {
      const fixed = proposal.map((s) => ({ ...s }));
      fixed[6].endMs += 26 * S;
      fixed[7].startMs += 26 * S;
      fixed[19].endMs -= 91 * S;
      fixed[20].startMs += 12 * S;
      expect(
        validateReviewedSegments(fixed, discTracks, videoMs, false),
      ).toMatchObject({ ok: true });
    });
  });
});

// This suite exists because a video listing the tracks in another order, paired by position, cuts
// every later track with another track's audio and passes a duration check that cannot see it (Spec 162, REQ-21).
// The fixture is album 4392's shape: 43 tracks, the video opens with track 42. Titles are the
// catalog and video spellings of romaji.spec.ts's ALBUM_4392 (tracks 1-41); the 43rd title and
// every duration are synthetic, recorded here, because only the order and the windows matter.
describe('pairSegmentsByTitle', () => {
  const seg = (title: string, from: number, to: number) => ({
    title,
    startMs: from * S,
    endMs: to * S,
  });
  const track = (
    title: string,
    durationS: number | null,
    titleOverride: string | null = null,
  ) => ({ title, titleOverride, durationMs: durationS && durationS * S });

  it('pins a segment to the one track whose title matches and pairs the rest by order', () => {
    const tracks = [
      track('Alpha', 100),
      track('Beta', 200),
      track('Gamma', 300),
    ];
    const segments = [
      seg('Gamma', 0, 300),
      seg('Alpha', 300, 400),
      seg('Beta', 400, 600),
    ];
    expect(pairSegmentsByTitle(segments, tracks)).toEqual([
      { startMs: 300 * S, endMs: 400 * S },
      { startMs: 400 * S, endMs: 600 * S },
      { startMs: 0, endMs: 300 * S },
    ]);
    const partial = [
      seg('Gamma', 0, 300),
      seg('x', 300, 400),
      seg('y', 400, 600),
    ];
    expect(pairSegmentsByTitle(partial, tracks)).toEqual([
      { startMs: 300 * S, endMs: 400 * S },
      { startMs: 400 * S, endMs: 600 * S },
      { startMs: 0, endMs: 300 * S },
    ]);
  });

  it('pins through the readable title when the catalog title is Japanese', () => {
    const tracks = [
      track('ナギ', 100, 'Nagi'),
      track('スイテキ', 100, 'Suiteki'),
    ];
    const segments = [seg('Suiteki', 0, 100), seg('Nagi', 100, 200)];
    expect(pairSegmentsByTitle(segments, tracks)).toEqual([
      { startMs: 100 * S, endMs: 200 * S },
      { startMs: 0, endMs: 100 * S },
    ]);
  });

  it('never pins through a Japanese catalog title, mixed script included', () => {
    const tracks = [
      track('敏感な風景 ~Short size~', 100),
      track('Short size', 100),
    ];
    const segments = [seg('Short size', 0, 100), seg('Other', 100, 200)];
    expect(pairSegmentsByTitle(segments, tracks)).toEqual([
      { startMs: 100 * S, endMs: 200 * S },
      { startMs: 0, endMs: 100 * S },
    ]);
    const onlyJapanese = [
      track('敏感な風景 ~Short size~', 100),
      track('Z', 100),
    ];
    expect(
      pairSegmentsByTitle(
        [seg('Short size', 0, 100), seg('Q', 100, 200)],
        onlyJapanese,
      ),
    ).toBeNull();
  });

  it('pins neither track when two tracks share the key', () => {
    const tracks = [track('Same', 100), track('Same', 100), track('Z', 100)];
    const segments = [
      seg('Q', 0, 100),
      seg('Same', 100, 200),
      seg('R', 200, 300),
    ];
    expect(pairSegmentsByTitle(segments, tracks)).toBeNull();
  });

  it('pins neither segment when two segments share the key', () => {
    const tracks = [track('A', 100), track('B', 100), track('C', 100)];
    const segments = [seg('C', 0, 100), seg('C', 100, 200), seg('Q', 200, 300)];
    expect(pairSegmentsByTitle(segments, tracks)).toBeNull();
  });

  it('returns null when nothing pins and when the result equals the order pairing', () => {
    const tracks = [track('A', 100), track('B', 100)];
    expect(
      pairSegmentsByTitle([seg('x', 0, 100), seg('y', 100, 200)], tracks),
    ).toBeNull();
    expect(
      pairSegmentsByTitle([seg('A', 0, 100), seg('B', 100, 200)], tracks),
    ).toBeNull();
  });

  it('gives every track exactly one segment', () => {
    const tracks = [
      track('A', 100),
      track('B', 100),
      track('C', 100),
      track('D', 100),
    ];
    const segments = [
      seg('C', 0, 10),
      seg('p', 10, 20),
      seg('q', 20, 30),
      seg('A', 30, 40),
    ];
    const paired = pairSegmentsByTitle(segments, tracks) ?? [];
    expect(paired).toHaveLength(4);
    expect(new Set(paired.map((p) => p.startMs)).size).toBe(4);
  });

  describe('album 4392', () => {
    const ROMAJI: [string, string][] = [
      ['敏感な風景 ~Short size~', 'Binkan na Fuukei ~Short size~'],
      ['ソウゲンノカゼ', 'Sougen no Kaze'],
      ['ワラベウタ', 'Warabe Uta'],
      ['キボウノカゼ', 'Kibou no Kaze'],
      ['アタタカナオモイ', 'Atatakai Omoi'],
      ['ヨゾラミアゲテ', 'Yozora Miagete'],
      ['エガオアフレテ', 'Egao Afurete'],
      ['ナギ', 'Nagi'],
      ['スイテキ', 'Suiteki'],
      ['ハイヨルコントン', 'Haiyoru Konton'],
      ['ソクバク', 'Sokubaku'],
      ['フレルユビサキ', 'Fureru Yubisaki'],
      ['ハズムキモチ', 'Hazumu Kimochi'],
      ['コドクノソコデ', 'Kodoku no Soko de'],
      ['アザヤカナヒカリ', 'Asayaka na Hikari'],
      ['ヨルトアメト', 'Yoru to Ame to'],
      ['コンメイノミチ', 'Konmei no Michi'],
      ['フタリノヨルベ', 'Futari no Yorube'],
      ['ミダレルココロ', 'Midareru Kokoro'],
      ['ツメタイヤミ', 'Tsumetai Yami'],
      ['ニビイロ', 'Nibi iro'],
      ['ウズマクカゼ', 'Uzumaku Kaze'],
      ['カコトミライト', 'Kako to Mirai to'],
      ['コクウノモン', 'Kokuu no Mon'],
      ['ナミダツウミ', 'Namida Tsuumi'],
      ['イツカミタアオゾラ', 'Itsuka Mita Aozora'],
      ['ユウキュウヲオモウ', 'Yuukyuu wo Omou'],
      ['カスカナヒカリ', 'Kasuka na Hikari'],
      ['チカヅクキョリ', 'Chikaduku Kyori'],
      ['キミノソバニ', 'Kimi no Sobani'],
      ['カイランノヨル', 'Kairan no Yoru'],
      ['キシムクウキ', 'Kishimu Kuuki'],
      ['トキノハザマニ', 'Toki no Hazama ni'],
      ['ミエザルアシオト', 'Miezaru Ashioto'],
      ['シチニノゾム', 'Shichini no Zomu'],
      ['クルウハグルマ', 'Kuruuhaguruma'],
      ['カナシミノハテニ', 'Kanashimi no Hate ni'],
      ['ミチルナゾ', 'Michiru Nazo'],
      ['セマルゼツボウ', 'Semaru Zetsubou'],
      ['ココロカサネテ', 'Kokoro Kasanete'],
      ['テヲトリアッテ', 'Te wo Toriatte'],
    ];
    const durations = (i: number) => 180 + ((i * 7) % 60);

    const build = (withOverrides: boolean) => {
      const tracks = [
        ...ROMAJI.map(([title, video], i) =>
          track(title, durations(i), withOverrides ? video : null),
        ),
        track('colorless wind ~Short size~', 99),
        track('Last Page', 230),
      ];
      const lines = [
        'colorless wind ~Short size~',
        ...ROMAJI.map(([, video]) => video),
        'Last Page',
      ];
      let cursor = 0;
      const segments = lines.map((title, i) => {
        const len = i === 0 ? 99 : i <= 41 ? durations(i - 1) : 230;
        const s = seg(title, cursor, cursor + len);
        cursor += len;
        return s;
      });
      return { tracks, segments };
    };

    it.each([false, true])(
      'gives track 42 the first segment and keeps every other line (readable titles: %s)',
      (withOverrides) => {
        const { tracks, segments } = build(withOverrides);
        expect(tracks).toHaveLength(43);
        expect(outOfWindowCount(segments, tracks)).toBeGreaterThan(0);
        const paired = pairSegmentsByTitle(segments, tracks);
        expect(paired).not.toBeNull();
        expect(paired?.[41]).toEqual({ startMs: 0, endMs: 99 * S });
        expect(outOfWindowCount(paired ?? [], tracks)).toBe(0);
        for (let i = 0; i < 41; i += 1) {
          expect(paired?.[i]).toEqual({
            startMs: segments[i + 1].startMs,
            endMs: segments[i + 1].endMs,
          });
        }
        expect(paired?.[42]).toEqual({
          startMs: segments[42].startMs,
          endMs: segments[42].endMs,
        });
      },
    );
  });
});

// This suite exists because a table seeded out of order that the validator still refused (or one
// overlapping out of order that it let through) files a track with another's audio and no error anywhere (Spec 162, REQ-22).
describe('validateReviewedSegments out of order', () => {
  const tracks = [
    { title: 'One', titleOverride: null, durationMs: 100 * S },
    { title: 'Two', titleOverride: null, durationMs: 100 * S },
    { title: 'Three', titleOverride: null, durationMs: 100 * S },
  ];
  const invalid = (position: number) => ({
    ok: false,
    key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID,
    params: { position },
  });

  it('accepts rows that do not overlap in any order', () => {
    const rows = [
      { startMs: 100 * S, endMs: 200 * S },
      { startMs: 200 * S, endMs: 300 * S },
      { startMs: 0, endMs: 100 * S },
    ];
    expect(
      validateReviewedSegments(rows, tracks, 300 * S, false),
    ).toMatchObject({
      ok: true,
    });
  });

  it('names the later-starting row of an out-of-order overlap', () => {
    const rows = [
      { startMs: 100 * S, endMs: 200 * S },
      { startMs: 200 * S, endMs: 300 * S },
      { startMs: 0, endMs: 105 * S },
    ];
    expect(validateReviewedSegments(rows, tracks, 300 * S, true)).toEqual(
      invalid(1),
    );
  });

  it('still refuses an adjacent overlap, a start not before its end, a value past the video and a wrong count', () => {
    const base = [
      { startMs: 0, endMs: 100 * S },
      { startMs: 100 * S, endMs: 200 * S },
      { startMs: 200 * S, endMs: 300 * S },
    ];
    expect(
      validateReviewedSegments(
        [base[0], { startMs: 99 * S, endMs: 200 * S }, base[2]],
        tracks,
        300 * S,
        true,
      ),
    ).toEqual(invalid(2));
    expect(
      validateReviewedSegments(
        [base[0], { startMs: 150 * S, endMs: 150 * S }, base[2]],
        tracks,
        300 * S,
        true,
      ),
    ).toEqual(invalid(2));
    expect(validateReviewedSegments(base, tracks, 299 * S, true)).toEqual(
      invalid(3),
    );
    expect(
      validateReviewedSegments(base.slice(0, 2), tracks, 300 * S, true),
    ).toEqual(invalid(3));
  });
});

describe('pairEntriesByTitle', () => {
  const track = (title: string) => ({
    title,
    titleOverride: null,
    durationMs: null,
  });

  it('pairs a playlist in another order through a shared prefix', () => {
    const entries = [
      { title: '(Soundtrack) Drive' },
      { title: '(Soundtrack) Hold Me Now' },
      { title: '(Soundtrack) Your Love' },
    ];
    const tracks = [
      track('Hold Me Now'),
      track('Your Love (feat. Eve)'),
      track('Drive'),
    ];
    expect(pairEntriesByTitle(entries, tracks)).toEqual([1, 2, 0]);
  });

  it('gives up when a track matches no entry', () => {
    expect(
      pairEntriesByTitle([{ title: 'Drive' }, { title: 'Other' }], [
        track('Drive'),
        track('True'),
      ]),
    ).toBeNull();
  });
});

// Spec 162, AC-30
describe('discRunOffset', () => {
  const album = [1, 1, 1, 2, 2].map((discNumber) => ({ discNumber }));

  it('starts at 0 when the count is the disc', () => {
    expect(discRunOffset(album, 2, 2)).toBe(0);
  });

  it('starts after the earlier discs when the count is the whole album', () => {
    expect(discRunOffset(album, 1, 5)).toBe(0);
    expect(discRunOffset(album, 2, 5)).toBe(3);
  });

  it('refuses any other count', () => {
    expect(discRunOffset(album, 2, 4)).toBeNull();
  });
});

// Spec 162, AC-30
describe('catalogCutForDisc', () => {
  const track = (discNumber: number, durationMs: number | null) => ({
    title: 'T',
    titleOverride: null,
    durationMs,
    discNumber,
  });
  const album = [track(1, 100 * S), track(1, 100 * S), track(2, 50 * S)];

  it('cuts the disc alone when its own sum fits the video', () => {
    expect(catalogCutForDisc(album, 2, 50 * S)).toEqual({
      ok: true,
      segments: [{ startMs: 0, endMs: 50 * S }],
      totalMs: 50 * S,
    });
  });

  it('takes the disc run of the album-wide cut when only the album sum fits', () => {
    expect(catalogCutForDisc(album, 2, 250 * S)).toEqual({
      ok: true,
      segments: [{ startMs: 200 * S, endMs: 250 * S }],
      totalMs: 250 * S,
    });
  });

  it('keeps the disc error when neither sum fits', () => {
    expect(catalogCutForDisc(album, 2, 400 * S)).toEqual({
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_VIDEO_DURATION_MISMATCH,
      params: { video: '6:40', tracks: '0:50' },
    });
  });

  it('keeps the disc error when another disc has no duration', () => {
    const gap = [track(1, null), track(2, 50 * S)];
    expect(catalogCutForDisc(gap, 2, 250 * S)).toMatchObject({
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_VIDEO_DURATION_MISMATCH,
    });
  });
});

// Spec 161, AC-23
describe('playlistDiscOffset', () => {
  const album = [
    { discNumber: 1, durationMs: 240 * S },
    { discNumber: 1, durationMs: 371 * S },
    { discNumber: 2, durationMs: 374 * S },
    { discNumber: 2, durationMs: 465 * S },
  ];

  it('keeps the count rule when the playlist is exactly the disc or the album', () => {
    expect(playlistDiscOffset(album, 2, [1, 1])).toBe(0);
    expect(playlistDiscOffset(album, 2, [1, 1, 1, 1])).toBe(2);
  });

  it('finds the album run after an intro and returns the disc start inside it', () => {
    const durations = [5 * S, 240 * S, 371 * S, 374 * S, 465 * S];
    expect(playlistDiscOffset(album, 1, durations)).toBe(1);
    expect(playlistDiscOffset(album, 2, durations)).toBe(3);
  });

  it('finds the disc run among unrelated videos', () => {
    expect(
      playlistDiscOffset(album, 2, [100 * S, 374 * S, 465 * S, 30 * S, 60 * S]),
    ).toBe(1);
  });

  it('refuses a run outside max(3 s, 2 %)', () => {
    expect(
      playlistDiscOffset(album, 2, [5 * S, 240 * S, 371 * S, 374 * S, 480 * S]),
    ).toBeNull();
  });

  it('refuses when two runs fit', () => {
    const same = [
      { discNumber: 1, durationMs: 200 * S },
      { discNumber: 2, durationMs: 200 * S },
    ];
    expect(playlistDiscOffset(same, 2, [200 * S, 200 * S, 200 * S])).toBeNull();
  });

  it('refuses an entry with no duration', () => {
    expect(
      playlistDiscOffset(album, 2, [null, 240 * S, 371 * S, 374 * S, null]),
    ).toBeNull();
  });
});
