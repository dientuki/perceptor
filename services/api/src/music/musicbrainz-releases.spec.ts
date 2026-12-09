import { releaseSearchTitle } from './musicbrainz-releases';

// This suite exists because the searched title is all MusicBrainz's release search sees: a
// leftover artist prefix, bracket or leading "The" returns no release, the album stays without
// MusicBrainz data and the only trace is the usual "no single release matches" line
// (Spec 142, REQ-27).
describe('releaseSearchTitle', () => {
  it.each([
    [
      'The Who- The Greatest Hits & More [International Version (Edited)]',
      'Greatest Hits & More',
    ],
    ['Roots [Deluxe (2010 (Remaster)) Box] Live', 'Roots Live'],
    ['The Roots', 'Roots'],
    ['Theatre of Pain', 'Theatre of Pain'],
    ['(What)', '(What)'],
  ])('searches %s as %s', (title, searched) => {
    expect(releaseSearchTitle(title, 'The Who')).toBe(searched);
  });
});
