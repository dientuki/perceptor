import { AppleCoverCandidate, matchAppleCover } from './apple-cover-match';

const album = {
  catalogTitle: 'Discovery',
  artistName: 'Daft Punk',
  trackCount: 14,
};

function result(
  overrides: Partial<AppleCoverCandidate> = {},
): AppleCoverCandidate {
  return {
    title: 'Discovery',
    artistName: 'Daft Punk',
    trackCount: 14,
    coverOriginalUrl: 'https://is1.mzstatic.com/image/a/3000x3000bb.jpg',
    ...overrides,
  };
}

// This suite exists because a wrong Apple match embeds another album's cover
// in every filed track of the album with no error anywhere (Spec 174, REQ-3
// AC-4): a same-titled album by another artist, a deluxe edition with more
// tracks, or an ambiguous pair must all give no match, never a guess.
describe('matchAppleCover', () => {
  it('matches the one collection whose artist, title and track count are equal', () => {
    const found = result();
    expect(matchAppleCover(album, [result({ trackCount: 20 }), found])).toBe(
      found,
    );
  });

  it('gives no match for the same title by a different artist', () => {
    expect(
      matchAppleCover(album, [result({ artistName: 'Justice' })]),
    ).toBeNull();
  });

  it('gives no match for a different title by the same artist', () => {
    expect(matchAppleCover(album, [result({ title: 'Homework' })])).toBeNull();
  });

  it('gives no match for a different track count', () => {
    expect(matchAppleCover(album, [result({ trackCount: 15 })])).toBeNull();
  });

  it('gives no match for two passing collections with different artwork', () => {
    expect(
      matchAppleCover(album, [
        result(),
        result({
          coverOriginalUrl: 'https://is1.mzstatic.com/image/b/3000x3000bb.jpg',
        }),
      ]),
    ).toBeNull();
  });

  it('matches two passing collections that share the same artwork', () => {
    const first = result();
    expect(
      matchAppleCover(album, [
        first,
        result({
          coverOriginalUrl: 'https://is1.mzstatic.com/image/a/100x100bb.jpg',
        }),
      ]),
    ).toBe(first);
  });
});
