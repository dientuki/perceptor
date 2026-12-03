import { ERROR_KEYS } from '@/i18n/error-keys';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicTorrentService } from './music-torrent.service';
import { MusicTorrentServiceResolver } from './music-torrent-service.resolver';
import { errorKeyOf } from './testing/music-harness';

// This suite exists because `@AllowService()` widens the global guard rather than narrowing it
// (Spec 054; Spec 131, Contract Delta): without the explicit principal check, any signed-in user
// could post `musicTorrentScanned` with invented files and have `api` match, convert and file
// them into the library as the album's tracks, with no error anywhere.
describe('MusicTorrentServiceResolver', () => {
  const user: AuthPrincipal = {
    type: 'user',
    id: 'user-1',
    username: 'someone',
    jti: 'session',
  };
  const worker: AuthPrincipal = { type: 'service', name: 'worker' };
  const torrents = {
    scanDetails: jest
      .fn()
      .mockResolvedValue({ mediaSourceId: 1, inputDir: '/d', files: [] }),
    scanStarted: jest.fn().mockResolvedValue(true),
    scanned: jest.fn().mockResolvedValue(true),
    scanFailed: jest.fn().mockResolvedValue(true),
  };
  const resolver = new MusicTorrentServiceResolver(
    torrents as unknown as MusicTorrentService,
  );

  beforeEach(() => jest.clearAllMocks());

  const refusal = (call: () => Promise<unknown>) => {
    try {
      void call();
    } catch (error) {
      return errorKeyOf(error);
    }
    throw new Error('expected a synchronous refusal');
  };

  it('refuses each of the four operations to a signed-in user with auth.unauthenticated', () => {
    expect(refusal(() => resolver.musicTorrentScanDetails(user, 1))).toBe(
      ERROR_KEYS.AUTH_UNAUTHENTICATED,
    );
    expect(refusal(() => resolver.musicTorrentScanStarted(user, 1))).toBe(
      ERROR_KEYS.AUTH_UNAUTHENTICATED,
    );
    expect(refusal(() => resolver.musicTorrentScanned(user, 1, []))).toBe(
      ERROR_KEYS.AUTH_UNAUTHENTICATED,
    );
    expect(
      refusal(() =>
        resolver.musicTorrentScanFailed(user, 1, ERROR_KEYS.MUSIC_SCAN_FAILED),
      ),
    ).toBe(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    Object.values(torrents).forEach((fn) => expect(fn).not.toHaveBeenCalled());
  });

  it('passes the service principal through', async () => {
    await expect(resolver.musicTorrentScanned(worker, 1, [])).resolves.toBe(
      true,
    );
    expect(torrents.scanned).toHaveBeenCalledWith(1, []);
  });
});
