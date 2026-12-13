import {
  MusicBrainzClient,
  MAX_RETRIES,
  MIN_START_INTERVAL_MS,
} from './client';
import { SettingsService } from '@/settings/settings.service';
import { ERROR_KEYS } from '@/i18n/error-keys';

const ARTIST_MBID = '5b11f4ce-a62d-471e-81fc-a69a8278c7da';
const RELEASE_MBID = 'b1f9e3a2-6b2c-4d0e-9a51-0c3f2e7d8a11';
const VARIOUS_ARTISTS = '89ad4ac3-39f7-470e-963a-56509c546377';
const CHER = 'bfcc6d75-a6a5-4bc6-8282-47aec8531818';
const AGUILERA = 'b202beb7-99bd-47e7-8b72-195c8d72ebdd';

const BURLESQUE_RELEASE = {
  id: RELEASE_MBID,
  title: 'Burlesque',
  barcode: '886977965429',
  'artist-credit': [
    {
      name: 'Various Artists',
      joinphrase: '',
      artist: { id: VARIOUS_ARTISTS, name: 'Various Artists' },
    },
  ],
  'release-group': { id: 'c3a1f0b4-5d4e-4f6a-8b7c-9d0e1f2a3b4c' },
  media: [
    {
      position: 1,
      format: 'CD',
      'track-count': 3,
      tracks: [
        {
          position: 1,
          title: 'Something’s Got a Hold on Me',
          length: 186000,
          'artist-credit': [
            {
              name: 'Christina Aguilera',
              joinphrase: '',
              artist: { id: AGUILERA, name: 'Christina Aguilera' },
            },
          ],
          recording: {
            id: 'rec-1',
            title: 'Something’s Got a Hold on Me',
            isrcs: ['USRC11001234'],
          },
        },
        {
          position: 2,
          title: 'Welcome to Burlesque',
          length: 160000,
          'artist-credit': [
            {
              name: 'Cher',
              joinphrase: ' feat. ',
              artist: { id: CHER, name: 'Cher' },
            },
            {
              name: 'Christina Aguilera',
              joinphrase: '',
              artist: { id: AGUILERA, name: 'Christina Aguilera' },
            },
          ],
          recording: { id: 'rec-2', title: 'Welcome to Burlesque' },
        },
        {
          position: 3,
          title: 'Instrumental',
          length: 90000,
          recording: { id: 'rec-3', title: 'Instrumental' },
        },
      ],
    },
  ],
};

function settingsStub(
  map: Record<string, string> = {},
): SettingsService & { getMap: jest.Mock } {
  return {
    getMap: jest.fn().mockResolvedValue(map),
  } as unknown as SettingsService & {
    getMap: jest.Mock;
  };
}

function response(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {},
) {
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
// 404 is `not_found`, never an outage. It also pins the release lookup's
// `artist-credits` include and the mapping of track credits and genre `count`:
// without them every track is written with no credit and every genre with 0
// votes, and the files are tagged with the album artist and an arbitrary genre
// with nothing in the log (Spec 128, REQ-12). A playlist's recording searches
// go through the same gate, and their 400 (a query MusicBrainz cannot parse)
// reads as no recordings, an unmatched entry, instead of an outage that would
// mark the whole playlist `catalog_unavailable` (Spec 129, REQ-4).
describe('MusicBrainzClient', () => {
  let fetchMock: jest.Mock;
  let starts: number[];

  beforeEach(() => {
    jest.useFakeTimers({ now: 1_700_000_000_000 });
    starts = [];
    fetchMock = jest.fn().mockImplementation(() => {
      starts.push(Date.now());
      return Promise.resolve(
        response(200, { artists: [], 'release-groups': [] }),
      );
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
        expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(
          MIN_START_INTERVAL_MS,
        );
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
        const page = Array.from(
          { length: offset < 200 ? 100 : 50 },
          (_, i) => ({
            id: `rg-${offset + i}`,
            title: `Album ${offset + i}`,
          }),
        );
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
      expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(
        MIN_START_INTERVAL_MS,
      );
      expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(
        MIN_START_INTERVAL_MS,
      );
    });

    it('spaces a recording search through the same gate and reads its 400 as no recordings', async () => {
      fetchMock
        .mockImplementationOnce(() => {
          starts.push(Date.now());
          return Promise.resolve(response(200, { artists: [] }));
        })
        .mockImplementationOnce(() => {
          starts.push(Date.now());
          return Promise.resolve(response(400, { error: 'Invalid query.' }));
        });
      const client = new MusicBrainzClient(settingsStub());

      const [, recordings] = await settle(
        Promise.all([
          client.searchArtists('queen'),
          client.searchRecordings('Bohemian Rhapsody', 'Queen'),
        ]),
      );

      expect(recordings).toEqual([]);
      expect(starts).toHaveLength(2);
      expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(
        MIN_START_INTERVAL_MS,
      );
      const url = new URL(String((fetchMock.mock.calls[1] as [string])[0]));
      expect(url.pathname).toBe('/ws/2/recording');
      expect(url.searchParams.get('query')).toBe(
        'recording:"Bohemian Rhapsody" AND artist:"Queen"',
      );
      expect(url.searchParams.get('limit')).toBe('100');
    });
  });

  describe('album release-group search', () => {
    it('sends the fielded query with limit 25 and reads a 400 as no groups', async () => {
      fetchMock.mockImplementationOnce(() => {
        starts.push(Date.now());
        return Promise.resolve(response(400, { error: 'Invalid query.' }));
      });
      const client = new MusicBrainzClient(settingsStub());

      const groups = await settle(
        client.searchAlbumReleaseGroups('Neon Airlines', 'LukHash'),
      );

      expect(groups).toEqual([]);
      const url = new URL(String((fetchMock.mock.calls[0] as [string])[0]));
      expect(url.pathname).toBe('/ws/2/release-group');
      expect(url.searchParams.get('query')).toBe(
        'releasegroup:"Neon Airlines" AND artist:"LukHash"',
      );
      expect(url.searchParams.get('limit')).toBe('25');
    });
  });

  // Spec 142, REQ-26
  describe('album release search', () => {
    it('sends the fielded query with limit 25 and maps group, credit and track count', async () => {
      fetchMock.mockImplementationOnce(() => {
        starts.push(Date.now());
        return Promise.resolve(
          response(200, {
            releases: [
              {
                id: RELEASE_MBID,
                title: 'Greatest Hits & More',
                country: 'AU',
                date: '2010-01-01',
                'release-group': { id: VARIOUS_ARTISTS },
                'artist-credit': [
                  {
                    name: 'The Who',
                    joinphrase: ' & ',
                    artist: { id: CHER, name: 'The Who' },
                  },
                  { name: 'Guest', artist: { id: AGUILERA, name: 'Guest' } },
                ],
                media: [{ 'track-count': 20 }, { 'track-count': 15 }],
              },
              { id: ARTIST_MBID, title: 'No group' },
            ],
          }),
        );
      });
      const client = new MusicBrainzClient(settingsStub());

      const hits = await settle(
        client.searchAlbumReleases('Greatest Hits & More', 'The Who'),
      );

      expect(hits).toEqual([
        expect.objectContaining({
          mbid: RELEASE_MBID,
          releaseGroupMbid: VARIOUS_ARTISTS,
          artistMbid: CHER,
          artistName: 'The Who & Guest',
          trackCount: 35,
          country: 'AU',
          date: '2010-01-01',
        }),
      ]);
      const url = new URL(String((fetchMock.mock.calls[0] as [string])[0]));
      expect(url.pathname).toBe('/ws/2/release');
      expect(url.searchParams.get('query')).toBe(
        'release:"Greatest Hits \\& More" AND artist:"The Who"',
      );
      expect(url.searchParams.get('limit')).toBe('25');
    });
  });

  describe('failures', () => {
    it('retries a 503 and then answers catalog_unavailable, never an empty result', async () => {
      fetchMock.mockImplementation(() => {
        starts.push(Date.now());
        return Promise.resolve(response(503, {}, { 'retry-after': '1' }));
      });
      const client = new MusicBrainzClient(settingsStub());

      await expect(settle(client.searchArtists('queen'))).rejects.toMatchObject(
        {
          status: 503,
          response: { i18n: { key: ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE } },
        },
      );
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
      for (let i = 1; i < gaps.length; i++)
        expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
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
          return Promise.resolve(
            response(200, { artists: [], 'release-groups': [] }),
          );
        });
      const client = new MusicBrainzClient(settingsStub());

      const background = client.searchReleaseGroups('queen');
      const search = client.searchArtists('queen');
      await settle(Promise.all([background, search]));

      expect(starts).toHaveLength(3);
      expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(5_000);
      expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(
        MIN_START_INTERVAL_MS,
      );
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

      await expect(settle(client.searchArtists('Queen'))).rejects.toMatchObject(
        {
          status: 503,
          response: { i18n: { key: ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE } },
        },
      );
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

      await expect(
        settle(client.searchReleaseGroups('queen')),
      ).rejects.toMatchObject({
        status: 503,
        response: { i18n: { key: ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE } },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('credits and genre votes', () => {
    it('asks the release lookup for artist credits and maps each track credit with its join phrase', async () => {
      fetchMock.mockResolvedValue(response(200, BURLESQUE_RELEASE));
      const client = new MusicBrainzClient(settingsStub());

      const detail = await settle(client.release(RELEASE_MBID));

      const inc =
        new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('inc') ??
        '';
      expect(inc.split(' ')).toEqual(
        expect.arrayContaining([
          'recordings',
          'release-groups',
          'artist-credits',
        ]),
      );
      // Spec 164, REQ-2 AC-4
      expect(inc.split(' ')).not.toContain('isrcs');
      for (const track of detail.tracks) {
        expect(Object.keys(track)).not.toContain('isrcs');
      }
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(detail.tracks.map((t) => [t.artistCredit, t.artistMbids])).toEqual(
        [
          ['Christina Aguilera', [AGUILERA]],
          ['Cher feat. Christina Aguilera', [CHER, AGUILERA]],
          [null, []],
        ],
      );
    });

    it('keeps MusicBrainz vote counts on release-group and artist genres', async () => {
      fetchMock
        .mockResolvedValueOnce(
          response(200, {
            id: ARTIST_MBID,
            title: 'Burlesque',
            'artist-credit': BURLESQUE_RELEASE['artist-credit'],
            genres: [
              { name: 'soundtrack', count: 5 },
              { name: 'pop', count: 2 },
              { name: ' ', count: 9 },
            ],
          }),
        )
        .mockResolvedValueOnce(
          response(200, {
            id: CHER,
            name: 'Cher',
            genres: [{ name: 'pop', count: 12 }, { name: 'dance-pop' }],
          }),
        );
      const client = new MusicBrainzClient(settingsStub());

      const group = await settle(client.releaseGroup(ARTIST_MBID));
      const artist = await settle(client.artist(CHER));

      expect(group.genres).toEqual([
        { name: 'soundtrack', votes: 5 },
        { name: 'pop', votes: 2 },
      ]);
      expect(group.artistName).toBe('Various Artists');
      expect(artist.genres).toEqual([
        { name: 'pop', votes: 12 },
        { name: 'dance-pop', votes: 0 },
      ]);
    });
  });

  describe('User-Agent', () => {
    it('reads the contact on every request, so a change applies to the next one', async () => {
      const settings = settingsStub({ musicbrainz_contact: '' });
      const client = new MusicBrainzClient(settings);

      await settle(client.searchArtists('queen'));
      settings.getMap.mockResolvedValue({
        musicbrainz_contact: 'admin@example.org',
      });
      await settle(client.searchArtists('queen'));

      const agents = fetchMock.mock.calls.map(
        ([, init]) =>
          (init as { headers: Record<string, string> }).headers['User-Agent'],
      );
      expect(agents[0]).toMatch(
        /^Perceptor\/\S+ \( https:\/\/github\.com\/dientuki\/perceptor \)$/,
      );
      expect(agents[1]).toMatch(/^Perceptor\/\S+ \( admin@example\.org \)$/);
    });

    it('asks for JSON on every call', async () => {
      const client = new MusicBrainzClient(settingsStub());

      await settle(client.searchArtists('queen'));

      expect(
        new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('fmt'),
      ).toBe('json');
    });
  });
});
