import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard } from '@/auth/guards/admin.guard';
import { ALLOW_SERVICE_KEY } from '@/auth/decorators/allow-service.decorator';
import { IS_PUBLIC_KEY } from '@/auth/decorators/public.decorator';
import { MusicCoverCheckResolver } from './music-cover-check.resolver';

// This suite exists because a missing guard compiles and runs: any signed-in user could start a read
// of the whole library, and nothing would fail (Spec 182, REQ-7).
describe('MusicCoverCheckResolver guard wiring', () => {
  it.each(['musicCoverCheck', 'startMusicCoverCheck'] as const)(
    '%s is behind AdminGuard and open to no other credential',
    (method) => {
      const handler = MusicCoverCheckResolver.prototype[method];

      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
        AdminGuard,
      );
      expect(Reflect.getMetadata(ALLOW_SERVICE_KEY, handler)).toBeUndefined();
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBeUndefined();
    },
  );
});
