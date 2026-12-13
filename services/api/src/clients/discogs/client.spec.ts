import { Logger } from '@nestjs/common';
import { SettingsService } from '@/settings/settings.service';
import { DiscogsClient } from './client';

const TOKEN = 'SuperSecretDiscogsToken';

// This suite exists because the failures here raise nothing: a token leaked into
// a log line, a call made with no token, a 429 that does not pause the gate, or
// a master id sent to /releases (another, unrelated record) all look like a
// working catalog (Spec 140, REQ-8 NFR-1 NFR-6).
describe('DiscogsClient', () => {
  const fetchMock = jest.fn();
  const originalFetch = global.fetch;
  let logged: string[];
  let settings: Record<string, string>;
  let client: DiscogsClient;

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

  const MASTER = {
    id: 100,
    title: 'Record',
    year: 1991,
    main_release: 555,
    artists: [{ id: 7, name: 'Band (2)' }],
    genres: ['Rock'],
    styles: ['Grunge'],
    images: [
      {
        uri: 'https://i.discogs.com/big.jpg',
        uri150: 'https://i.discogs.com/small.jpg',
      },
    ],
    tracklist: [
      { position: 'A1', type_: 'track', title: 'One', duration: '3:00' },
    ],
  };
  const RELEASE = {
    id: 555,
    title: 'Record',
    released: '1991-09-24',
    formats: [{ name: 'Vinyl', descriptions: ['LP', 'Album', 'Compilation'] }],
    identifiers: [{ type: 'Barcode', value: '7 2064-24425-2 4' }],
  };

  beforeEach(() => {
    global.fetch = fetchMock;
    fetchMock.mockReset();
    logged = [];
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((message: unknown) => {
          logged.push(String(message));
        });
    }
    settings = { discogs_token: TOKEN };
    client = new DiscogsClient({
      getMap: () => Promise.resolve(settings),
    } as unknown as SettingsService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('sends the token in the header only, and never logs it', async () => {
    fetchMock.mockRejectedValueOnce(
      new TypeError(`bad header "Discogs token=${TOKEN}"`),
    );
    await expect(client.searchArtists('x')).rejects.toMatchObject({
      reason: 'unavailable',
    });
    fetchMock.mockResolvedValueOnce(json({}, 500));
    await expect(client.searchArtists('x')).rejects.toMatchObject({
      reason: 'unavailable',
    });

    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      { headers: Record<string, string> },
    ];
    expect(url).not.toContain(TOKEN);
    expect(init.headers.Authorization).toBe(`Discogs token=${TOKEN}`);
    expect(init.headers['User-Agent']).toMatch(/^Perceptor\//);
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join('\n')).not.toContain(TOKEN);
  });

  it('maps a 401 to unauthorized', async () => {
    fetchMock.mockResolvedValue(json({}, 401));

    await expect(client.album('master:100')).rejects.toMatchObject({
      reason: 'unauthorized',
    });
  });

  it('makes no call with no token', async () => {
    settings = { discogs_token: '  ' };

    await expect(client.searchAlbums('x')).rejects.toMatchObject({
      reason: 'unauthorized',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pauses its gate on a 429', async () => {
    const pause = jest.spyOn(client.gate, 'pause');
    fetchMock
      .mockResolvedValueOnce(
        new Response('', { status: 429, headers: { 'retry-after': '0' } }),
      )
      .mockResolvedValueOnce(json({ results: [] }));

    await expect(client.searchArtists('x')).resolves.toEqual([]);
    expect(pause).toHaveBeenCalledWith(0);
  });

  it('reads a master with its main release and keeps the master: id', async () => {
    fetchMock
      .mockResolvedValueOnce(json(MASTER))
      .mockResolvedValueOnce(json(RELEASE));

    const album = await client.album('master:100');

    expect(
      fetchMock.mock.calls.map(([url]) => new URL(url as string).pathname),
    ).toEqual(['/masters/100', '/releases/555']);
    expect(album).toMatchObject({
      sourceId: 'master:100',
      artistSourceId: '7',
      artistName: 'Band',
      primaryType: 'Album',
      secondaryTypes: ['Compilation'],
      firstReleaseDate: '1991-09-24',
      barcode: '720642442524',
      coverUrl: 'https://i.discogs.com/small.jpg',
      coverOriginalUrl: 'https://i.discogs.com/big.jpg',
    });
    expect(album.genres.map((g) => [g.name, g.votes])).toEqual([
      ['Rock', 2],
      ['Grunge', 1],
    ]);
    expect(album.tracks).toMatchObject([
      { position: 1, title: 'One', artistCredit: 'Band' },
    ]);
  });

  it('reads a release: id from /releases with a single call', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        ...RELEASE,
        artists: MASTER.artists,
        tracklist: MASTER.tracklist,
      }),
    );

    const album = await client.album('release:555');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(album.sourceId).toBe('release:555');
  });

  it('refuses an id with no kind prefix without calling out', async () => {
    await expect(client.album('100')).rejects.toMatchObject({
      reason: 'not_found',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps only the main-artist rows of a discography, with prefixed ids', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        pagination: { pages: 1 },
        releases: [
          {
            id: 1,
            type: 'master',
            role: 'Main',
            artist: 'Band (2)',
            title: 'A',
            year: 1990,
          },
          {
            id: 2,
            type: 'release',
            role: 'Main',
            artist: 'Band (2)',
            title: 'B',
            format: 'CD, Single',
          },
          {
            id: 3,
            type: 'release',
            role: 'Appearance',
            artist: 'Various',
            title: 'C',
          },
        ],
      }),
    );

    const albums = await client.albumsOfArtist('7');

    expect(
      albums.map((a) => [a.sourceId, a.artistName, a.primaryType]),
    ).toEqual([
      ['master:1', 'Band', null],
      ['release:2', 'Band', 'Single'],
    ]);
  });

  it('moves the numeric suffix of an artist name to the disambiguation', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ results: [{ id: 7, title: 'Band (2)' }] }),
    );

    const [artist] = await client.searchArtists('band');

    expect(artist).toMatchObject({ name: 'Band', disambiguation: '(2)' });
  });
});
