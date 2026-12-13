import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapReleaseGroup } from '@/clients/musicbrainz/mappers';
import type {
  MbRawReleaseGroup,
  MbReleaseGroup,
} from '@/clients/musicbrainz/types';
import { chooseAlbumReleaseGroup } from './recording-match';

// Article IX: an album link downloads every track of the release group this
// function picks, so a wrong pick queues a whole other album with no error
// anywhere. A namesake artist, a deluxe edition standing in for the plain
// album (or the reverse) and a compilation outranking the original all look
// like a match by title alone. These cases run on recorded MusicBrainz answers
// for the two example albums plus hand-built neighbours, and each guard has to
// fail its own case when removed.

const DIR = join(__dirname, 'testing', 'album-release-groups');

function recorded(file: string): MbReleaseGroup[] {
  const body = JSON.parse(readFileSync(join(DIR, file), 'utf8')) as {
    'release-groups': MbRawReleaseGroup[];
  };
  return body['release-groups'].map(mapReleaseGroup);
}

function group(overrides: Partial<MbReleaseGroup>): MbReleaseGroup {
  return {
    mbid: '00000000-0000-0000-0000-000000000001',
    title: 'Neon Airlines',
    primaryType: 'Album',
    secondaryTypes: [],
    firstReleaseDate: '2026-11-06',
    year: 2026,
    artistMbid: null,
    artistName: 'LukHash',
    genres: [],
    ...overrides,
  };
}

// Spec 129, REQ-15 AC-19
describe('chooseAlbumReleaseGroup', () => {
  it('picks Neon Airlines from its recorded answer', () => {
    const chosen = chooseAlbumReleaseGroup(
      { name: 'Neon Airlines', artistLine: 'LukHash' },
      recorded('neon-airlines.json'),
    );
    expect(chosen?.mbid).toBe('7c6758d3-b3f2-4c2f-a0cb-1449902b4bbb');
  });

  it('picks the S&M live album over the S&M Sampler EPs', () => {
    const chosen = chooseAlbumReleaseGroup(
      { name: 'S&M', artistLine: 'Metallica' },
      recorded('s-and-m.json'),
    );
    expect(chosen?.mbid).toBe('49371adc-871d-38f6-bb60-fd9e5af6795f');
  });

  it('picks Follow the Cipher although Spotify writes the artist with a capital T', () => {
    const chosen = chooseAlbumReleaseGroup(
      { name: 'Follow the Cipher', artistLine: 'Follow The Cipher' },
      recorded('follow-the-cipher.json'),
    );
    expect(chosen?.mbid).toBe('9f6e8ec7-2dda-43da-bf5d-1771bb8fd4d8');
  });

  it('does not choose a deluxe group for a plain Spotify album', () => {
    const deluxe = group({ title: 'Neon Airlines (Deluxe Edition)' });
    expect(
      chooseAlbumReleaseGroup(
        { name: 'Neon Airlines', artistLine: 'LukHash' },
        [deluxe],
      ),
    ).toBeNull();
  });

  it('does not choose a plain group for a deluxe Spotify album', () => {
    expect(
      chooseAlbumReleaseGroup(
        { name: 'Neon Airlines (Deluxe)', artistLine: 'LukHash' },
        [group({})],
      ),
    ).toBeNull();
  });

  it('refuses a namesake album by another artist', () => {
    expect(
      chooseAlbumReleaseGroup(
        { name: 'Neon Airlines', artistLine: 'LukHash' },
        [group({ artistName: 'Someone Else' })],
      ),
    ).toBeNull();
  });

  it('answers null when nothing qualifies', () => {
    expect(
      chooseAlbumReleaseGroup(
        { name: 'Neon Airlines', artistLine: 'LukHash' },
        [group({ title: 'Completely Different' }), group({ title: 'Other' })],
      ),
    ).toBeNull();
    expect(
      chooseAlbumReleaseGroup(
        { name: 'Neon Airlines', artistLine: 'LukHash' },
        [],
      ),
    ).toBeNull();
  });

  it('prefers a plain album over an EP, a live album or a compilation, then the earliest', () => {
    const query = { name: 'Neon Airlines', artistLine: 'LukHash' };
    const later = group({ mbid: 'b', firstReleaseDate: '2027-01-01' });
    const earlier = group({ mbid: 'a', firstReleaseDate: '2026-11-06' });
    const ep = group({
      mbid: 'e',
      primaryType: 'EP',
      firstReleaseDate: '2000',
    });
    const compilation = group({
      mbid: 'c',
      secondaryTypes: ['Compilation'],
      firstReleaseDate: '1999',
    });
    expect(
      chooseAlbumReleaseGroup(query, [compilation, ep, later, earlier])?.mbid,
    ).toBe('a');
    expect(chooseAlbumReleaseGroup(query, [compilation, ep])?.mbid).toBe('e');
  });

  it('takes the first credited artist of a multi-artist Spotify line', () => {
    expect(
      chooseAlbumReleaseGroup(
        { name: 'Neon Airlines', artistLine: 'LukHash, Guest' },
        [group({})],
      )?.mbid,
    ).toBe('00000000-0000-0000-0000-000000000001');
  });
});
