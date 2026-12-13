import { isMusicReleaseGroup } from './release-group-filter';

// This suite exists because a non-music release group that slips through the
// discography filter fills an artist page with interviews and audiobooks, and
// one that is wrongly dropped makes a live album or a soundtrack vanish from a
// discography — both with no error anywhere (Spec 125, REQ-6 AC-5).
describe('isMusicReleaseGroup', () => {
  it.each([['Spokenword'], ['Interview'], ['Audiobook'], ['Audio drama']])(
    'excludes a group whose secondary types include %s',
    (type) => {
      expect(isMusicReleaseGroup([type])).toBe(false);
    },
  );

  it('excludes a group when a non-music type is combined with a music one', () => {
    expect(isMusicReleaseGroup(['Compilation', 'Interview'])).toBe(false);
    expect(isMusicReleaseGroup(['Live', 'Spokenword'])).toBe(false);
  });

  it.each([
    ['Live'],
    ['Compilation'],
    ['Soundtrack'],
    ['Remix'],
    ['DJ-mix'],
    ['Demo'],
  ])('keeps a group whose only secondary type is %s', (type) => {
    expect(isMusicReleaseGroup([type])).toBe(true);
  });

  it('keeps a group with no secondary type at all', () => {
    expect(isMusicReleaseGroup([])).toBe(true);
  });

  it('keeps a group whose types merely resemble a non-music one', () => {
    expect(isMusicReleaseGroup(['Audio'])).toBe(true);
  });
});
