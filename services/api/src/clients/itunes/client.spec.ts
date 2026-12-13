import { ItunesClient } from './client';
import { ItunesRawResult } from './types';

const COLLECTION: ItunesRawResult = {
  wrapperType: 'collection',
  collectionType: 'Album',
  artistId: 657515,
  collectionId: 1097861387,
  artistName: 'Radiohead',
  collectionName: 'OK Computer',
  collectionViewUrl:
    'https://music.apple.com/us/album/ok-computer/1097861387?uo=4',
  artworkUrl100:
    'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/07/60/ba/0760ba0f-148c-b18f-d0ff-169ee96f3af5/634904078164.png/100x100bb.jpg',
  releaseDate: '1997-05-21T07:00:00Z',
  primaryGenreName: 'Alternative',
};

function song(
  trackNumber: number,
  trackName: string,
  kind = 'song',
): ItunesRawResult {
  return {
    wrapperType: 'track',
    kind,
    collectionId: 1097861387,
    artistName: 'Radiohead',
    trackName,
    trackNumber,
    discNumber: 1,
    trackTimeMillis: 287880,
  };
}

// This suite exists because every mistake here is accepted as a valid catalog
// answer: a kept " - Single" suffix registers the same album twice, a wrong
// artwork rewrite files a 100px cover, a lookup without a storefront or limit
// returns a different or truncated track list, and a missing id read as an
// empty album writes a row with no tracks. None of them raises (Spec 140, REQ-8).
describe('ItunesClient', () => {
  const fetchMock = jest.fn();
  const originalFetch = global.fetch;
  let client: ItunesClient;

  function answer(results: ItunesRawResult[], status = 200) {
    return new Response(
      JSON.stringify({ resultCount: results.length, results }),
      { status },
    );
  }

  beforeEach(() => {
    global.fetch = fetchMock;
    fetchMock.mockReset();
    client = new ItunesClient();
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it.each([
    ['Paper Boats - Single', 'Paper Boats', 'Single'],
    ['Night Shift - EP', 'Night Shift', 'EP'],
    ['OK Computer', 'OK Computer', 'Album'],
  ])(
    'maps "%s" to a title and a type',
    async (collectionName, title, primaryType) => {
      fetchMock.mockResolvedValue(answer([{ ...COLLECTION, collectionName }]));

      const [album] = await client.searchAlbums('x');

      expect(album).toMatchObject({ title, primaryType });
    },
  );

  it('rewrites the artwork URL and drops the tracking parameter', async () => {
    fetchMock.mockResolvedValue(answer([COLLECTION]));

    const [album] = await client.searchAlbums('ok computer');

    expect(album.coverUrl).toMatch(/\.png\/250x250bb\.jpg$/);
    expect(album.coverOriginalUrl).toMatch(/\.png\/3000x3000bb\.jpg$/);
    expect(album.sourceUrl).toBe(
      'https://music.apple.com/us/album/ok-computer/1097861387',
    );
  });

  it('marks a Various Artists collection as a compilation', async () => {
    fetchMock.mockResolvedValue(
      answer([{ ...COLLECTION, artistName: 'Various Artists' }]),
    );

    const [album] = await client.searchAlbums('hits');

    expect(album.secondaryTypes).toEqual(['Compilation']);
  });

  it('reads the track list, leaving music videos out', async () => {
    fetchMock.mockResolvedValue(
      answer([
        COLLECTION,
        song(2, 'Paranoid Android'),
        song(1, 'Airbag'),
        song(3, 'Video', 'music-video'),
      ]),
    );

    const album = await client.album('1097861387');

    expect(album.tracks.map((t) => [t.position, t.title])).toEqual([
      [1, 'Airbag'],
      [2, 'Paranoid Android'],
    ]);
    expect(album.artistSourceId).toBe('657515');
  });

  it('sends country=US on every call', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(answer([COLLECTION, song(1, 'Airbag')])),
    );

    await client.searchArtists('a');
    await client.searchAlbums('a');
    await client.albumsOfArtist('657515');
    await client.album('1097861387');
    await client.albumByUpc('634904078164');

    const urls = fetchMock.mock.calls.map(([url]) => new URL(url as string));
    expect(urls).toHaveLength(5);
    expect(urls.every((url) => url.searchParams.get('country') === 'US')).toBe(
      true,
    );
    expect(urls[2].searchParams.get('limit')).toBe('200');
    expect(urls[3].searchParams.get('limit')).toBe('200');
  });

  // Spec 142, REQ-5
  it('sends the storefront it is given on every call', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(answer([COLLECTION, song(1, 'Airbag')])),
    );

    await client.searchArtists('a', undefined, 'JP');
    await client.searchAlbums('a', undefined, 'JP');
    await client.searchSongs('a', 'JP');
    await client.albumsOfArtist('657515', 'background', 'JP');
    const album = await client.album('1097861387', undefined, 'JP');
    await client.albumByUpc('634904078164', undefined, 'JP');

    const urls = fetchMock.mock.calls.map(([url]) => new URL(url as string));
    expect(urls.map((url) => url.searchParams.get('country'))).toEqual(
      Array(6).fill('JP'),
    );
    expect(album.storefront).toBe('JP');
  });

  // Spec 142, REQ-12
  it('maps a song search to its collection and track ids, US by default', async () => {
    fetchMock.mockResolvedValue(
      answer([
        {
          ...song(2, 'Paranoid Android'),
          trackId: 1097861770,
          artistId: 657515,
        },
        { ...song(3, 'Video', 'music-video'), trackId: 5 },
      ]),
    );

    const songs = await client.searchSongs('radiohead paranoid android');

    expect(songs).toEqual([
      expect.objectContaining({
        collectionId: '1097861387',
        sourceTrackId: '1097861770',
        position: 2,
        durationMs: 287880,
      }),
    ]);
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.searchParams.get('entity')).toBe('song');
    expect(url.searchParams.get('country')).toBe('US');
  });

  // Spec 142, REQ-7
  it('keeps each track id of an album', async () => {
    fetchMock.mockResolvedValue(
      answer([COLLECTION, { ...song(1, 'Airbag'), trackId: 42 }]),
    );

    const album = await client.album('1097861387');

    expect(album.tracks[0].sourceTrackId).toBe('42');
  });

  // Spec 142, REQ-5
  it('reads a country with no store as not found, never as an outage', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(answer([], 400)));

    await expect(
      client.albumsOfArtist('657515', undefined, 'CU'),
    ).rejects.toMatchObject({
      reason: 'not_found',
    });
    await expect(client.albumsOfArtist('657515')).rejects.toMatchObject({
      reason: 'unavailable',
    });
  });

  it('reads resultCount 0 as not found for an id and as no match for a UPC', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(answer([])));

    await expect(client.album('999999999999')).rejects.toMatchObject({
      reason: 'not_found',
    });
    await expect(client.albumByUpc('000000000000')).resolves.toBeNull();
  });

  it('never calls out for an id that is not numeric', async () => {
    await expect(client.album('1&upc=1')).rejects.toMatchObject({
      reason: 'not_found',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads a server error or a non-JSON body as unavailable', async () => {
    fetchMock.mockResolvedValueOnce(answer([], 502));
    await expect(client.searchAlbums('a')).rejects.toMatchObject({
      reason: 'unavailable',
    });

    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    await expect(client.searchAlbums('a')).rejects.toMatchObject({
      reason: 'unavailable',
    });
  });

  it('pauses its gate for Retry-After on a 429, then retries', async () => {
    const pause = jest.spyOn(client.gate, 'pause');
    fetchMock
      .mockResolvedValueOnce(
        new Response('', { status: 429, headers: { 'retry-after': '0' } }),
      )
      .mockResolvedValueOnce(answer([COLLECTION]));

    await expect(client.searchAlbums('a')).resolves.toHaveLength(1);
    expect(pause).toHaveBeenCalledWith(0);
  });
});
