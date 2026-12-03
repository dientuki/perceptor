import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicTrack } from './music-track.entity';

// Spec 125, REQ-8 REQ-9 REQ-10 REQ-14
@ObjectType()
export class MusicAlbum {
  @Field(() => Int)
  id: number;

  @Field()
  mbid: string;

  @Field()
  title: string;

  artistId: number;

  @Field(() => String, { nullable: true })
  primaryType: string | null;

  @Field(() => [String])
  secondaryTypes: string[];

  @Field(() => String, {
    nullable: true,
    description: 'ISO date, as precise as MusicBrainz has it (YYYY, YYYY-MM or YYYY-MM-DD).',
  })
  firstReleaseDate: string | null;

  @Field(() => Int, { nullable: true })
  year: number | null;

  @Field(() => String, { nullable: true })
  coverUrl: string | null;

  @Field(() => [String])
  genres: string[];

  @Field()
  editionMbid: string;

  @Field(() => String, { nullable: true })
  barcode: string | null;

  @Field()
  inLibrary?: boolean;

  @Field(() => Int, { description: 'How many users other than the caller hold this album. Advisory.' })
  otherOwners?: number;

  @Field(() => [MusicTrack], { description: "Empty until the album's own fetch has finished." })
  tracks?: MusicTrack[];

  // Spec 126, REQ-1
  @Field(() => String)
  status: string;

  @Field(() => Int)
  downloadedTrackCount?: number;
}
