import { SettingsService } from '@/settings/settings.service';
import { MIN_START_INTERVAL_MS, TheAudioDbClient } from './client';

const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const LOGO = 'https://r2.theaudiodb.com/images/media/artist/logo/abc.png';
const THUMB = 'https://r2.theaudiodb.com/images/media/artist/thumb/abc.jpg';

class GatedClient extends TheAudioDbClient {
  readonly slept: number[] = [];

  constructor(
    settings: Record<string, string> = { theaudiodb_api_key: '123' },
  ) {
    super({
      getMap: () => Promise.resolve(settings),
    } as unknown as SettingsService);
  }

  protected override sleep(ms: number): Promise<void> {
    this.slept.push(ms);
    jest.setSystemTime(Date.now() + ms);
    return Promise.resolve();
  }
}

function response(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// This suite exists because every way TheAudioDB answers has to land in the
// right one of three outcomes, and a wrong one fails with no error anywhere:
// a "no entry" read as a failure retries the artist forever, a 401 or
// timeout read as "no entry" stamps the artist as looked up and leaves it on
// the placeholder for at least 30 days, an empty-string field stored as a URL
// renders an empty image in `web`, and a URL on a host `web` does not allow
// throws at render. It also pins the free key's limit: two lookups starting
// less than 2 s apart get the IP throttled, which again reads as nothing more
// than missing artwork. Since spec 133 the key is the `theaudiodb_api_key`
// Setting: a client still using a constant ignores the administrator's own
// key, and an emptied Setting that still called TheAudioDB would fail every
// lookup as a rejected key instead of answering "no entry".
// Spec 130, NFR-2 NFR-3 NFR-5; Spec 133, REQ-9
describe('TheAudioDbClient', () => {
  let fetchMock: jest.Mock;
  let starts: number[];

  beforeEach(() => {
    jest.useFakeTimers({ now: 1_700_000_000_000 });
    starts = [];
    fetchMock = jest.fn().mockImplementation(() => {
      starts.push(Date.now());
      return Promise.resolve(response(200, { artists: null }));
    });
    global.fetch = fetchMock;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('asks artist-mb.php with the seeded free key and the MBID', async () => {
    await new GatedClient().artist(MBID);

    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.origin).toBe('https://www.theaudiodb.com');
    expect(url.pathname).toBe('/api/v1/json/123/artist-mb.php');
    expect(url.searchParams.get('i')).toBe(MBID);
  });

  it("puts the Setting's key in the path", async () => {
    await new GatedClient({ theaudiodb_api_key: ' fake-own-key-42 ' }).artist(
      MBID,
    );

    const [[requested]] = fetchMock.mock.calls as [string][];
    const url = new URL(requested);
    expect(url.pathname).toBe('/api/v1/json/fake-own-key-42/artist-mb.php');
  });

  it.each([
    ['empty', { theaudiodb_api_key: '' }],
    ['whitespace', { theaudiodb_api_key: '  ' }],
    ['absent', {}],
  ])(
    'answers none without any request when the key is %s',
    async (_label, settings) => {
      await expect(new GatedClient(settings).artist(MBID)).resolves.toEqual({
        kind: 'none',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('never puts the key in a failed reason, even when the fetch error echoes the URL', async () => {
    const key = 'fake-own-key-0123456789';
    fetchMock.mockImplementation((url: string) =>
      Promise.reject(new TypeError(`fetch failed for ${url}`)),
    );

    const outcome = await new GatedClient({ theaudiodb_api_key: key }).artist(
      MBID,
    );

    expect(outcome.kind).toBe('failed');
    expect(JSON.stringify(outcome)).not.toContain(key);
  });

  it('reads `artists: null` as no entry', async () => {
    await expect(new GatedClient().artist(MBID)).resolves.toEqual({
      kind: 'none',
    });
  });

  it('returns both images when the entry has them', async () => {
    fetchMock.mockResolvedValue(
      response(200, {
        artists: [{ strArtistLogo: LOGO, strArtistThumb: THUMB }],
      }),
    );

    await expect(new GatedClient().artist(MBID)).resolves.toEqual({
      kind: 'found',
      logo: LOGO,
      thumb: THUMB,
    });
  });

  it('treats an empty-string or null field as absent', async () => {
    fetchMock.mockResolvedValue(
      response(200, {
        artists: [{ strArtistLogo: '', strArtistThumb: THUMB }],
      }),
    );
    await expect(new GatedClient().artist(MBID)).resolves.toEqual({
      kind: 'found',
      logo: null,
      thumb: THUMB,
    });

    fetchMock.mockResolvedValue(
      response(200, { artists: [{ strArtistLogo: null, strArtistThumb: '' }] }),
    );
    await expect(new GatedClient().artist(MBID)).resolves.toEqual({
      kind: 'none',
    });
  });

  it('drops a URL that is not https on the allowed image host', async () => {
    fetchMock.mockResolvedValue(
      response(200, {
        artists: [
          {
            strArtistLogo:
              'https://www.theaudiodb.com/images/media/artist/logo/abc.png',
            strArtistThumb:
              'http://r2.theaudiodb.com/images/media/artist/thumb/abc.jpg',
          },
        ],
      }),
    );

    await expect(new GatedClient().artist(MBID)).resolves.toEqual({
      kind: 'none',
    });
  });

  it.each([
    [401, true],
    [403, true],
    [429, false],
    [500, false],
  ])(
    'fails on HTTP %i, flagging a rejected key: %s',
    async (status, keyRejected) => {
      fetchMock.mockResolvedValue(response(status, { Message: 'nope' }));

      const outcome = await new GatedClient().artist(MBID);

      expect(outcome).toEqual({
        kind: 'failed',
        reason: expect.stringContaining(`HTTP ${status}`),
        keyRejected,
      });
    },
  );

  it('fails on a timeout', async () => {
    fetchMock.mockRejectedValue(
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
    );

    await expect(new GatedClient().artist(MBID)).resolves.toEqual({
      kind: 'failed',
      reason: expect.stringContaining('TimeoutError'),
      keyRejected: false,
    });
  });

  it.each([
    ['an unreadable body', '<html>oops</html>'],
    ['a body with no `artists` key', { Message: 'Not found' }],
  ])('fails on %s', async (_label, body) => {
    fetchMock.mockResolvedValue(response(200, body));

    await expect(new GatedClient().artist(MBID)).resolves.toMatchObject({
      kind: 'failed',
    });
  });

  it('starts two lookups at least the minimum interval apart, in arrival order', async () => {
    const client = new GatedClient();

    await Promise.all([
      client.artist(MBID),
      client.artist('second-mbid'),
      client.artist('third-mbid'),
    ]);

    expect(MIN_START_INTERVAL_MS).toBeGreaterThanOrEqual(2_000);
    expect(starts).toHaveLength(3);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(
        MIN_START_INTERVAL_MS,
      );
    }
    expect(client.slept.length).toBeGreaterThan(0);
    const asked = fetchMock.mock.calls.map(([url]) =>
      new URL(String(url)).searchParams.get('i'),
    );
    expect(asked).toEqual([MBID, 'second-mbid', 'third-mbid']);
  });

  it('does not wait before a lookup once the interval has passed', async () => {
    const client = new GatedClient();
    await client.artist(MBID);
    jest.setSystemTime(Date.now() + MIN_START_INTERVAL_MS);

    await client.artist(MBID);

    expect(client.slept).toEqual([]);
  });
});
