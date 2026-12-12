import { ERROR_KEYS } from '@/i18n/error-keys';

import { buildCatalogDurationSegments, pairSegmentsWithTracks } from './disc-video-pairing';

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
    const result = pairSegmentsWithTracks([{ startMs: 0, endMs: 200 * S }], tracks);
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
