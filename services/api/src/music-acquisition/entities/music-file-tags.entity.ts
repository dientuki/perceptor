import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 128, REQ-7 REQ-8
@ObjectType({ description: 'Service-only. Every field the worker writes (REQ-7); null or empty means omit.' })
export class MusicFileTags {
  @Field()
  title: string;

  @Field()
  artist: string;

  @Field()
  albumArtist: string;

  @Field()
  album: string;

  @Field(() => Int)
  trackNumber: number;

  @Field(() => Int)
  trackTotal: number;

  @Field(() => Int)
  discNumber: number;

  @Field(() => Int)
  discTotal: number;

  @Field(() => Int, { nullable: true })
  year: number | null;

  @Field(() => [String], { description: 'Most-voted first, at most three.' })
  genres: string[];

  @Field(() => String, { nullable: true })
  isrc: string | null;

  @Field()
  compilation: boolean;

  @Field()
  recordingMbid: string;

  @Field()
  releaseMbid: string;

  @Field()
  releaseGroupMbid: string;

  @Field(() => [String])
  artistMbids: string[];

  @Field()
  albumArtistMbid: string;
}
