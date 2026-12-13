import { cleanChannelEntry } from './youtube-entry-cleanup';

// This suite carries the measured cases of the entry cleanup. A bad cleanup does not fail loudly: the
// entry only reads playlist_no_match on its row, so a channel written "ArtistVEVO" or a title
// "Artist - Song (Official Video)" quietly stops matching its own recording.
describe('cleanChannelEntry', () => {
  it('drops the VEVO suffix from the channel', () => {
    expect(
      cleanChannelEntry({ title: 'Song', artistLine: 'AdeleVEVO' }),
    ).toEqual({
      title: 'Song',
      artistLine: 'Adele',
    });
  });

  it('drops the " - Topic" suffix from the channel', () => {
    expect(
      cleanChannelEntry({ title: 'Song', artistLine: 'Soda Stereo - Topic' }),
    ).toEqual({ title: 'Song', artistLine: 'Soda Stereo' });
  });

  it('drops an "Artist - " prefix that names the channel', () => {
    expect(
      cleanChannelEntry({ title: 'Adele - Hello', artistLine: 'AdeleVEVO' }),
    ).toEqual({ title: 'Hello', artistLine: 'Adele' });
  });

  it('keeps a prefix that does not name the channel', () => {
    expect(
      cleanChannelEntry({
        title: 'Live - Lightning Crashes',
        artistLine: 'Chan',
      }),
    ).toEqual({ title: 'Live - Lightning Crashes', artistLine: 'Chan' });
  });

  it.each([
    ['Song (Official Video)', 'Song'],
    ['Song [Official Audio]', 'Song'],
    ['Song (Official Music Video)', 'Song'],
    ['Song (Lyric Video)', 'Song'],
    ['Song (Visualizer)', 'Song'],
    ['Song (Live at Wembley)', 'Song (Live at Wembley)'],
  ])('cleans the suffix of "%s"', (title, expected) => {
    expect(cleanChannelEntry({ title, artistLine: 'X' }).title).toBe(expected);
  });
});
