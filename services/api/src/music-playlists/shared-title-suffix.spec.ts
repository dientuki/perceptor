import { stripSharedTitleSuffix } from './shared-title-suffix';

describe('stripSharedTitleSuffix', () => {
  it('drops a soundtrack tail every track repeats, even a shortened one', () => {
    expect(
      stripSharedTitleSuffix([
        "Something's Got A Hold On Me - Burlesque Original Motion Picture Soundtrack",
        'Express - Burlesque Original Motion Picture Soundtrack',
        'Show Me How You Burlesque - Original Motion Picture Soundtrack',
      ]),
    ).toEqual([
      "Something's Got A Hold On Me",
      'Express',
      'Show Me How You Burlesque',
    ]);
  });

  it('cuts only the last separated part', () => {
    expect(
      stripSharedTitleSuffix([
        'Part One - Intro - From "Film"',
        'Closing - From "Film"',
      ]),
    ).toEqual(['Part One - Intro', 'Closing']);
  });

  it('keeps every title when one track has no separated tail', () => {
    const titles = ['Express - Burlesque Soundtrack', 'Bound To You'];
    expect(stripSharedTitleSuffix(titles)).toBe(titles);
  });

  it('keeps every title when the tails share no ending', () => {
    const titles = ['One - 2011 Remaster', 'Two - Single Version Edit'];
    expect(stripSharedTitleSuffix(titles)).toBe(titles);
  });

  it('keeps a shared tail that names a version', () => {
    const titles = ['One - Live at Wembley', 'Two - Live at Wembley'];
    expect(stripSharedTitleSuffix(titles)).toBe(titles);
  });

  it('keeps a single track untouched', () => {
    const titles = ['Express - Burlesque Original Motion Picture Soundtrack'];
    expect(stripSharedTitleSuffix(titles)).toBe(titles);
  });
});
