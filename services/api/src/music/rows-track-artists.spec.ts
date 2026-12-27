import { creditDirectory } from './credit-names';
import { toMusicTrackArtists } from './rows';

const credit = (name: string) => ({
  name,
  mbid: null,
  source: 'SPOTIFY',
  sourceId: null,
});
const artist = { id: 3, name: 'Seal', genres: [] };
const directory = creditDirectory([{ ...artist, mbid: null }]);

// This suite exists because the page renders whatever this returns: artists shown on an
// album that is not a compilation, or a stale link applied to the wrong position, names
// and links the wrong person with no error anywhere (Spec 154, REQ-10 REQ-11).
describe('toMusicTrackArtists', () => {
  const row = (compilation: boolean, links: unknown[]) =>
    ({
      album: { compilation },
      creditedArtists: [credit('Seal'), credit('Mikey Dread')],
      trackArtists: links,
    }) as never;

  it('lists nothing for a track of a non-compilation', () => {
    expect(
      toMusicTrackArtists(
        row(false, [{ position: 0, name: 'Seal', artist }]),
        directory,
      ),
    ).toEqual([]);
  });

  it('lists every credited artist in order, linked only where a link matches', () => {
    const listed = toMusicTrackArtists(
      row(true, [
        { position: 0, name: 'Seal', artist },
        { position: 1, name: 'Somebody Else', artist },
      ]),
      directory,
    );

    expect(
      listed.map((entry) => [entry.name, entry.artist?.id ?? null]),
    ).toEqual([
      ['Seal', 3],
      ['Mikey Dread', null],
    ]);
  });
});
