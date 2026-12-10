import { EXHAUSTED, isActive, nextHold } from './music-youtube-hold';

// The wait after a YouTube refusal has no user watching it (Spec 149, REQ-4): an index off by one
// skips the one-minute wait or never reaches the manual hold, so the installation keeps hitting
// YouTube for ever, and a wait that still reads active after its end keeps every track QUEUED with
// nothing in any log.
describe('music YouTube hold', () => {
  const now = new Date(1_000_000);

  it('waits 60, 120 and then 240 seconds, counting each block', () => {
    expect([0, 1, 2].map((count) => nextHold(count, now))).toEqual([
      { until: 1_060_000, count: 1 },
      { until: 1_120_000, count: 2 },
      { until: 1_240_000, count: 3 },
    ]);
  });

  it('is exhausted on the block that follows the third wait', () => {
    expect(nextHold(3, now)).toBe(EXHAUSTED);
  });

  it('is active only strictly before its end', () => {
    expect(isActive({ until: 1_000_001 }, now)).toBe(true);
    expect(isActive({ until: 1_000_000 }, now)).toBe(false);
    expect(isActive({ until: 999_999 }, now)).toBe(false);
    expect(isActive(null, now)).toBe(false);
  });
});
