import {
  largestSide,
  ownsStagedName,
  pickCover,
  sideOfStagedName,
  smallestSideAtLeast,
  stagedSideName,
} from './cover-pick';

// The failure this defends against is the pick rule drifting back to "the
// first image fetched wins": a small first candidate (a 640 px cover) then
// files every track of the album with a cover smaller than the size the
// administrator asked for, and nothing logs anything. The same silence hides a
// loop that keeps fetching after a candidate already reached N (wasted
// requests against rate-limited catalogs) and a reuse that picks a larger
// staged file than needed, or a smaller one than N.
describe('pickCover', () => {
  const sides: Record<string, number | null> = {
    small: 640,
    large: 1400,
    huge: 3000,
    broken: null,
  };
  const fetched: string[] = [];
  const fetchOne = (name: string) => {
    fetched.push(name);
    const side = sides[name];
    return Promise.resolve(side === null ? null : { side, value: name });
  };

  beforeEach(() => {
    fetched.length = 0;
  });

  it('picks the large candidate when a small one comes first', async () => {
    const picked = await pickCover(['small', 'large'], 1000, fetchOne);

    expect(picked?.value).toBe('large');
  });

  it('stops fetching at the first candidate that reaches N', async () => {
    const picked = await pickCover(['small', 'large', 'huge'], 1000, fetchOne);

    expect(picked?.value).toBe('large');
    expect(fetched).toEqual(['small', 'large']);
  });

  it('keeps the largest fetched when none reaches N', async () => {
    const picked = await pickCover(
      ['small', 'broken', 'large'],
      3000,
      fetchOne,
    );

    expect(picked?.value).toBe('large');
    expect(fetched).toEqual(['small', 'broken', 'large']);
  });

  it('returns null when nothing could be fetched', async () => {
    await expect(pickCover(['broken'], 500, fetchOne)).resolves.toBeNull();
  });
});

describe('staged names', () => {
  it('reuses the smallest staged side that is at least N', () => {
    expect(smallestSideAtLeast([500, 1200, 3000], 600)).toBe(1200);
    expect(smallestSideAtLeast([500, 1200], 500)).toBe(500);
  });

  it('reuses nothing when every staged side is below N', () => {
    expect(smallestSideAtLeast([250, 500], 600)).toBeNull();
    expect(largestSide([250, 500])).toBe(500);
  });

  it("reads the side only from this album's own side-named files", () => {
    expect(sideOfStagedName(42, stagedSideName(42, 1200))).toBe(1200);
    expect(sideOfStagedName(42, '420-1200.jpg')).toBeNull();
    expect(sideOfStagedName(42, '42-upload-1700000000000.png')).toBeNull();
    expect(sideOfStagedName(42, '42-1200.jpg.part')).toBeNull();
  });

  it('owns every file of the album and none of another whose id shares a prefix', () => {
    expect(ownsStagedName(42, '42-upload-1.png')).toBe(true);
    expect(ownsStagedName(42, '42.jpg')).toBe(true);
    expect(ownsStagedName(42, '420-500.jpg')).toBe(false);
  });
});
