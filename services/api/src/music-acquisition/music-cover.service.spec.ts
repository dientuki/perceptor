import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { ModuleRef } from '@nestjs/core';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaRootConfig } from '@/media-roots/media-roots.types';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicFilesService } from './music-files.service';
import { MusicCoverService, neededTier } from './music-cover.service';

// The root of this test is the choice of which image gets staged for an
// album. The worker never enlarges a cover, so a source chosen too small, a
// smaller staged file reused after the size setting was raised, an uploaded
// cover that loses to a catalog one, or a stale upload left staged after a
// reset all file every track with the wrong cover, and no error anywhere. It
// runs against a real mkdtemp downloads root and real decoded images because
// the pick depends on the measured side, not on the URL; only the network
// (fetch), the database row and the Apple lookup are faked.
describe('MusicCoverService', () => {
  const ALBUM = {
    id: 42,
    mbid: 'rg-mbid',
    editionMbid: 'release-mbid',
    coverOriginalUrl: null,
  };
  const RELEASE = 'https://coverartarchive.org/release/release-mbid';
  const GROUP = 'https://coverartarchive.org/release-group/rg-mbid';
  const APPLE = 'https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg';
  const APPLE_AT = (n: number) =>
    `https://is1-ssl.mzstatic.com/image/thumb/x/${n}x${n}bb.jpg`;

  let baseDir: string;
  let downloadsRoot: string;
  let service: MusicCoverService;
  let fetchMock: jest.SpyInstance;
  let appleUrl: string | null;
  let upload: { uploadedAt: Date; bytes: Buffer } | null;

  const stagingDir = () => join(downloadsRoot, '.perceptor', 'music-cover');
  const staged = (name: string) => join(stagingDir(), name);

  async function jpeg(side: number): Promise<Buffer> {
    return sharp({
      create: { width: side, height: side, channels: 3, background: '#888' },
    })
      .jpeg()
      .toBuffer();
  }

  async function stage(side: number): Promise<void> {
    await mkdir(stagingDir(), { recursive: true });
    await writeFile(staged(`42-${side}.jpg`), await jpeg(side));
  }

  async function serve(available: Record<string, number>): Promise<void> {
    const bodies = new Map<string, Buffer>();
    for (const [url, side] of Object.entries(available)) {
      bodies.set(url, await jpeg(side));
    }
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        bodies.has(url)
          ? new Response(new Uint8Array(bodies.get(url)!), {
              status: 200,
              headers: { 'content-type': 'image/jpeg' },
            })
          : new Response('nope', { status: 404 }),
      ),
    );
  }

  const requested = () => fetchMock.mock.calls.map(([url]) => url as string);

  beforeEach(async () => {
    baseDir = await mkdtemp(join(tmpdir(), 'music-cover-spec-'));
    downloadsRoot = join(baseDir, 'downloads');
    await mkdir(downloadsRoot, { recursive: true });
    const roots: MediaRootConfig[] = [
      {
        id: 'downloads',
        label: 'Descargas',
        hostPath: '/host/downloads',
        containerPath: downloadsRoot,
      },
    ];
    const mediaRoots = new MediaRootsService(roots);
    appleUrl = null;
    upload = null;
    const prisma = {
      musicAlbumCoverUpload: {
        findUnique: jest.fn(() => Promise.resolve(upload)),
      },
    } as unknown as PrismaService;
    const moduleRef = {
      get: () => ({ resolve: () => Promise.resolve(appleUrl) }),
    } as unknown as ModuleRef;
    service = new MusicCoverService(
      mediaRoots,
      new MusicFilesService(mediaRoots),
      prisma,
      moduleRef,
    );
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(async () => {
    fetchMock.mockRestore();
    await rm(baseDir, { recursive: true, force: true });
  });

  describe('neededTier', () => {
    it.each([
      [100, '250'],
      [500, '500'],
      [501, '1200'],
      [3000, 'original'],
    ])('N=%i needs the %s tier', (n, tier) => {
      expect(neededTier(n)).toBe(tier);
    });
  });

  describe('order of sources', () => {
    it('stages an Apple cover reaching N and asks nothing else', async () => {
      appleUrl = APPLE;
      await serve({ [APPLE_AT(1000)]: 1000 });

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(
        staged('42-1000.jpg'),
      );
      expect(requested()).toEqual([APPLE_AT(1000)]);
    });

    it('falls to the Cover Art Archive when Apple gives a smaller picture', async () => {
      appleUrl = APPLE;
      await serve({
        [APPLE_AT(1000)]: 600,
        [`${RELEASE}/front-1200`]: 1200,
      });

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(
        staged('42-1200.jpg'),
      );
      expect(requested()).toEqual([
        APPLE_AT(1000),
        `${RELEASE}/front`.replace('/front', '/front-1200'),
      ]);
    });

    it('goes from the release to the release group, each from the needed tier downward', async () => {
      await serve({ [`${GROUP}/front-500`]: 500 });

      await expect(service.stage(ALBUM, 1500)).resolves.toBe(
        staged('42-500.jpg'),
      );
      expect(requested()).toEqual([
        `${RELEASE}/front`,
        `${RELEASE}/front-1200`,
        `${RELEASE}/front-500`,
        `${RELEASE}/front-250`,
        `${GROUP}/front`,
        `${GROUP}/front-1200`,
        `${GROUP}/front-500`,
        `${GROUP}/front-250`,
      ]);
    });

    it.each(['SPOTIFY', 'DISCOGS'] as const)(
      "uses a %s album's own cover only after the Cover Art Archive missed",
      async (source) => {
        const own = 'https://example.test/cover.jpg';
        await serve({ [own]: 800 });

        await expect(
          service.stage({ ...ALBUM, coverOriginalUrl: own, source }, 500),
        ).resolves.toBe(staged('42-800.jpg'));
        expect(requested().at(-1)).toBe(own);
        expect(requested()).toHaveLength(5);
      },
    );

    it("never fetches an ITUNES album's own url as a separate candidate", async () => {
      const own = 'https://is1-ssl.mzstatic.com/image/3000x3000bb.jpg';
      await serve({ [own]: 900 });

      await expect(
        service.stage(
          { ...ALBUM, coverOriginalUrl: own, source: 'ITUNES' },
          500,
        ),
      ).resolves.toBeNull();
      expect(requested()).not.toContain(own);
    });
  });

  describe('the pick rule', () => {
    it('keeps the largest fetched when none reaches N, and never enlarges', async () => {
      await serve({
        [`${RELEASE}/front-500`]: 500,
        [`${GROUP}/front-1200`]: 700,
      });

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(
        staged('42-700.jpg'),
      );
      expect(await readdir(stagingDir())).toEqual(['42-700.jpg']);
    });

    it('treats a response that is not an image as a miss', async () => {
      fetchMock.mockImplementation((url: string) =>
        Promise.resolve(
          url === `${RELEASE}/front-500`
            ? new Response('<html>', {
                status: 200,
                headers: { 'content-type': 'text/html' },
              })
            : new Response('nope', { status: 404 }),
        ),
      );

      await expect(service.stage(ALBUM, 500)).resolves.toBeNull();
    });
  });

  describe('reuse of staged covers', () => {
    it('reuses the smallest staged side that is at least N with no request', async () => {
      await stage(500);
      await stage(1200);
      await serve({});

      await expect(service.stage(ALBUM, 400)).resolves.toBe(
        staged('42-500.jpg'),
      );
      await expect(service.stage(ALBUM, 600)).resolves.toBe(
        staged('42-1200.jpg'),
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('fetches when every staged side is below N, and falls back to the largest staged', async () => {
      await stage(500);
      await serve({});

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(
        staged('42-500.jpg'),
      );
      expect(requested()).toHaveLength(6);
    });

    it('asks no more once an album missed N, until drop', async () => {
      await serve({ [`${GROUP}/front-500`]: 500 });
      await service.stage(ALBUM, 1000);
      fetchMock.mockClear();

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(
        staged('42-500.jpg'),
      );
      expect(fetchMock).not.toHaveBeenCalled();

      await service.drop(ALBUM.id);
      await service.stage(ALBUM, 1000);
      expect(fetchMock).toHaveBeenCalled();
    });
  });

  describe('an uploaded cover', () => {
    it('wins over every catalog with no request, named by its upload time', async () => {
      upload = {
        uploadedAt: new Date(1_700_000_000_000),
        bytes: await jpeg(200),
      };
      appleUrl = APPLE;
      await serve({ [APPLE_AT(1000)]: 1000 });

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(
        staged('42-upload-1700000000000.jpg'),
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('replaces the staged file of an earlier upload', async () => {
      upload = {
        uploadedAt: new Date(1_700_000_000_000),
        bytes: await jpeg(200),
      };
      await service.stage(ALBUM, 500);
      upload = {
        uploadedAt: new Date(1_700_000_500_000),
        bytes: await jpeg(300),
      };

      await expect(service.stage(ALBUM, 500)).resolves.toBe(
        staged('42-upload-1700000500000.jpg'),
      );
      expect(await readdir(stagingDir())).toEqual([
        '42-upload-1700000500000.jpg',
      ]);
    });
  });

  describe('drop', () => {
    it("deletes every staged file of the album, uploads and legacy names included, and no other album's", async () => {
      await stage(250);
      await stage(1200);
      await writeFile(staged('42.jpg'), 'legacy');
      await writeFile(staged('42-upload-1.png'), 'upload');
      await writeFile(staged('42-500.jpg.part'), 'partial');
      await writeFile(staged('420-500.jpg'), 'other album');
      await writeFile(staged('43-500.jpg'), 'other album');

      await service.drop(ALBUM.id);

      expect((await readdir(stagingDir())).sort()).toEqual([
        '420-500.jpg',
        '43-500.jpg',
      ]);
    });
  });
});
