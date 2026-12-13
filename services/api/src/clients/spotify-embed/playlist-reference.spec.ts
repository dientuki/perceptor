import { HttpException } from '@nestjs/common';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  parsePlaylistReference,
  parseSpotifyReference,
  requirePlaylistReference,
} from './playlist-reference';

// Article IX: a pasted album, artist or track link read as a playlist id would
// fetch an embed page for the wrong kind of entity, or a locale segment or
// query parameter read as part of the id would fetch nothing at all, and the
// user would see an unrelated import or a generic failure with no hint that
// the link was the problem. These cases pin every accepted form and the refusals.

const ID = '37i9dQZF1DX4sWSpwq3LiO';

// Spec 129, REQ-1 AC-5
describe('parsePlaylistReference', () => {
  it('accepts the plain playlist URL', () => {
    expect(
      parsePlaylistReference(`https://open.spotify.com/playlist/${ID}`),
    ).toBe(ID);
  });

  it('ignores a ?si= query string and a fragment', () => {
    expect(
      parsePlaylistReference(
        `https://open.spotify.com/playlist/${ID}?si=abc123#x`,
      ),
    ).toBe(ID);
  });

  it('accepts an intl-<locale> path segment', () => {
    expect(
      parsePlaylistReference(
        `https://open.spotify.com/intl-es/playlist/${ID}?si=a`,
      ),
    ).toBe(ID);
    expect(
      parsePlaylistReference(
        `https://open.spotify.com/intl-pt-BR/playlist/${ID}`,
      ),
    ).toBe(ID);
  });

  it('accepts a trailing slash and surrounding whitespace', () => {
    expect(
      parsePlaylistReference(`  https://open.spotify.com/playlist/${ID}/\n`),
    ).toBe(ID);
  });

  it('accepts the spotify:playlist: URI', () => {
    expect(parsePlaylistReference(`spotify:playlist:${ID}`)).toBe(ID);
  });

  it.each(['album', 'artist', 'track', 'show', 'episode'])(
    'refuses a %s link and URI',
    (kind) => {
      expect(
        parsePlaylistReference(`https://open.spotify.com/${kind}/${ID}`),
      ).toBeNull();
      expect(parsePlaylistReference(`spotify:${kind}:${ID}`)).toBeNull();
    },
  );

  it('refuses an id that is not 22 base-62 characters', () => {
    expect(
      parsePlaylistReference(`https://open.spotify.com/playlist/${ID}X`),
    ).toBeNull();
    expect(
      parsePlaylistReference(
        `https://open.spotify.com/playlist/${ID.slice(1)}`,
      ),
    ).toBeNull();
    expect(
      parsePlaylistReference(`spotify:playlist:${ID.slice(0, 21)}-`),
    ).toBeNull();
  });

  it('refuses another host, a look-alike host and plain http', () => {
    expect(
      parsePlaylistReference(
        `https://open.spotify.com.evil.test/playlist/${ID}`,
      ),
    ).toBeNull();
    expect(
      parsePlaylistReference(`https://spotify.com/playlist/${ID}`),
    ).toBeNull();
    expect(
      parsePlaylistReference(`http://open.spotify.com/playlist/${ID}`),
    ).toBeNull();
  });

  it('refuses a nested path that only ends in a playlist id', () => {
    expect(
      parsePlaylistReference(`https://open.spotify.com/embed/playlist/${ID}`),
    ).toBeNull();
    expect(
      parsePlaylistReference(`https://open.spotify.com/user/x/playlist/${ID}`),
    ).toBeNull();
  });

  it('refuses text that is not a reference', () => {
    expect(parsePlaylistReference('')).toBeNull();
    expect(parsePlaylistReference(ID)).toBeNull();
    expect(parsePlaylistReference('peaceful piano')).toBeNull();
  });
});

describe('requirePlaylistReference', () => {
  it('throws playlist_url_invalid for an album link', () => {
    try {
      requirePlaylistReference(`https://open.spotify.com/album/${ID}`);
      throw new Error('expected a throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const response = (error as HttpException).getResponse() as {
        i18n?: { key: string };
      };
      expect((error as HttpException).getStatus()).toBe(400);
      expect(response.i18n?.key).toBe(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
    }
  });
});

const ALBUM_ID = '1XsTzL5v2XMwF8eOZeZrZA';
const TRACK_ID = '4uLU6hMCjMI75M1A2tKUQC';

// Spec 129, REQ-1 AC-5 AC-24
describe('parseSpotifyReference', () => {
  it.each([
    [`https://open.spotify.com/playlist/${ID}`, 'playlist', ID],
    [`https://open.spotify.com/album/${ALBUM_ID}?si=x`, 'album', ALBUM_ID],
    [`https://open.spotify.com/intl-es/track/${TRACK_ID}`, 'track', TRACK_ID],
    [
      `https://open.spotify.com/intl-pt-BR/album/${ALBUM_ID}/`,
      'album',
      ALBUM_ID,
    ],
    [`spotify:album:${ALBUM_ID}`, 'album', ALBUM_ID],
    [`spotify:track:${TRACK_ID}`, 'track', TRACK_ID],
    [`spotify:playlist:${ID}`, 'playlist', ID],
  ])('accepts %s', (input, kind, id) => {
    expect(parseSpotifyReference(input)).toEqual({ kind, id });
  });

  it.each([
    `https://open.spotify.com/artist/${ALBUM_ID}`,
    `spotify:artist:${ALBUM_ID}`,
    `https://open.spotify.com/show/${ALBUM_ID}`,
    `https://open.spotify.com/episode/${ALBUM_ID}`,
    `http://open.spotify.com/album/${ALBUM_ID}`,
    `https://example.com/album/${ALBUM_ID}`,
    `https://open.spotify.com/album/${ALBUM_ID}x`,
    `https://open.spotify.com/album/short`,
  ])('refuses %s', (input) => {
    expect(parseSpotifyReference(input)).toBeNull();
  });

  it('keeps the playlist-only parser refusing album and track links', () => {
    expect(
      parsePlaylistReference(`https://open.spotify.com/album/${ALBUM_ID}`),
    ).toBeNull();
    expect(parsePlaylistReference(`spotify:track:${TRACK_ID}`)).toBeNull();
  });
});
