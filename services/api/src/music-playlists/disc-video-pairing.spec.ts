import { ERROR_KEYS } from '@/i18n/error-keys';

import {
  buildCatalogDurationSegments,
  pairSegmentsWithTracks,
  segmentWindowMs,
  validateReviewedSegments,
} from './disc-video-pairing';

const S = 1000;

// This suite exists because a segment paired with the wrong track, or a catalog-duration cut over
// a video that is not the disc, files every later track with the wrong audio and no error anywhere (Spec 162, REQ-5 REQ-6).
// The windows are max(8 s, 8 %) per segment and max(10 s, 2 %) in total.
describe('pairSegmentsWithTracks', () => {
  const tracks = [
    { title: 'One', durationMs: 200 * S },
    { title: 'Two', durationMs: null },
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
        { title: 'One', durationMs: 100 * S },
        { title: 'Two', durationMs: 200 * S },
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
        { title: 'One', durationMs: 100 * S },
        { title: 'Two', durationMs: null },
      ],
      100 * S,
    );
    expect(result).toMatchObject({
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_TRACK_DURATION_UNKNOWN,
    });
  });

  it('fails when the sum is outside max(10 s, 2 %) of the video', () => {
    const tracks = [{ title: 'One', durationMs: 1000 * S }];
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
    { title: 'One', durationMs: 200 * S },
    { title: 'Two', durationMs: 200 * S },
    { title: 'Three', durationMs: null },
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
