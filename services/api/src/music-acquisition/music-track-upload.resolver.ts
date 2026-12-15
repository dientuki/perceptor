import { Args, Int, Mutation, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicTrackUploadSession } from './entities/music-track-upload-session.entity';
import { MusicTrackUploadService } from './music-track-upload.service';

function callerId(principal: AuthPrincipal): string {
  return principal.type === 'user' ? principal.id : '';
}

// Spec 170, REQ-5
@Resolver(() => MusicTrackUploadSession)
export class MusicTrackUploadResolver {
  constructor(private readonly uploads: MusicTrackUploadService) {}

  @Mutation(() => MusicTrackUploadSession, {
    name: 'startMusicTrackUpload',
    description:
      'Opens a one-file upload session for one track and mints its tus ticket (REQ-5). Supersedes an unfinished session of the same track (REQ-12). Refused without force when the track holds a library file (REQ-9).',
  })
  startMusicTrackUpload(
    @Args('trackId', { type: () => Int }) trackId: number,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicTrackUploadSession> {
    return this.uploads.start(trackId, force ?? false, callerId(principal));
  }
}
