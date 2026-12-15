import { Resolver, Query, Mutation, Args, Int } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { Download } from '@/downloads/entities/download.entity';
import { MusicTrack } from '@/music/entities/music-track.entity';
import { MusicTrackCandidate } from './entities/music-track-candidate.entity';
import { MusicAcquisitionService } from './music-acquisition.service';

function callerId(principal: AuthPrincipal): string {
  return principal.type === 'user' ? principal.id : '';
}

// Spec 126, REQ-2 REQ-6 REQ-8; Spec 131, REQ-10
@Resolver()
export class MusicAcquisitionResolver {
  constructor(private readonly acquisition: MusicAcquisitionService) {}

  @Query(() => [MusicTrackCandidate], { name: 'musicTrackCandidates' })
  musicTrackCandidates(
    @Args('trackId', { type: () => Int }) trackId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicTrackCandidate[]> {
    return this.acquisition.candidates(trackId, callerId(principal));
  }

  @Mutation(() => Download, { name: 'acquireMusicAlbum' })
  acquireMusicAlbum(
    @Args('albumId', { type: () => Int }) albumId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    return this.acquisition.acquireAlbum(albumId, callerId(principal), true);
  }

  @Mutation(() => Download, { name: 'acquireMusicTrack' })
  acquireMusicTrack(
    @Args('trackId', { type: () => Int }) trackId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    return this.acquisition.acquireTrack(trackId, callerId(principal));
  }

  @Mutation(() => [Download], {
    name: 'acquireMusicArtist',
    description:
      'One Download per album that had something to acquire; empty when nothing was missing.',
  })
  acquireMusicArtist(
    @Args('artistId', { type: () => Int }) artistId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download[]> {
    return this.acquisition.acquireArtist(artistId, callerId(principal), true);
  }

  @Mutation(() => MusicTrack, {
    name: 'setMusicTrackYoutube',
    description:
      '`youtube` is a video id, a youtube.com/watch, youtu.be or music.youtube.com link.',
  })
  setMusicTrackYoutube(
    @Args('trackId', { type: () => Int }) trackId: number,
    @Args('youtube', { type: () => String }) youtube: string,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicTrack> {
    return this.acquisition.setYoutube(
      trackId,
      youtube,
      callerId(principal),
      force ?? false,
    );
  }

  @Mutation(() => Download, { name: 'musicTrackDownloadRetry' })
  musicTrackDownloadRetry(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    return this.acquisition.retry(id, callerId(principal));
  }

  @Mutation(() => Download, { name: 'musicTrackDownloadDiscard' })
  musicTrackDownloadDiscard(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    return this.acquisition.discard(id, callerId(principal));
  }
}
