import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpException, Logger } from '@nestjs/common';
import { ERROR_KEYS, ErrorKey } from '@/i18n/error-keys';
import { SPOTIFY_EMBED_USER_AGENT, SpotifyEmbedClient } from './client';

// Article IX: the embed request leaves the installation for a third party. A
// cookie, an Authorization header or a Perceptor-identifying User-Agent on it
// would leak who runs Perceptor with no error anywhere, and a page
// Spotify reshaped must fail as playlist_unavailable with a log line naming
// the field, never the page body, or the log fills with HTML
// that hides the one fact needed to fix the parser.

const ID = '37i9dQZF1DXcBWIGoYBM5M';
const FIXTURES = join(__dirname, 'testing', 'fixtures');
const REAL_PAGE = readFileSync(join(FIXTURES, 'playlist-embed.html'), 'utf8');

function htmlResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html' },
  });
}

async function keyOf(
  promise: Promise<unknown>,
): Promise<{ key: string; status: number }> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const http = error as HttpException;
    const response = http.getResponse() as { i18n?: { key: ErrorKey } };
    return { key: response.i18n?.key ?? '', status: http.getStatus() };
  }
  throw new Error('expected a throw');
}

// Spec 129, NFR-1 NFR-2 AC-8 AC-17
describe('SpotifyEmbedClient', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('sends one anonymous GET with a generic User-Agent and no credentials', async () => {
    const fetchFn = jest.fn().mockResolvedValue(htmlResponse(200, REAL_PAGE));
    const client = new SpotifyEmbedClient(fetchFn);

    const playlist = await client.playlist(ID);

    expect(playlist.entries).toHaveLength(3);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://open.spotify.com/embed/playlist/${ID}`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('omit');
    expect(init.body).toBeUndefined();
    const headers = new Headers(init.headers);
    expect(headers.get('cookie')).toBeNull();
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('user-agent')).toBe(SPOTIFY_EMBED_USER_AGENT);
    expect(SPOTIFY_EMBED_USER_AGENT).not.toMatch(/perceptor|github|http/i);
    const names = [...headers.keys()].sort();
    expect(names).toEqual(['accept', 'user-agent']);
  });

  it('refuses a malformed id before any request', async () => {
    const fetchFn = jest.fn();
    const client = new SpotifyEmbedClient(fetchFn);

    const result = await keyOf(client.playlist('../../album/x'));

    expect(result.key).toBe(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('maps an HTTP 404 to playlist_not_found', async () => {
    const client = new SpotifyEmbedClient(
      jest.fn().mockResolvedValue(htmlResponse(404, '')),
    );
    expect(await keyOf(client.playlist(ID))).toEqual({
      key: ERROR_KEYS.MUSIC_PLAYLIST_NOT_FOUND,
      status: 404,
    });
  });

  it('maps the 200 not-found page to playlist_not_found', async () => {
    const page = readFileSync(
      join(FIXTURES, 'playlist-embed-not-found.html'),
      'utf8',
    );
    const client = new SpotifyEmbedClient(
      jest.fn().mockResolvedValue(htmlResponse(200, page)),
    );
    expect((await keyOf(client.playlist(ID))).key).toBe(
      ERROR_KEYS.MUSIC_PLAYLIST_NOT_FOUND,
    );
  });

  it('maps a 5xx to playlist_unavailable', async () => {
    const client = new SpotifyEmbedClient(
      jest.fn().mockResolvedValue(htmlResponse(503, 'busy')),
    );
    expect(await keyOf(client.playlist(ID))).toEqual({
      key: ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
      status: 503,
    });
  });

  it('maps a network failure or timeout to playlist_unavailable', async () => {
    const abort = new DOMException('timed out', 'TimeoutError');
    const client = new SpotifyEmbedClient(jest.fn().mockRejectedValue(abort));
    expect((await keyOf(client.playlist(ID))).key).toBe(
      ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
    );
  });

  it('maps a reshaped page to playlist_unavailable and logs the field, not the HTML', async () => {
    const page = REAL_PAGE.replace('"trackList"', '"tracks"');
    const client = new SpotifyEmbedClient(
      jest.fn().mockResolvedValue(htmlResponse(200, page)),
    );

    expect((await keyOf(client.playlist(ID))).key).toBe(
      ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
    );

    const lines = (warn.mock.calls as unknown[][]).map((call) =>
      String(call[0]),
    );
    expect(lines).toEqual([
      'Spotify embed shape: missing props.pageProps.state.data.entity.trackList',
    ]);
    expect(lines.join('\n')).not.toMatch(/<|Babydoll|__NEXT_DATA__"/);
  });

  it('requests the album and track embed paths with the same anonymous headers and key mapping', async () => {
    const album = readFileSync(
      join(FIXTURES, 'album-embed-neon-airlines.html'),
      'utf8',
    );
    const track = readFileSync(join(FIXTURES, 'track-embed.html'), 'utf8');
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce(htmlResponse(200, album))
      .mockResolvedValueOnce(htmlResponse(200, track))
      .mockResolvedValueOnce(htmlResponse(200, album));
    const client = new SpotifyEmbedClient(fetchFn);

    expect((await client.album(ID)).name).toBe('Neon Airlines');
    expect((await client.track(ID)).title).toBe('Never Gonna Give You Up');
    const urls = fetchFn.mock.calls.map((call) => (call as [string])[0]);
    expect(urls).toEqual([
      `https://open.spotify.com/embed/album/${ID}`,
      `https://open.spotify.com/embed/track/${ID}`,
    ]);

    expect((await keyOf(client.track(ID))).key).toBe(
      ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
    );
  });
});
