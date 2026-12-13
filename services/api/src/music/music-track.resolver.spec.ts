import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MusicLibraryPathsService } from '@/music-acquisition/music-library-paths.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import { MusicTrackResolver } from './music-track.resolver';
import { MusicLibraryService } from './music-library.service';
import { MusicTrack } from './entities/music-track.entity';
import type { AuthPrincipal } from '@/auth/auth.types';
import {
  MusicTrackFileRow,
  musicTrackFileFacts,
} from '@/music-acquisition/music-download.projection';

const ADMIN: AuthPrincipal = {
  type: 'user',
  id: 'admin',
  username: 'admin',
  jti: 'a',
};
const MEMBER: AuthPrincipal = {
  type: 'user',
  id: 'member',
  username: 'member',
  jti: 'm',
};

const fileRow = (overrides: Partial<MusicTrackFileRow>): MusicTrackFileRow => ({
  id: 1,
  status: 'READY',
  errorKey: null,
  discardedAt: null,
  relativePath: 'Artist/Album/01.opus',
  audioContainer: 'ogg',
  audioCodec: 'opus',
  audioBitrateKbps: 160,
  conversion: null,
  convertedAt: null,
  filedAt: null,
  videoId: null,
  ...overrides,
});

const trackFrom = (rows: MusicTrackFileRow[]): MusicTrack =>
  ({ id: 9, ...musicTrackFileFacts(rows) }) as MusicTrack;

// This suite exists because `audioConversion` leaks or vanishes with no error anywhere (Spec 127,
// REQ-3 REQ-9): the outcome is admin-only, so a resolver that forgets the fresh `isAdmin` read
// hands it to every member; and the field is projected from the same row `musicTrackFileFacts`
// picks, so a select that drops `conversion` or a projection that ignores `convertedAt` makes an
// admin read null for a converted track, or an outcome for a file that is still being converted.
describe('MusicTrackResolver.audioConversion', () => {
  let resolver: MusicTrackResolver;
  let library: { isAdmin: jest.Mock; trackFileFacts: jest.Mock };

  beforeEach(() => {
    library = {
      isAdmin: jest.fn(async (userId: string) => userId === 'admin'),
      trackFileFacts: jest.fn(),
    };
    resolver = new MusicTrackResolver(
      library as unknown as MusicLibraryService,
      {} as MusicLibraryPathsService,
    );
  });

  it.each(['CONVERTED', 'REMUXED', 'KEPT'])(
    'returns %s to an admin and null to a non-admin',
    async (outcome) => {
      const track = trackFrom([
        fileRow({ conversion: outcome, convertedAt: new Date() }),
      ]);

      await expect(resolver.audioConversion(track, ADMIN, {})).resolves.toBe(
        outcome,
      );
      await expect(
        resolver.audioConversion(track, MEMBER, {}),
      ).resolves.toBeNull();
    },
  );

  it('returns null to an admin while the downloaded file has not reached its final format', async () => {
    const track = trackFrom([
      fileRow({ conversion: 'CONVERTED', convertedAt: null }),
    ]);

    await expect(
      resolver.audioConversion(track, ADMIN, {}),
    ).resolves.toBeNull();
  });

  it('returns null to a service principal without reading any user', async () => {
    const track = trackFrom([
      fileRow({ conversion: 'KEPT', convertedAt: new Date() }),
    ]);

    await expect(
      resolver.audioConversion(track, { type: 'service', name: 'worker' }, {}),
    ).resolves.toBeNull();
    expect(library.isAdmin).not.toHaveBeenCalled();
  });

  it('falls back to the file facts when the parent was not projected with them', async () => {
    library.trackFileFacts.mockResolvedValue(
      musicTrackFileFacts([
        fileRow({ conversion: 'REMUXED', convertedAt: new Date() }),
      ]),
    );

    await expect(
      resolver.audioConversion({ id: 9 } as MusicTrack, ADMIN, {}),
    ).resolves.toBe('REMUXED');
  });
});

// This suite exists because `source` tells the album page where a track's file came from: a
// projection that read the live row instead of the one holding the file, or that ignored `videoId`,
// would badge a torrent file as YouTube (or the reverse) with no error anywhere.
describe('MusicTrackResolver.source', () => {
  const resolver = new MusicTrackResolver(
    {} as MusicLibraryService,
    {} as MusicLibraryPathsService,
  );

  it('reads YOUTUBE for a file downloaded from a video', async () => {
    await expect(
      resolver.source(trackFrom([fileRow({ videoId: 'abcdefghijk' })])),
    ).resolves.toBe('YOUTUBE');
  });

  it('reads TORRENT for a file with no video id', async () => {
    await expect(resolver.source(trackFrom([fileRow({})]))).resolves.toBe(
      'TORRENT',
    );
  });

  it('reads null while no row holds a file', async () => {
    await expect(
      resolver.source(
        trackFrom([fileRow({ status: 'QUEUED', relativePath: null })]),
      ),
    ).resolves.toBeNull();
  });

  it('reads the source of the superseded row still holding the file, not the live one', async () => {
    const track = trackFrom([
      fileRow({ id: 1, discardedAt: new Date(), videoId: 'abcdefghijk' }),
      fileRow({ id: 2, status: 'DOWNLOADING', relativePath: null }),
    ]);

    await expect(resolver.source(track)).resolves.toBe('YOUTUBE');
  });
});

// This suite exists because `libraryPath` leaks or lies with no error anywhere (Spec 128, REQ-13):
// it exposes a host path, so a resolver that skips the admin check hands the host layout to every
// member, and a parent projected without `filePath` would read null for a filed track unless the
// resolver falls back to the row. It goes through the real MusicLibraryPathsService and
// MediaRootsService over a mkdtemp root, since the container-to-host translation is the point.
describe('MusicTrackResolver.libraryPath', () => {
  let baseDir: string;
  let resolver: MusicTrackResolver;
  let library: { isAdmin: jest.Mock; trackFilePath: jest.Mock };

  beforeEach(async () => {
    baseDir = await mkdtemp(join(tmpdir(), 'music-track-resolver-'));
    library = {
      isAdmin: jest.fn(async (userId: string) => userId === 'admin'),
      trackFilePath: jest.fn(),
    };
    const paths = new MusicLibraryPathsService(
      {} as PrismaService,
      {} as SettingsService,
      new MediaRootsService([
        {
          id: 'library',
          label: 'Biblioteca',
          hostPath: '/host/library',
          containerPath: baseDir,
        },
      ]),
    );
    resolver = new MusicTrackResolver(
      library as unknown as MusicLibraryService,
      paths,
    );
  });

  afterEach(async () => {
    await rm(baseDir, { recursive: true, force: true });
  });

  const filed = {
    id: 9,
    filePath: 'Music/Metallica/S&M/2-09 Enter Sandman.flac',
  } as MusicTrack;

  it('returns the host path of a filed track to an admin', async () => {
    await expect(resolver.libraryPath(filed, ADMIN, {})).resolves.toBe(
      '/host/library/Music/Metallica/S&M/2-09 Enter Sandman.flac',
    );
  });

  it('returns null to a regular user for the same track', async () => {
    await expect(resolver.libraryPath(filed, MEMBER, {})).resolves.toBeNull();
  });

  it('returns null to an admin while the track has no file in the library', async () => {
    await expect(
      resolver.libraryPath({ id: 9, filePath: null } as MusicTrack, ADMIN, {}),
    ).resolves.toBeNull();
  });

  it('reads filePath from the row when the parent was not projected with it', async () => {
    library.trackFilePath.mockResolvedValue(
      'Music/Daft Punk/Discovery/01 One More Time.opus',
    );

    await expect(
      resolver.libraryPath({ id: 9 } as MusicTrack, ADMIN, {}),
    ).resolves.toBe(
      '/host/library/Music/Daft Punk/Discovery/01 One More Time.opus',
    );
    expect(library.trackFilePath).toHaveBeenCalledWith(9);
  });
});
