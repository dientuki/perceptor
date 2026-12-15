import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicReadableNamesService } from './music-readable-names.service';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicReadableNames } from './entities/music-readable-names.entity';
import {
  MusicReadableArtistInput,
  MusicReadableTrackInput,
} from './dto/music-readable-names.input';

// Spec 169, REQ-3 REQ-4
@Resolver()
export class MusicReadableNamesResolver {
  constructor(private readonly names: MusicReadableNamesService) {}

  @Query(() => MusicReadableNames, {
    name: 'musicReadableNames',
    description:
      'REQ-3. Only the Japanese names, tracks in disc and position order; both lists empty when none.',
  })
  musicReadableNames(
    @Args('albumId', { type: () => Int }) albumId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicReadableNames> {
    return this.names.propose(
      albumId,
      principal.type === 'user' ? principal.id : '',
    );
  }

  @Mutation(() => MusicAlbum, {
    name: 'setMusicReadableNames',
    description:
      'REQ-4. Returns the album with its tracks and artists as saved.',
  })
  setMusicReadableNames(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('tracks', { type: () => [MusicReadableTrackInput] })
    tracks: MusicReadableTrackInput[],
    @Args('artists', { type: () => [MusicReadableArtistInput] })
    artists: MusicReadableArtistInput[],
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbum> {
    return this.names.save(
      albumId,
      tracks,
      artists,
      principal.type === 'user' ? principal.id : '',
    );
  }
}
