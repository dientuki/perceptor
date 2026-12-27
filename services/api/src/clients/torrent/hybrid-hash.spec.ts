import { DownloadsService } from '@/downloads/downloads.service';
import { QbittorrentClient } from './client';

// Spec 181, NFR-5. Perceptor stores a hybrid torrent's v1 infohash while qBittorrent
// identifies it by its truncated v2 hash. Asked with the v1, qBittorrent answers 200 to a
// start, stop or delete and does nothing, and an empty list to the completion check, so the
// torrent keeps running after a Delete and a finished one is never scanned, with no error
// anywhere. The fake below answers as qBittorrent v5.3.1 was measured to: it knows a torrent
// by its `hash` only.
describe('QbittorrentClient with a hybrid torrent', () => {
  const V1 = 'a75c385347c9ee23447b3cc7c28b94fe19ddedb1';
  const ID = '5b54fff19cf5576748d1bd568fd911b7aa9107a6';
  const V2 = `${ID}545cd9971693f5a97c17e85d`;
  const PLAIN = '5f9e73ecba63ef45d9974e2e5b699991d6c64711';
  const UNHELD = '0123456789012345678901234567890123456789';

  type Held = ReturnType<typeof torrent>;
  type Sent = { method: string; path: string; form: URLSearchParams };

  const originalFetch = global.fetch;
  let held: Held[];
  let sent: Sent[];
  let refuseList: boolean;

  function torrent(hash: string, v1: string, v2: string) {
    return {
      hash,
      infohash_v1: v1,
      infohash_v2: v2,
      state: 'downloading',
      completion_on: -1,
      root_path: '/downloads/x',
      progress: 0.32,
      dlspeed: 993415,
      tags: '',
      priority: 1,
    };
  }

  function answer(status: number, body: unknown = '') {
    return {
      ok: status < 300,
      status,
      json: async () => body,
      text: async () => String(body),
    };
  }

  function qbittorrent(input: URL | string, init: RequestInit) {
    const url = new URL(String(input));
    const path = url.pathname.split('/').pop()!;
    const form = (init.body as URLSearchParams) ?? url.searchParams;
    sent.push({ method: init.method!, path, form });

    if (path === 'info') {
      if (refuseList) return answer(403, 'Forbidden');
      const wanted = form.get('hashes')?.split('|');
      return answer(
        200,
        held.filter((row) => !wanted || wanted.includes(row.hash)),
      );
    }
    if (path === 'files' || path === 'filePrio') {
      const row = held.find((each) => each.hash === form.get('hash'));
      if (!row) return answer(404, 'Not Found');
      if (path === 'filePrio') row.priority = Number(form.get('priority'));
      return answer(200, [
        { index: 0, name: 'x/film.mkv', size: 10, priority: 1, progress: 0 },
      ]);
    }

    const targets = form.get('hashes')!.split('|');
    if (path === 'delete')
      held = held.filter((row) => !targets.includes(row.hash));
    for (const row of held.filter((each) => targets.includes(each.hash))) {
      if (path === 'start') row.state = 'downloading';
      if (path === 'stop') row.state = 'stoppedDL';
    }
    return answer(200);
  }

  function client() {
    const settings = {
      getMap: async () => ({ torrent_host: 'torrent', torrent_port: '8080' }),
    };
    return new QbittorrentClient(settings as never, {} as never);
  }

  const stateOf = (hash: string) =>
    held.find((row) => row.hash === hash)?.state;
  const writes = () => sent.filter((request) => request.method === 'POST');

  beforeEach(() => {
    held = [torrent(ID, V1, V2), torrent(PLAIN, PLAIN, '')];
    sent = [];
    refuseList = false;
    global.fetch = jest.fn(async (input, init) =>
      qbittorrent(input as URL, init as RequestInit),
    ) as never;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  // Spec 181, AC-1 AC-7
  it('lists every torrent under its v1 infohash, in one request', async () => {
    const rows = await client().info();

    expect(rows.map((row) => row.hash)).toEqual([V1, PLAIN]);
    expect(rows[0]).toMatchObject({ state: 'DOWNLOADING', progress: 0.32 });
    expect(sent).toHaveLength(1);
  });

  // Spec 181, AC-1
  it('finds the torrent by its v1 infohash, whatever the case', async () => {
    const row = await client().infoByHash(V1.toUpperCase());

    expect(row).toMatchObject({ hash: V1, progress: 0.32 });
  });

  // Spec 181, AC-2
  it('stops and starts the torrent named by its v1 infohash', async () => {
    await client().stop(V1);
    expect(stateOf(ID)).toBe('stoppedDL');

    await client().start(V1);
    expect(stateOf(ID)).toBe('downloading');
  });

  // Spec 181, AC-2
  it('deletes every torrent of a mixed list', async () => {
    await client().remove([V1.toUpperCase(), PLAIN], true);

    expect(held).toEqual([]);
  });

  // Spec 181, AC-3
  it('lists files and sets a priority by the v1 infohash', async () => {
    await expect(client().files(V1)).resolves.toHaveLength(1);

    await client().setFilePriority(V1, [0], 0);
    expect(held[0].priority).toBe(0);
  });

  // Spec 181, AC-6
  it.each([
    ['remove', (c: QbittorrentClient) => c.remove(V1)],
    ['stop', (c: QbittorrentClient) => c.stop(V1)],
    ['start', (c: QbittorrentClient) => c.start(V1)],
    [
      'setFilePriority',
      (c: QbittorrentClient) => c.setFilePriority(V1, [0], 0),
    ],
  ])('%s sends nothing when the list is refused', async (_name, call) => {
    refuseList = true;

    await expect(call(client())).rejects.toMatchObject({
      name: 'TorrentClientError',
      status: 403,
    });
    expect(writes()).toEqual([]);
  });

  // Spec 181, AC-7
  it('sends an ordinary torrent its own hash', async () => {
    await client().stop(PLAIN);

    expect(writes().map((request) => request.form.get('hashes'))).toEqual([
      PLAIN,
    ]);
    expect(stateOf(PLAIN)).toBe('stoppedDL');
  });

  // Spec 181, REQ-6
  it('treats a hash nobody holds as before', async () => {
    await expect(client().infoByHash(UNHELD)).resolves.toBeNull();
    await expect(client().files(UNHELD)).rejects.toMatchObject({ status: 404 });
    await client().remove(UNHELD);

    expect(held).toHaveLength(2);
  });

  describe('completion hook', () => {
    function downloads() {
      const update = jest.fn().mockResolvedValue({});
      const addSourceReady = jest.fn().mockResolvedValue(undefined);
      const prisma = {
        musicTorrent: { findUnique: jest.fn().mockResolvedValue(null) },
        mediaSource: {
          findUnique: jest.fn(async ({ where }) =>
            where.infoHash === V1
              ? {
                  id: 1111,
                  infoHash: V1,
                  status: 'QUEUED',
                  downloadPath: '/downloads/x',
                  musicAlbumId: null,
                  movie: null,
                  episode: null,
                }
              : null,
          ),
          update,
        },
      };
      const service = new DownloadsService(
        prisma as never,
        { addSourceReady } as never,
        {} as never,
        client(),
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      jest
        .spyOn(service, 'resolveRace')
        .mockResolvedValue({ outcome: 'WON', message: '' });
      return { service, update, addSourceReady };
    }

    beforeEach(() => {
      jest.spyOn(console, 'log').mockImplementation(() => {});
    });

    // Spec 181, AC-4
    it('enqueues the scan of a finished torrent and stops it', async () => {
      Object.assign(held[0], { state: 'stalledUP', completion_on: 1700000000 });
      const { service, update, addSourceReady } = downloads();

      await expect(service.handleHookCompletion(V1)).resolves.toBe(
        'encolado: mediaSource 1111',
      );
      expect(update).toHaveBeenCalledWith({
        where: { id: 1111 },
        data: { status: 'READY' },
      });
      expect(addSourceReady).toHaveBeenCalledWith({ mediaSourceId: 1111 });
      expect(stateOf(ID)).toBe('stoppedDL');
    });

    // Spec 181, AC-5
    it.each([
      ['unfinished', V1],
      ['unheld', UNHELD],
    ])('ignores an %s torrent', async (_name, hash) => {
      const { service, update, addSourceReady } = downloads();

      await expect(service.handleHookCompletion(hash)).resolves.toMatch(
        /^ignorado: /,
      );
      expect(update).not.toHaveBeenCalled();
      expect(addSourceReady).not.toHaveBeenCalled();
    });
  });
});
