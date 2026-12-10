import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard } from '@/auth/guards/admin.guard';
import { ALLOW_SERVICE_KEY } from '@/auth/decorators/allow-service.decorator';
import { IS_PUBLIC_KEY } from '@/auth/decorators/public.decorator';
import { MusicCoverReworkResolver } from './music-cover-rework.resolver';

// This suite exists because a missing guard compiles and runs: any signed-in user could rewrite
// every file Perceptor filed, and nothing would fail (Spec 153, AC-9 AC-12). Calling the resolver
// would not catch it, so this reads the metadata Nest attaches to each method.
describe('MusicCoverReworkResolver guard wiring', () => {
  it.each(['musicCoverRework', 'startMusicCoverRework'] as const)(
    '%s is behind AdminGuard and open to no other credential',
    (method) => {
      const handler = MusicCoverReworkResolver.prototype[method];

      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
        AdminGuard,
      );
      expect(Reflect.getMetadata(ALLOW_SERVICE_KEY, handler)).toBeUndefined();
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBeUndefined();
    },
  );
});
