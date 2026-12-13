import { ERROR_KEYS } from '@/i18n/error-keys';
import type { AuthPrincipal } from '@/auth/auth.types';
import { errorKeyOf } from '@/music-acquisition/testing/music-harness';
import { DownloadsResolver } from './downloads.resolver';
import { DownloadsService } from './downloads.service';

// This suite exists because `@AllowService()` widens the global guard rather than narrowing it
// (Spec 054; Spec 135, REQ-1): without the explicit principal check, any signed-in user could
// post `torrentCompleted` with a hash read off /downloads and mark another user's half-downloaded
// source finished, with no error anywhere.
describe('DownloadsResolver.torrentCompleted', () => {
  const user: AuthPrincipal = {
    type: 'user',
    id: 'user-1',
    username: 'someone',
    jti: 'session',
  };
  const hook: AuthPrincipal = { type: 'service', name: 'torrent' };
  const downloads = {
    handleHookCompletion: jest
      .fn()
      .mockResolvedValue('encolado: mediaSource 1'),
    handleTorrentCompleted: jest.fn(),
  };
  const resolver = new DownloadsResolver(
    downloads as unknown as DownloadsService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('refuses a signed-in user with auth.unauthenticated before reaching the service', () => {
    let key: string | undefined;
    try {
      void resolver.torrentCompleted(user, 'hash-1');
    } catch (error) {
      key = errorKeyOf(error);
    }

    expect(key).toBe(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    expect(downloads.handleHookCompletion).not.toHaveBeenCalled();
    expect(downloads.handleTorrentCompleted).not.toHaveBeenCalled();
  });

  it('passes the service principal through to the verifying hook path', async () => {
    await expect(resolver.torrentCompleted(hook, 'hash-1')).resolves.toBe(
      'encolado: mediaSource 1',
    );
    expect(downloads.handleHookCompletion).toHaveBeenCalledWith('hash-1');
    expect(downloads.handleTorrentCompleted).not.toHaveBeenCalled();
  });
});
