import { SourceStatus } from '@prisma/client';

import { mapTorrentState, QbittorrentClient } from './client';

// Before 089-status-materialization, qbittorrent's "queuedDL" state (a torrent
// queued for download but not yet transferring) was folded into
// DOWNLOADING_STATES, so a title sitting in qBittorrent's queue read as
// actively downloading — indistinguishable from a torrent really pulling
// bytes. This defends the split: "queued" and "downloading" must map to two
// different SourceStatus values, and the unrelated 037 regression guard
// (an unrecognised state logging and falling back to DOWNLOADING rather than
// ERROR) must survive the refactor untouched.
describe('mapTorrentState', () => {
  const NOT_COMPLETED = -1;

  it('maps queuedDL to QUEUED', () => {
    expect(mapTorrentState('queuedDL', NOT_COMPLETED)).toBe(
      SourceStatus.QUEUED,
    );
  });

  it.each([
    'stalledDL',
    'metaDL',
    'allocating',
    'checkingDL',
    'checkingResumeData',
    'forcedDL',
  ])('maps %s to DOWNLOADING', (state) => {
    expect(mapTorrentState(state, NOT_COMPLETED)).toBe(
      SourceStatus.DOWNLOADING,
    );
  });

  it('maps an unrecognised state to DOWNLOADING with a loud log, never ERROR', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    expect(mapTorrentState('somethingNew', NOT_COMPLETED)).toBe(
      SourceStatus.DOWNLOADING,
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('somethingNew'),
    );

    errorSpy.mockRestore();
  });

  it('maps a completed torrent (completion_on set) to READY regardless of state', () => {
    expect(mapTorrentState('uploading', 1700000000)).toBe(SourceStatus.READY);
  });
});

// Spec 104, T005. qBittorrent now authenticates by API key instead of by
// subnet. A method that forgets the Authorization header is answered 403 by
// qBittorrent, and setSavePath in particular never reads its response, so the
// failure would be silent: the save path simply would not change.
describe('QbittorrentClient authentication', () => {
  const SENTINEL = 'sentinel-torrent-key';
  const originalKey = process.env.TORRENT_API_KEY;
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  function client() {
    const settings = {
      getMap: async () => ({
        torrent_host: 'torrent',
        torrent_port: '8080',
        path_downloads: '.',
      }),
    };
    const mediaRoots = { resolveFromRoot: async () => '/downloads' };
    return new QbittorrentClient(settings as never, mediaRoots as never);
  }

  beforeEach(() => {
    process.env.TORRENT_API_KEY = SENTINEL;
    fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [],
      text: async () => '',
    }));
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.TORRENT_API_KEY;
    else process.env.TORRENT_API_KEY = originalKey;
  });

  const calls: [string, (c: QbittorrentClient) => Promise<unknown>][] = [
    ['info', (c) => c.info()],
    ['infoByHash', (c) => c.infoByHash('abc')],
    ['files', (c) => c.files('abc')],
    ['add', (c) => c.add(['magnet:?xt=urn:btih:abc'])],
    ['start', (c) => c.start('abc')],
    ['stop', (c) => c.stop('abc')],
    ['remove', (c) => c.remove('abc')],
    ['setSavePath', (c) => c.setSavePath('/downloads')],
    ['setFilePriority', (c) => c.setFilePriority('abc', [0], 0)],
  ];

  it.each(calls)('%s sends the bearer key', async (_name, call) => {
    await call(client());

    expect(fetchMock).toHaveBeenCalled();
    for (const [, init] of fetchMock.mock.calls as [URL, RequestInit][]) {
      expect(init.headers).toEqual(
        expect.objectContaining({ Authorization: `Bearer ${SENTINEL}` }),
      );
    }
  });

  it('sends no Authorization header when the key is unset', async () => {
    delete process.env.TORRENT_API_KEY;
    await client().start('abc');

    expect(fetchMock).toHaveBeenCalled();
    for (const [, init] of fetchMock.mock.calls as [URL, RequestInit][])
      expect(init.headers).not.toHaveProperty('Authorization');
  });
});

// Spec 131, T005. A music torrent is often a whole discography from which
// only one album is wanted. qBittorrent accepts an add with no stopCondition,
// an unknown file id list or a stray save path without complaint, so each of
// these bugs fails with no error anywhere: the magnet starts pulling every
// file before api has chosen any, a priority lands on the wrong file, or the
// payload is written outside the downloads root. The fetch boundary is
// mocked because the form body qBittorrent receives is exactly what is under
// test here; the live behaviour is checked against the dev stack instead.
describe('QbittorrentClient music acquisition', () => {
  const originalFetch = global.fetch;
  const originalPort = process.env.QBITTORRENT_WEBUI_PORT;
  let fetchMock: jest.Mock;
  let responseOk = true;

  function client() {
    const settings = {
      getMap: async () => ({
        torrent_host: 'torrent',
        torrent_port: '8080',
        path_downloads: '.',
      }),
    };
    const mediaRoots = { resolveFromRoot: async () => '/downloads' };
    return new QbittorrentClient(settings as never, mediaRoots as never);
  }

  function sentBody(): URLSearchParams {
    return (fetchMock.mock.lastCall![1] as RequestInit).body as URLSearchParams;
  }

  beforeEach(() => {
    delete process.env.QBITTORRENT_WEBUI_PORT;
    responseOk = true;
    fetchMock = jest.fn(async (_url: URL, init: RequestInit) => ({
      ok: responseOk || init.method === 'GET',
      status: responseOk || init.method === 'GET' ? 200 : 409,
      json: async () => [],
      text: async () => '',
    }));
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalPort !== undefined)
      process.env.QBITTORRENT_WEBUI_PORT = originalPort;
  });

  it('sends the stop condition, category and the requested folder', async () => {
    const savepath = await client().add(
      ['magnet:?xt=urn:btih:abc'],
      ['music-album-7'],
      'music',
      {
        folder: 'music-torrent/7-0123456789abcdef',
        stopCondition: 'MetadataReceived',
      },
    );

    expect(savepath).toBe('/downloads/music-torrent/7-0123456789abcdef');
    const body = sentBody();
    expect(body.get('stopCondition')).toBe('MetadataReceived');
    expect(body.get('category')).toBe('music');
    expect(body.get('tags')).toBe('music-album-7');
    expect(body.get('savepath')).toBe(
      '/downloads/music-torrent/7-0123456789abcdef',
    );
  });

  it('keeps the existing add unchanged when no options are given', async () => {
    const savepath = await client().add(
      ['magnet:?xt=urn:btih:abc'],
      ['t'],
      'movie',
    );

    const body = sentBody();
    expect(body.has('stopCondition')).toBe(false);
    expect(savepath).toMatch(/^\/downloads\/[0-9a-f]{16}$/);
  });

  it.each(['../escape', '/etc', '.', 'a/../..'])(
    'refuses folder %s before calling qBittorrent',
    async (folder) => {
      await expect(
        client().add(['magnet:?xt=urn:btih:abc'], [], 'music', { folder }),
      ).rejects.toThrow('escapes the downloads path');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('sends the file ids pipe-joined against the lowercased hash', async () => {
    await client().setFilePriority('ABCDEF', [0, 3, 12], 0);

    const [url] = fetchMock.mock.lastCall as [URL];
    expect(String(url)).toBe('http://torrent:8080/api/v2/torrents/filePrio');
    const body = sentBody();
    expect(body.get('hash')).toBe('abcdef');
    expect(body.get('id')).toBe('0|3|12');
    expect(body.get('priority')).toBe('0');
  });

  it('sends nothing for an empty index list', async () => {
    await client().setFilePriority('abc', [], 0);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws when qBittorrent rejects a file id', async () => {
    responseOk = false;

    await expect(client().setFilePriority('abc', [99], 0)).rejects.toThrow(
      'file priority (409)',
    );
  });

  it('reports each file with the index filePrio takes', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => [],
      text: async () => '',
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => [
        { index: 0, name: 'A/01.flac', priority: 1, progress: 0 },
        { index: 1, name: 'A/cover.jpg', priority: 1, progress: 0 },
      ],
      text: async () => '',
    });

    const files = await client().files('abc');

    expect(files.map((f: { index: number }) => f.index)).toEqual([0, 1]);
  });
});

// Spec 135, T001. torrentCompleted believes a hook completion only when this
// read says the torrent finished. A hash sent in the stored uppercase form
// matches nothing in qBittorrent, which answers an empty list rather than an
// error, so every real completion would read "not held" and be ignored with
// no error anywhere; and a failed request read as "not held" would drop a
// completion the hook never retries instead of accepting it unverified.
describe('QbittorrentClient.infoByHash', () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.TORRENT_API_KEY;
  let fetchMock: jest.Mock;

  function client() {
    const settings = {
      getMap: async () => ({ torrent_host: 'torrent', torrent_port: '8080' }),
    };
    return new QbittorrentClient(settings as never, {} as never);
  }

  function respond(ok: boolean, status: number, body: unknown) {
    fetchMock.mockResolvedValueOnce({
      ok,
      status,
      json: async () => body,
      text: async () => 'Forbidden',
    });
  }

  const raw = (completion_on: number) => ({
    hash: 'abcdef0123',
    state: 'stalledUP',
    completion_on,
    root_path: '/downloads/x',
    progress: 1,
    dlspeed: 0,
    tags: '',
  });

  beforeEach(() => {
    process.env.TORRENT_API_KEY = 'sentinel';
    fetchMock = jest.fn();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.TORRENT_API_KEY;
    else process.env.TORRENT_API_KEY = originalKey;
  });

  it('filters by the lowercased hash with the bearer header', async () => {
    respond(true, 200, [raw(-1)]);

    await client().infoByHash('ABCDEF0123');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.pathname).toBe('/api/v2/torrents/info');
    expect(url.searchParams.get('hashes')).toBe('abcdef0123');
    expect(init.headers).toEqual(
      expect.objectContaining({ Authorization: 'Bearer sentinel' }),
    );
  });

  it('maps a torrent whose completion time is set to READY', async () => {
    respond(true, 200, [raw(1700000000)]);

    const row = await client().infoByHash('ABCDEF0123');

    expect(row).toMatchObject({
      hash: 'abcdef0123',
      state: SourceStatus.READY,
      rawState: 'stalledUP',
    });
  });

  it('maps a torrent with no completion time through the same state table', async () => {
    respond(true, 200, [{ ...raw(-1), state: 'downloading', progress: 0.4 }]);

    const row = await client().infoByHash('abcdef0123');

    expect(row?.state).toBe(SourceStatus.DOWNLOADING);
  });

  it('returns null when qBittorrent does not hold the hash', async () => {
    respond(true, 200, []);
    respond(true, 200, []);

    await expect(client().infoByHash('abcdef0123')).resolves.toBeNull();
  });

  it('throws TorrentClientError on a non-2xx answer', async () => {
    respond(false, 403, null);

    await expect(client().infoByHash('abcdef0123')).rejects.toMatchObject({
      name: 'TorrentClientError',
      status: 403,
    });
  });
});
