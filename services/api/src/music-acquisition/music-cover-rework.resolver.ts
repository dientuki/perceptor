import { UseGuards } from '@nestjs/common';
import { Mutation, Query, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import { AdminGuard } from '@/auth/guards/admin.guard';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicCoverReworkService } from './music-cover-rework.service';
import { MusicCoverRework } from './entities/music-cover-rework.entity';

// Spec 153, REQ-5 REQ-10 NFR-1
@Resolver()
export class MusicCoverReworkResolver {
  constructor(private readonly reworks: MusicCoverReworkService) {}

  @UseGuards(AdminGuard)
  @Query(() => MusicCoverRework, {
    name: 'musicCoverRework',
    nullable: true,
    description:
      'Administrator only. The latest rework, null when none ever ran.',
  })
  musicCoverRework(): Promise<MusicCoverRework | null> {
    return this.reworks.latest();
  }

  /**
   * AdminGuard is the only thing between a signed-in user and a write to every
   * file Perceptor filed (constitution Article XII, exception 4).
   */
  @UseGuards(AdminGuard)
  @Mutation(() => MusicCoverRework, {
    name: 'startMusicCoverRework',
    description: 'Administrator only.',
  })
  startMusicCoverRework(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicCoverRework> {
    return this.reworks.start(principal.type === 'user' ? principal.id : '');
  }
}
