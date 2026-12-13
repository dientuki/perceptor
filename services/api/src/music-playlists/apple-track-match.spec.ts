import { CatalogSong } from '@/music/catalog/types';
import { chooseAppleSong, matchAppleTrack } from './apple-track-match';

// This suite exists because a wrong Apple song is stored as the installation-wide match of a
// Spotify track: another artist's namesake, a live take or an edit is then downloaded for every
// user, and the entry reads "matched" with no error anywhere.

// Spec 142, REQ-12
const ENTRY = {
  title: 'Mistache',
  artistLine: 'Andrew Hulshult',
  durationMs: 200_000,
};

function song(over: Partial<CatalogSong> = {}): CatalogSong {
  return {
    collectionId: '500',
    sourceTrackId: '1',
    title: 'Mistache',
    collectionTitle: 'Rise of the Triad (Original Game Soundtrack)',
    artistName: 'Andrew Hulshult',
    artistSourceId: '55',
    discNumber: 1,
    position: 1,
    durationMs: 201_000,
    ...over,
  };
}

describe('chooseAppleSong', () => {
  it('picks the song of the same artist inside the duration window', () => {
    expect(chooseAppleSong(ENTRY, [song()])?.collectionId).toBe('500');
  });

  it.each([
    ['another artist', { artistName: 'Someone Else' }],
    ['a duration out of the window', { durationMs: 230_000 }],
    ['a live take', { title: 'Mistache (Live)' }],
    ['another title', { title: 'Taskforce' }],
  ])('rejects %s', (_, over) => {
    expect(chooseAppleSong(ENTRY, [song(over)])).toBeNull();
  });

  it('prefers the plain album over a compilation, a single and a deluxe edition', () => {
    const chosen = chooseAppleSong(ENTRY, [
      song({ collectionId: '1', compilation: true }),
      song({ collectionId: '2', collectionTitle: 'Mistache - Single' }),
      song({
        collectionId: '3',
        collectionTitle: 'Rise of the Triad (Deluxe Edition)',
      }),
      song({ collectionId: '900' }),
    ]);

    expect(chosen?.collectionId).toBe('900');
  });
});

describe('matchAppleTrack', () => {
  const track = (
    sourceTrackId: string | null,
    title: string,
    durationMs = 200_000,
  ) => ({
    sourceTrackId,
    title,
    durationMs,
  });

  it('takes the Apple track id over an equal title', () => {
    const tracks = [track('2', 'Mistache'), track('1', 'Renamed')];

    expect(matchAppleTrack(ENTRY, song(), tracks)?.title).toBe('Renamed');
  });

  it('falls back to the same title inside the window, and never to another version', () => {
    expect(
      matchAppleTrack(ENTRY, song(), [track(null, 'mistache')]),
    ).not.toBeNull();
    expect(
      matchAppleTrack(ENTRY, song(), [track(null, 'Mistache', 260_000)]),
    ).toBeNull();
    expect(
      matchAppleTrack(ENTRY, song(), [track(null, 'Mistache (Live)')]),
    ).toBeNull();
  });
});
