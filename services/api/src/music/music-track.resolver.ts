import { Resolver, ResolveField, Parent, Int, Context } from '@nestjs/graphql';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicLibraryService } from './music-library.service';
import { MusicTrack } from './entities/music-track.entity';

const ADMIN_MEMO_KEY = 'musicTrackAdminMemo';

// Spec 126, REQ-5 REQ-6
@Resolver(() => MusicTrack)
export class MusicTrackResolver {
  constructor(private readonly library: MusicLibraryService) {}

  @ResolveField(() => String, { nullable: true })
  async audioContainer(@Parent() track: MusicTrack) {
    if (track.audioContainer !== undefined) return track.audioContainer;
    return (await this.library.trackFileFacts(track.id)).audioContainer;
  }

  @ResolveField(() => String, { nullable: true })
  async audioCodec(@Parent() track: MusicTrack) {
    if (track.audioCodec !== undefined) return track.audioCodec;
    return (await this.library.trackFileFacts(track.id)).audioCodec;
  }

  @ResolveField(() => Int, { nullable: true })
  async audioBitrateKbps(@Parent() track: MusicTrack) {
    if (track.audioBitrateKbps !== undefined) return track.audioBitrateKbps;
    return (await this.library.trackFileFacts(track.id)).audioBitrateKbps;
  }

  @ResolveField(() => DownloadError, { nullable: true })
  async lastError(@Parent() track: MusicTrack) {
    if (track.lastError !== undefined) return track.lastError;
    return (await this.library.trackFileFacts(track.id)).lastError;
  }

  // Spec 127, REQ-3 REQ-9
  @ResolveField(() => String, {
    nullable: true,
    description:
      'How the current file reached its final format: CONVERTED, REMUXED or KEPT. Null while no final\nfile exists. Admin-only; null for other callers.',
  })
  async audioConversion(
    @Parent() track: MusicTrack,
    @CurrentUser() principal: AuthPrincipal,
    @Context() context: Record<string, unknown>,
  ): Promise<string | null> {
    if (!(await this.callerIsAdmin(principal, context))) return null;
    if (track.conversion !== undefined) return track.conversion;
    return (await this.library.trackFileFacts(track.id)).conversion;
  }

  private callerIsAdmin(principal: AuthPrincipal, context: Record<string, unknown>): Promise<boolean> {
    if (principal?.type !== 'user') return Promise.resolve(false);
    let memo = context[ADMIN_MEMO_KEY] as Map<string, Promise<boolean>> | undefined;
    if (!memo) {
      memo = new Map();
      context[ADMIN_MEMO_KEY] = memo;
    }
    let cached = memo.get(principal.id);
    if (!cached) {
      cached = this.library.isAdmin(principal.id);
      memo.set(principal.id, cached);
    }
    return cached;
  }
}
