import { ObjectType, Field, Int } from '@nestjs/graphql';
import { CalendarEntryKind } from './calendar-entry-kind.enum';
import { MovieReleaseType } from '@/movies/entities/movie-release-type.enum';

@ObjectType()
export class CalendarEntry {
  @Field(() => CalendarEntryKind)
  kind: CalendarEntryKind;

  @Field(() => Int, {
    description:
      'Movie.id for MOVIE/SHORT, Show.id for EPISODES — the id the detail route takes.',
  })
  mediaId: number;

  @Field({ description: 'Film title, or the series title for EPISODES.' })
  title: string;

  @Field({
    description: 'Release day, YYYY-MM-DD, no time or timezone component.',
  })
  date: string;

  @Field({
    description:
      'One of the eight normalized pipeline statuses (043); for EPISODES, the group status (REQ-7).',
  })
  status: string;

  @Field(() => Int, {
    nullable: true,
    description: 'Null unless kind is EPISODES.',
  })
  seasonNumber?: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Null unless kind is EPISODES. Lowest episode number in the group.',
  })
  firstEpisodeNumber?: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Null unless kind is EPISODES. Highest episode number in the group; equal to firstEpisodeNumber for a single episode.',
  })
  lastEpisodeNumber?: number | null;

  @Field(() => String, {
    nullable: true,
    description:
      'Null unless kind is EPISODES and the group holds exactly one episode.',
  })
  episodeTitle?: string | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Null unless kind is EPISODES. Number of episodes in the group (not derivable from the span when numbers have gaps).',
  })
  episodeCount?: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Null unless kind is EPISODES. Number of episodes in the group whose status is COMPLETED (REQ-7b).',
  })
  completedCount?: number | null;

  // Spec 093, REQ-6
  @Field(() => [MovieReleaseType], {
    nullable: true,
    description:
      "Null unless kind is MOVIE or SHORT. The release types whose date is this entry's day, ordered THEATRICAL, DIGITAL, PHYSICAL. Empty when the film has no typed date and the entry sits on releaseDate (093 REQ-6).",
  })
  releaseTypes?: MovieReleaseType[] | null;

  // Spec 145, REQ-12
  @Field(() => String, {
    nullable: true,
    description: "Null unless kind is ALBUM. The album's artist name.",
  })
  artistName?: string | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Null unless kind is ALBUM. MusicArtist.id, for the artist page link.',
  })
  artistId?: number | null;

  @Field(() => Boolean, {
    nullable: true,
    description:
      'Null unless kind is ALBUM. True when the caller owns the album.',
  })
  inLibrary?: boolean | null;
}
