import { ObjectType, Field, Int } from '@nestjs/graphql';
import { GraphQLISODateTime } from '@nestjs/graphql';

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

  @Field(() => String, { nullable: true })
  recordingMbid: string | null;

  @Field(() => String, { nullable: true })
  releaseMbid: string | null;

  @Field(() => String, { nullable: true })
  releaseGroupMbid: string | null;

  @Field(() => [String])
  artistMbids: string[];

  @Field(() => String, { nullable: true })
  albumArtistMbid: string | null;

  // Spec 154, REQ-15
  @Field(() => [String], {
    description:
      'One entry per separated artist, credit order (REQ-15). Empty writes no ARTISTS.',
  })
  artists: string[];

  // Spec 136, REQ-1 REQ-2
  @Field(() => String, {
    nullable: true,
    description: '`youtube` or `torrent`; null when the source is unknown (written as PERCEPTOR_PROVIDER).',
  })
  provenanceProvider: string | null;

  @Field(() => String, {
    nullable: true,
    description:
      'Already built per REQ-2: a YouTube watch URL or a path relative to the downloads root; null = omit.',
  })
  provenanceSource: string | null;

  @Field(() => GraphQLISODateTime, {
    nullable: true,
    description: 'When the final format was produced; null = omit (written as PERCEPTOR_ENCODED_AT).',
  })
  provenanceEncodedAt: Date | null;

  @Field(() => String, {
    nullable: true,
    description: 'Already formatted per REQ-3; null = omit (written as PERCEPTOR_SOURCE_QUALITY).',
  })
  provenanceSourceQuality: string | null;
}
