import { MusicBrainzClient, MAX_RETRIES, MIN_START_INTERVAL_MS } from './client';
import { SettingsService } from '@/settings/settings.service';
import { ERROR_KEYS } from '@/i18n/error-keys';

const ARTIST_MBID = '5b11f4ce-a62d-471e-81fc-a69a8278c7da';

function settingsStub(map: Record<string, string> = {}): SettingsService & { getMap: jest.Mock } {
  return { getMap: jest.fn().mockResolvedValue(map) } as unknown as SettingsService & {
    getMap: jest.Mock;
  };
}

function response(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: () => Promise.resolve(body),
  };
}

// This suite exists because MusicBrainz answers a client that exceeds one
// request per second with 503s and then blocks its IP, and nothing on our side
// would say so: searches would come back empty and look like "no results", and
// a discography fetch would silently stop registering albums (Spec 125, NFR-1
// NFR-5 AC-13). So it pins four things: every request, from any number of
// concurrent callers, starts more than a second after the previous one; a 503
// pauses the whole gate, so a background fetch stops hammering while a search
// backs off; a run of 503s inside the retry budget still answers, and one
// beyond it surfaces as `catalog_unavailable`, never as an empty list; and a
// 404 is `not_found`, never an outage.
describe('MusicBrainzClient', () => {
  let fetchMock: jest.Mock;
  let starts: number[];

  beforeEach(() => {
    jest.useFakeTimers({ now: 1_700_000_000_000 });
    starts = [];
    fetchMock = jest.fn().mockImplementation(() => {
      starts.push(Date.now());
      return Promise.resolve(response(200, { artists: [], 'release-groups': [] }));
    });
    global.fetch = fetchMock;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  async function settle<T>(promise: Promise<T>): Promise<T> {
    const outcome = promise.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    await jest.advanceTimersByTimeAsync(120_000);
    const result = (await outcome) as { value?: T; error?: unknown };
    if ('error' in result) throw result.error;
    return result.value as T;
  }

  describe('rate gate', () => {
    it('starts concurrent requests from different callers at least a second apart, in arrival order', async () => {
      const client = new MusicBrainzClient(settingsStub());

      await settle(
        Promise.all([
          client.searchArtists('queen'),
          client.searchReleaseGroups('queen'),
          client.artist(ARTIST_MBID),
          client.searchArtists('the black mages'),
        ]),
      );

      expect(MIN_START_INTERVAL_MS).toBeGreaterThan(1_000);
      expect(starts).toHaveLength(4);
      for (let i = 1; i < starts.length; i++) {
        expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(MIN_START_INTERVAL_MS);
      }
      const urls = fetchMock.mock.calls.map(([url]) => String(url));
      expect(urls[0]).toContain('/artist?query=queen');
      expect(urls[1]).toContain('/release-group?query=queen');
      expect(urls[2]).toContain(`/artist/${ARTIST_MBID}`);
      expect(urls[3]).toContain('query=the+black+mages');
    });

    it('spaces every page of a paged browse through the same gate', async () => {
      fetchMock.mockImplementation((url: string) => {
        starts.push(Date.now());
        const offset = Number(new URL(url).searchParams.get('offset'));
        const page = Array.from({ length: offset < 200 ? 100 : 50 }, (_, i) => ({
          id: `rg-${offset + i}`,
          title: `Album ${offset + i}`,
        }));
        return Promise.resolve(
          response(200, {
            'release-group-count': 250,
            'release-group-offset': offset,
            'release-groups': page,
          }),
        );
      });
      const client = new MusicBrainzClient(settingsStub());

      const groups = await settle(client.releaseGroupsOfArtist(ARTIST_MBID));

      expect(groups).toHaveLength(250);
      expect(starts).toHaveLength(3);
      expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(MIN_START_INTERVAL_MS);
      expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(MIN_START_INTERVAL_MS);
    });
  });

  describe('failures', () => {
    it('retries a 503 and then answers catalog_unavailable, never an empty result', async () => {
      fetchMock.mockImplementation(() => {
        starts.push(Date.now());
        return Promise.resolve(response(503, {}, { 'retry-after': '1' }));
      });
      const client = new MusicBrainzClient(settingsStub());

      await expect(settle(client.searchArtists('queen'))).rejects.toMatchObject({
        status: 503,
        response: { i18n: { key: ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE } },
      });
      expect(fetchMock).toHaveBeenCalledTimes(MAX_RETRIES + 1);
    });

    it('answers after four consecutive 503s, backing off exponentially between attempts', async () => {
      let calls = 0;
      fetchMock.mockImplementation(() => {
        starts.push(Date.now());
        calls++;
        return Promise.resolve(
          calls <= 4
            ? response(503)
            : response(200, { artists: [{ id: ARTIST_MBID, name: 'Queen' }] }),
        );
      });
      const client = new MusicBrainzClient(settingsStub());

      const artists = await settle(client.searchArtists('queen'));

      expect(artists.map((a) => a.name)).toEqual(['Queen']);
      expect(fetchMock).toHaveBeenCalledTimes(5);
      const gaps = starts.slice(1).map((start, i) => start - starts[i]);
      expect(gaps[0]).toBeGreaterThanOrEqual(MIN_START_INTERVAL_MS);
      for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
      expect(gaps[3]).toBeGreaterThanOrEqual(8_000);
    });

    it('honours Retry-After and holds every other caller until it has passed', async () => {
      fetchMock
        .mockImplementationOnce(() => {
          starts.push(Date.now());
          return Promise.resolve(response(503, {}, { 'retry-after': '5' }));
        })
        .mockImplementation(() => {
          starts.push(Date.now());
          return Promise.resolve(response(200, { artists: [], 'release-groups': [] }));
        });
      const client = new MusicBrainzClient(settingsStub());

      const background = client.searchReleaseGroups('queen');
      const search = client.searchArtists('queen');
      await settle(Promise.all([background, search]));

      expect(starts).toHaveLength(3);
      expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(5_000);
      expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(MIN_START_INTERVAL_MS);
    });

    it('maps a 404 to not_found without retrying', async () => {
      fetchMock.mockResolvedValue(response(404));
      const client = new MusicBrainzClient(settingsStub());

      await expect(settle(client.artist(ARTIST_MBID))).rejects.toMatchObject({
        status: 404,
        response: { i18n: { key: ERROR_KEYS.MUSIC_NOT_FOUND } },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('maps the 400 MusicBrainz gives a well-formed but invalid mbid on a lookup to not_found', async () => {
      fetchMock.mockResolvedValue(response(400, { error: 'Invalid mbid.' }));
      const client = new MusicBrainzClient(settingsStub());

      await expect(
        settle(client.artist('00000000-0000-0000-0000-000000000000')),
      ).rejects.toMatchObject({
        status: 404,
        response: { i18n: { key: ERROR_KEYS.MUSIC_NOT_FOUND } },
      });
    });

    it('keeps a 400 on a search as catalog_unavailable, never as a missing title', async () => {
      fetchMock.mockResolvedValue(response(400));
      const client = new MusicBrainzClient(settingsStub());

      await expect(settle(client.searchArtists('Queen'))).rejects.toMatchObject({
        status: 503,
        response: { i18n: { key: ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE } },
      });
    });

    it('answers not_found for a malformed mbid before any request', async () => {
      const client = new MusicBrainzClient(settingsStub());

      await expect(settle(client.artist('not-a-uuid'))).rejects.toMatchObject({
        status: 404,
        response: { i18n: { key: ERROR_KEYS.MUSIC_NOT_FOUND } },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ['a 500', () => Promise.resolve(response(500))],
      ['a network failure', () => Promise.reject(new Error('ECONNREFUSED'))],
    ])('maps %s to catalog_unavailable', async (_label, impl) => {
      fetchMock.mockImplementation(impl);
      const client = new MusicBrainzClient(settingsStub());

      await expect(settle(client.searchReleaseGroups('queen'))).rejects.toMatchObject({
        status: 503,
        response: { i18n: { key: ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE } },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('User-Agent', () => {
    it('reads the contact on every request, so a change applies to the next one', async () => {
      const settings = settingsStub({ musicbrainz_contact: '' });
      const client = new MusicBrainzClient(settings);

      await settle(client.searchArtists('queen'));
      settings.getMap.mockResolvedValue({ musicbrainz_contact: 'admin@example.org' });
      await settle(client.searchArtists('queen'));

      const agents = fetchMock.mock.calls.map(
        ([, init]) => (init as { headers: Record<string, string> }).headers['User-Agent'],
      );
      expect(agents[0]).toMatch(/^Perceptor\/\S+ \( https:\/\/github\.com\/dientuki\/perceptor \)$/);
      expect(agents[1]).toMatch(/^Perceptor\/\S+ \( admin@example\.org \)$/);
    });

    it('asks for JSON on every call', async () => {
      const client = new MusicBrainzClient(settingsStub());

      await settle(client.searchArtists('queen'));

      expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('fmt')).toBe('json');
    });
  });
});
