import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicTrackDetailsService } from './music-track-details.service';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';
import { MusicTrackArtistInput } from './dto/music-track-details.input';

// Spec 173, REQ-3 REQ-4 REQ-5 REQ-6
@Resolver()
export class MusicTrackDetailsResolver {
  constructor(private readonly details: MusicTrackDetailsService) {}

  @Query(() => [MusicArtist], {
    name: 'musicArtistChoices',
    description:
      'REQ-3. At most 20, exact name match first. Fewer than 2 characters returns an empty list.',
  })
  musicArtistChoices(@Args('query') query: string): Promise<MusicArtist[]> {
    return this.details.artistChoices(query);
  }

  @Mutation(() => MusicTrack, {
    name: 'setMusicTrackDetails',
    description:
      'REQ-4, REQ-5, REQ-6. Saves both fields at once. `title` follows setMusicReadableNames: null, empty or equal to the catalog title removes the hand title. `artists` null removes the hand list (REQ-6); otherwise 1 to 10 entries, stored in the given order.',
  })
  setMusicTrackDetails(
    @Args('trackId', { type: () => Int }) trackId: number,
    @Args('title', { type: () => String, nullable: true })
    title: string | null | undefined,
    @Args('artists', { type: () => [MusicTrackArtistInput], nullable: true })
    artists: MusicTrackArtistInput[] | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicTrack> {
    return this.details.save(
      trackId,
      title,
      artists,
      principal.type === 'user' ? principal.id : '',
    );
  }
}
