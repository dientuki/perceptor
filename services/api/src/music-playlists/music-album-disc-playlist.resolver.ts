import { UseGuards } from '@nestjs/common';
import {
  Args,
  Int,
  Mutation,
  Parent,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicAlbumDiscPlaylistService } from './music-album-disc-playlist.service';
import { YoutubeDiscSegmentInput } from './dto/youtube-disc-segment.input';
import { MusicAlbumDiscYoutubePlaylist } from './entities/music-album-disc-youtube-playlist.entity';

// Spec 161, GraphQL Contract Delta
@Resolver(() => MusicAlbum)
export class MusicAlbumDiscPlaylistResolver {
  constructor(private readonly discs: MusicAlbumDiscPlaylistService) {}

  @UseGuards(JwtAuthGuard)
  @Mutation(() => MusicAlbumDiscYoutubePlaylist, {
    description:
      'A YouTube playlist link that replaces one disc of an album (REQ-16, REQ-17). Any owner. Queues the read and returns at once, READING. force: the user accepted the replacement warning (087); without it a disc holding files or work in flight is refused with error.music.album_replace_required.',
  })
  setMusicAlbumDiscYoutubePlaylist(
    @CurrentUser() principal: AuthPrincipal,
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('discNumber', { type: () => Int }) discNumber: number,
    @Args('url') url: string,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean | null,
  ): Promise<MusicAlbumDiscYoutubePlaylist> {
    return this.discs.set(
      albumId,
      discNumber,
      url,
      force ?? false,
      principal.type === 'user' ? principal.id : '',
    );
  }

  // Spec 162, REQ-6
  @UseGuards(JwtAuthGuard)
  @Mutation(() => MusicAlbumDiscYoutubePlaylist, {
    description:
      'REQ-6: accept cutting by catalog durations. Any owner. Re-runs REQ-2\'s checks.',
  })
  confirmMusicAlbumDiscVideoDurations(
    @CurrentUser() principal: AuthPrincipal,
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('discNumber', { type: () => Int }) discNumber: number,
  ): Promise<MusicAlbumDiscYoutubePlaylist> {
    return this.discs.confirmDurations(
      albumId,
      discNumber,
      principal.type === 'user' ? principal.id : '',
    );
  }

  // Spec 162, REQ-19
  @UseGuards(JwtAuthGuard)
  @Mutation(() => MusicAlbumDiscYoutubePlaylist, {
    description:
      "0.4.0, REQ-19: cut with these segments, one per track in order. Accepted while the disc's latest read is AWAITING_REVIEW or AWAITING_CONFIRMATION. Any owner. Re-runs REQ-2's checks.",
  })
  confirmMusicAlbumDiscVideoSegments(
    @CurrentUser() principal: AuthPrincipal,
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('discNumber', { type: () => Int }) discNumber: number,
    @Args('segments', { type: () => [YoutubeDiscSegmentInput] })
    segments: YoutubeDiscSegmentInput[],
    @Args('acceptOutOfWindow', {
      type: () => Boolean,
      nullable: true,
      defaultValue: false,
    })
    acceptOutOfWindow: boolean | null,
  ): Promise<MusicAlbumDiscYoutubePlaylist> {
    return this.discs.confirmSegments(
      albumId,
      discNumber,
      segments,
      acceptOutOfWindow ?? false,
      principal.type === 'user' ? principal.id : '',
    );
  }

  // Spec 162, REQ-6 REQ-13
  @UseGuards(JwtAuthGuard)
  @Mutation(() => Boolean, {
    description:
      'REQ-6 / REQ-13: drop a FAILED or AWAITING_CONFIRMATION disc read. Any owner. Changes no track.',
  })
  dismissMusicAlbumDiscYoutubePlaylist(
    @CurrentUser() principal: AuthPrincipal,
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('discNumber', { type: () => Int }) discNumber: number,
  ): Promise<boolean> {
    return this.discs.dismiss(
      albumId,
      discNumber,
      principal.type === 'user' ? principal.id : '',
    );
  }

  @ResolveField(() => [MusicAlbumDiscYoutubePlaylist], {
    description:
      'The latest disc playlist per disc, ascending by disc; [] when none (REQ-18). Any owner.',
  })
  discYoutubePlaylists(
    @Parent() album: MusicAlbum,
  ): Promise<MusicAlbumDiscYoutubePlaylist[]> {
    return this.discs.list(album.id);
  }
}
