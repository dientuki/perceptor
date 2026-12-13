import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaRootConfig } from '@/media-roots/media-roots.types';
import { MusicFilesService } from './music-files.service';
import {
  CoverTier,
  MusicCoverService,
  neededTier,
  stagedCoverPath,
} from './music-cover.service';

// The root of this test is the choice of which Cover Art Archive image gets
// staged for an album. The worker never enlarges a cover, so a tier chosen too
// small, a smaller staged file reused after the size setting was raised, or a
// fallback that skips a usable tier all file every track with a cover smaller
// than the administrator asked for, and no error anywhere. It runs against a
// real mkdtemp downloads root because reuse is decided by which files exist on
// disk; only the network (fetch) is mocked.
describe('MusicCoverService', () => {
  const ALBUM = {
    id: 42,
    mbid: 'rg-mbid',
    editionMbid: 'release-mbid',
    coverOriginalUrl: null,
  };
  const RELEASE = 'https://coverartarchive.org/release/release-mbid';
  const GROUP = 'https://coverartarchive.org/release-group/rg-mbid';

  let baseDir: string;
  let downloadsRoot: string;
  let service: MusicCoverService;
  let fetchMock: jest.SpyInstance;

  const stagingDir = () => join(downloadsRoot, '.perceptor', 'music-cover');
  const staged = (tier: CoverTier) =>
    join(downloadsRoot, stagedCoverPath(ALBUM.id, tier));

  async function stage(
    tier: CoverTier,
    bytes = `staged-${tier}`,
  ): Promise<void> {
    await mkdir(stagingDir(), { recursive: true });
    await writeFile(staged(tier), bytes);
  }

  function image(bytes: string): Response {
    return new Response(bytes, {
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
    });
  }

  function serve(available: Record<string, string>): void {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url in available
          ? image(available[url])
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
    service = new MusicCoverService(
      mediaRoots,
      new MusicFilesService(mediaRoots),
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
      [250, '250'],
      [251, '500'],
      [500, '500'],
      [501, '1200'],
      [1200, '1200'],
      [1201, 'original'],
      [3000, 'original'],
    ])('N=%i needs the %s tier', (n, tier) => {
      expect(neededTier(n)).toBe(tier);
    });
  });

  describe('reuse of a staged cover', () => {
    it('reuses a staged -500 for N=400', async () => {
      await stage('500');
      serve({});

      await expect(service.stage(ALBUM, 400)).resolves.toBe(staged('500'));
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not reuse a staged -500 for N=1000 and fetches the 1200 tier', async () => {
      await stage('500');
      serve({ [`${RELEASE}/front-1200`]: 'fresh-1200' });

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(staged('1200'));
      expect(requested()).toEqual([`${RELEASE}/front-1200`]);
      expect(await readFile(staged('1200'), 'utf8')).toBe('fresh-1200');
    });

    it('reuses a staged -1200 for N=600', async () => {
      await stage('1200');
      serve({});

      await expect(service.stage(ALBUM, 600)).resolves.toBe(staged('1200'));
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('fallback order', () => {
    it('tries the release from the needed tier downward, then the release group in the same order', async () => {
      serve({ [`${GROUP}/front-500`]: 'group-500' });

      await expect(service.stage(ALBUM, 1500)).resolves.toBe(staged('500'));
      expect(requested()).toEqual([
        `${RELEASE}/front`,
        `${RELEASE}/front-1200`,
        `${RELEASE}/front-500`,
        `${RELEASE}/front-250`,
        `${GROUP}/front`,
        `${GROUP}/front-1200`,
        `${GROUP}/front-500`,
      ]);
      expect(await readFile(staged('500'), 'utf8')).toBe('group-500');
    });

    it('stops at the first success and names the file after the tier it got', async () => {
      serve({
        [`${RELEASE}/front-1200`]: 'release-1200',
        [`${RELEASE}/front-500`]: 'release-500',
      });

      await expect(service.stage(ALBUM, 1500)).resolves.toBe(staged('1200'));
      expect(requested()).toEqual([
        `${RELEASE}/front`,
        `${RELEASE}/front-1200`,
      ]);
      expect(await readdir(stagingDir())).toEqual(['42-1200.jpg']);
    });

    it('treats a response that is not an image as a miss', async () => {
      fetchMock.mockImplementation((url: string) =>
        Promise.resolve(
          url === `${RELEASE}/front-500`
            ? new Response('<html>', {
                status: 200,
                headers: { 'content-type': 'text/html' },
              })
            : url === `${RELEASE}/front-250`
              ? image('release-250')
              : new Response('nope', { status: 404 }),
        ),
      );

      await expect(service.stage(ALBUM, 500)).resolves.toBe(staged('250'));
    });

    it('returns null when every candidate misses, having tried each once', async () => {
      serve({});

      await expect(service.stage(ALBUM, 500)).resolves.toBeNull();
      expect(requested()).toEqual([
        `${RELEASE}/front-500`,
        `${RELEASE}/front-250`,
        `${GROUP}/front-500`,
        `${GROUP}/front-250`,
      ]);
      await expect(readdir(stagingDir())).rejects.toThrow();
    });
  });

  describe('memory of tiers that could not be fetched', () => {
    it('reuses the -1200 a failed original fell back to, with no new request', async () => {
      serve({ [`${RELEASE}/front-1200`]: 'release-1200' });
      await expect(service.stage(ALBUM, 1500)).resolves.toBe(staged('1200'));
      fetchMock.mockClear();

      await expect(service.stage(ALBUM, 1500)).resolves.toBe(staged('1200'));
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reuses a fallback -500 while the needed tier is at most the missed one, and forgets it on drop', async () => {
      serve({ [`${GROUP}/front-500`]: 'group-500' });
      await expect(service.stage(ALBUM, 600)).resolves.toBe(staged('500'));
      expect(requested()).toEqual([
        `${RELEASE}/front-1200`,
        `${RELEASE}/front-500`,
        `${RELEASE}/front-250`,
        `${GROUP}/front-1200`,
        `${GROUP}/front-500`,
      ]);
      fetchMock.mockClear();

      await expect(service.stage(ALBUM, 600)).resolves.toBe(staged('500'));
      await expect(service.stage(ALBUM, 1000)).resolves.toBe(staged('500'));
      expect(fetchMock).not.toHaveBeenCalled();

      await service.drop(ALBUM.id);
      await expect(service.stage(ALBUM, 600)).resolves.toBe(staged('500'));
      expect(requested()[0]).toBe(`${RELEASE}/front-1200`);
    });

    it('still fetches when N rises above the missed tier', async () => {
      serve({ [`${GROUP}/front-500`]: 'group-500' });
      await expect(service.stage(ALBUM, 600)).resolves.toBe(staged('500'));
      serve({ [`${RELEASE}/front`]: 'release-original' });
      fetchMock.mockClear();

      await expect(service.stage(ALBUM, 1500)).resolves.toBe(
        staged('original'),
      );
      expect(requested()).toEqual([`${RELEASE}/front`]);
    });

    it('returns null with no request after every candidate missed, and asks again after drop', async () => {
      serve({});
      await expect(service.stage(ALBUM, 500)).resolves.toBeNull();
      fetchMock.mockClear();

      await expect(service.stage(ALBUM, 500)).resolves.toBeNull();
      await expect(service.stage(ALBUM, 200)).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();

      await service.drop(ALBUM.id);
      await expect(service.stage(ALBUM, 500)).resolves.toBeNull();
      expect(requested()).toHaveLength(4);
    });

    it('fetches for a staged -500 at N=1000 when nothing was remembered', async () => {
      await stage('500');
      serve({});

      await service.stage(ALBUM, 1000);
      expect(requested()[0]).toBe(`${RELEASE}/front-1200`);
    });
  });

  describe('a smaller staged cover when every fetch misses', () => {
    const missesAt1000 = [
      `${RELEASE}/front-1200`,
      `${RELEASE}/front-500`,
      `${RELEASE}/front-250`,
      `${GROUP}/front-1200`,
      `${GROUP}/front-500`,
      `${GROUP}/front-250`,
    ];

    it('returns the staged -500 at N=1000 after trying each candidate once', async () => {
      await stage('500');
      serve({});

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(staged('500'));
      expect(requested()).toEqual(missesAt1000);
    });

    it('returns the staged -500 again with no request on the next N=1000 track', async () => {
      await stage('500');
      serve({});
      await service.stage(ALBUM, 1000);
      fetchMock.mockClear();

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(staged('500'));
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('returns the largest staged tier below the needed one', async () => {
      await stage('250');
      await stage('500');
      serve({});

      await expect(service.stage(ALBUM, 1000)).resolves.toBe(staged('500'));
      expect(requested()).toEqual(missesAt1000);
    });

    it('returns null when nothing is staged and every fetch misses', async () => {
      serve({});

      await expect(service.stage(ALBUM, 1000)).resolves.toBeNull();
      expect(requested()).toEqual(missesAt1000);
    });
  });

  // Spec 140, REQ-17
  describe('a cover from another catalog', () => {
    const OTHER = 'https://is1-ssl.mzstatic.com/image/3000x3000bb.jpg';

    it('is fetched after every Cover Art Archive candidate missed', async () => {
      serve({ [OTHER]: 'apple' });

      await expect(
        service.stage({ ...ALBUM, coverOriginalUrl: OTHER }, 500),
      ).resolves.toBe(staged('original'));
      expect(requested()).toHaveLength(5);
      expect(requested().at(-1)).toBe(OTHER);
    });

    // Spec 142, REQ-10
    it.each(['ITUNES', 'SPOTIFY'] as const)(
      'wins over the Cover Art Archive for a %s album that has MBIDs',
      async (source) => {
        serve({ [OTHER]: 'apple', [`${RELEASE}/front-500`]: 'caa' });

        await expect(
          service.stage({ ...ALBUM, coverOriginalUrl: OTHER, source }, 500),
        ).resolves.toBe(staged('original'));
        expect(requested()).toEqual([OTHER]);
      },
    );

    it('is the only request for an album with no MBID', async () => {
      serve({ [OTHER]: 'apple' });

      await expect(
        service.stage(
          {
            id: ALBUM.id,
            mbid: null,
            editionMbid: null,
            coverOriginalUrl: OTHER,
          },
          500,
        ),
      ).resolves.toBe(staged('original'));
      expect(requested()).toEqual([OTHER]);
    });
  });

  describe('drop', () => {
    it('deletes every tier and the legacy name', async () => {
      for (const tier of ['250', '500', '1200', 'original'] as const)
        await stage(tier);
      await writeFile(join(stagingDir(), '42.jpg'), 'legacy');
      await writeFile(join(stagingDir(), '43-500.jpg'), 'other album');

      await service.drop(ALBUM.id);

      expect(await readdir(stagingDir())).toEqual(['43-500.jpg']);
    });
  });
});
