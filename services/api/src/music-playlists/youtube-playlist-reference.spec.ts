import { HttpException } from '@nestjs/common';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  isYoutubeHost,
  parseYoutubePlaylistReference,
  requireYoutubePlaylistReference,
} from './youtube-playlist-reference';

// Article IX: an OLAK5uy_ list read as a playlist would acquire a whole album the user only wanted
// registered, and a generated list (mix, Liked videos, Watch later) or a single video read as a
// playlist would import a different set of songs than the link seems to name, or nothing at all.
// Nothing here fails loudly later: the kind is decided from the link alone, so these cases pin it.

const PL = 'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf';
const OLAK = 'OLAK5uy_kAbCdEfGhIjKlMnOpQrStUvWxYz012345';

describe('parseYoutubePlaylistReference', () => {
  // Spec 161, REQ-1
  it.each([
    `https://www.youtube.com/playlist?list=${PL}`,
    `https://youtube.com/playlist?list=${PL}`,
    `https://m.youtube.com/playlist?list=${PL}`,
    `https://music.youtube.com/playlist?list=${PL}`,
    `music.youtube.com/playlist?list=${PL}`,
  ])('reads %s as a playlist', (url) => {
    expect(parseYoutubePlaylistReference(url)).toEqual({
      reference: PL,
      kind: 'PLAYLIST',
    });
  });

  // Spec 161, REQ-1
  it('takes the list of a watch link and ignores the video', () => {
    expect(
      parseYoutubePlaylistReference(
        `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${PL}`,
      ),
    ).toEqual({ reference: PL, kind: 'PLAYLIST' });
    expect(
      parseYoutubePlaylistReference(
        `https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=${PL}&index=3`,
      ),
    ).toEqual({ reference: PL, kind: 'PLAYLIST' });
  });

  // Spec 161, REQ-1
  it('reads an OLAK5uy_ list as an album, on either route', () => {
    expect(
      parseYoutubePlaylistReference(
        `https://music.youtube.com/playlist?list=${OLAK}`,
      ),
    ).toEqual({
      reference: OLAK,
      kind: 'ALBUM',
    });
    expect(
      parseYoutubePlaylistReference(
        `https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=${OLAK}`,
      ),
    ).toEqual({ reference: OLAK, kind: 'ALBUM' });
  });

  // Spec 161, REQ-1
  it('reads a YouTube Music browse/MPREb_ page as an album', () => {
    expect(
      parseYoutubePlaylistReference(
        'https://music.youtube.com/browse/MPREb_AbC123_-xyZ',
      ),
    ).toEqual({ reference: 'MPREb_AbC123_-xyZ', kind: 'ALBUM' });
  });

  // Spec 161, REQ-2
  it.each([
    ['a short link carrying a list', `https://youtu.be/dQw4w9WgXcQ?list=${PL}`],
    [
      'a watch link with a malformed id',
      'https://www.youtube.com/watch?v=short',
    ],
    ['a short link with a malformed id', 'https://youtu.be/not-an-id'],
    ['a watch route with no id', 'https://www.youtube.com/watch'],
    ['a mix', 'https://www.youtube.com/playlist?list=RDCLAK5uy_abcdef'],
    [
      'a mix on a watch link',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ',
    ],
    ['Liked videos', 'https://www.youtube.com/playlist?list=LL'],
    ['Watch later', 'https://www.youtube.com/playlist?list=WL'],
    ['a channel', 'https://www.youtube.com/@somechannel'],
    [
      'a channel id page',
      'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv',
    ],
    ['a search', 'https://www.youtube.com/results?search_query=piano'],
    ['an empty list', 'https://www.youtube.com/playlist?list='],
    [
      'a browse page that is not an album',
      'https://music.youtube.com/browse/UCabcdefghijklmnopqrstuv',
    ],
    [
      'an album page on the wrong host',
      'https://www.youtube.com/browse/MPREb_AbC123',
    ],
  ])('refuses %s', (_name, url) => {
    expect(parseYoutubePlaylistReference(url)).toBeNull();
  });

  // Spec 162, REQ-1
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ&t=30',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?t=5',
  ])('reads %s as a single video', (url) => {
    expect(parseYoutubePlaylistReference(url)).toEqual({
      reference: 'dQw4w9WgXcQ',
      kind: 'VIDEO',
    });
  });

  // Spec 162, REQ-1
  it('keeps a watch link carrying a real list a playlist', () => {
    expect(
      parseYoutubePlaylistReference(
        `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${PL}`,
      ),
    ).toEqual({ reference: PL, kind: 'PLAYLIST' });
  });

  // Spec 161, REQ-2
  it('leaves other hosts alone', () => {
    expect(
      parseYoutubePlaylistReference(`https://open.spotify.com/playlist/${PL}`),
    ).toBeNull();
    expect(
      parseYoutubePlaylistReference(`https://example.com/playlist?list=${PL}`),
    ).toBeNull();
    expect(
      parseYoutubePlaylistReference(`ftp://youtube.com/playlist?list=${PL}`),
    ).toBeNull();
    expect(parseYoutubePlaylistReference('not a link')).toBeNull();
  });
});

describe('isYoutubeHost', () => {
  // Spec 161, REQ-2
  it('names the four YouTube hosts and nothing else', () => {
    expect(isYoutubeHost('https://youtu.be/dQw4w9WgXcQ')).toBe(true);
    expect(isYoutubeHost('https://m.youtube.com/@x')).toBe(true);
    expect(isYoutubeHost('https://open.spotify.com/playlist/x')).toBe(false);
  });
});

describe('requireYoutubePlaylistReference', () => {
  // Spec 162, REQ-1
  it('refuses a single video unless the caller allows it (the /music bar does not)', () => {
    const url = 'https://youtu.be/dQw4w9WgXcQ';
    expect(() => requireYoutubePlaylistReference(url)).toThrow(HttpException);
    expect(
      requireYoutubePlaylistReference(url, { allowVideo: true }).kind,
    ).toBe('VIDEO');
    try {
      requireYoutubePlaylistReference(url);
    } catch (error) {
      const response = (error as HttpException).getResponse() as {
        i18n?: { key: string };
      };
      expect(response.i18n?.key).toBe(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
    }
  });

  // Spec 161, REQ-2
  it('throws playlist_url_invalid for a refused YouTube link', () => {
    try {
      requireYoutubePlaylistReference(
        'https://www.youtube.com/playlist?list=LL',
      );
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
