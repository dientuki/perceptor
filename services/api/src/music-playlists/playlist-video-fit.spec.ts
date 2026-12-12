import { videoFits } from './playlist-video-fit';

// This suite exists because a video pinned outside the duration window (Spec 161, REQ-11) is
// downloaded straight, with no search to catch it: a live cut, a 10-hour loop or a different
// song then lands in the library as the track, with no error anywhere. The windows are the
// scorer's own: max(8 s, 8 %) for a song under its album, max(3 s, 2 %) for a video.
describe('videoFits', () => {
  it('accepts an album video inside max(8 s, 8 %) and refuses one outside', () => {
    expect(videoFits(207_000, 200_000, 'album')).toBe(true);
    expect(videoFits(216_000, 200_000, 'album')).toBe(true);
    expect(videoFits(217_000, 200_000, 'album')).toBe(false);
    expect(videoFits(60_000, 60_000 + 8_000, 'album')).toBe(true);
    expect(videoFits(60_000, 60_000 + 9_000, 'album')).toBe(false);
  });

  it('accepts a playlist video inside max(3 s, 2 %) and refuses one outside', () => {
    expect(videoFits(204_000, 200_000, 'playlist')).toBe(true);
    expect(videoFits(205_000, 200_000, 'playlist')).toBe(false);
    expect(videoFits(63_000, 60_000, 'playlist')).toBe(true);
    expect(videoFits(64_000, 60_000, 'playlist')).toBe(false);
  });

  it('refuses when either duration is unknown', () => {
    expect(videoFits(null, 200_000, 'album')).toBe(false);
    expect(videoFits(200_000, null, 'playlist')).toBe(false);
  });
});
