import {
  Field,
  InputType,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import {
  YoutubeDiscSegmentSource,
  YoutubePlaylistReadKind,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

// Spec 161, GraphQL Contract Delta
registerEnumType(YoutubePlaylistReadKind, { name: 'YoutubePlaylistReadKind' });

// Spec 162, GraphQL Contract Delta
registerEnumType(YoutubeDiscSegmentSource, {
  name: 'YoutubeDiscSegmentSource',
});

export { YoutubePlaylistReadKind, YoutubeDiscSegmentSource };

// Spec 161, GraphQL Contract Delta
@ObjectType()
export class YoutubePlaylistReadDetails {
  @Field(() => Int)
  id: number;

  @Field(() => String, {
    description:
      'The id as pasted: a playlist id, or an MPREb_ album browse id music resolves itself.',
  })
  youtubeReference: string;

  @Field(() => YoutubePlaylistReadKind)
  kind: YoutubePlaylistReadKind;

  @Field(() => Int)
  maxEntries: number;
}

// Spec 161, GraphQL Contract Delta
@InputType()
export class YoutubePlaylistEntryInput {
  @Field(() => Int)
  @IsInt()
  position: number;

  @Field(() => String)
  @IsString()
  videoId: string;

  @Field(() => String)
  @IsString()
  title: string;

  @Field(() => String)
  @IsString()
  artistLine: string;

  @Field(() => Boolean, {
    description:
      'True when artistLine is a YouTube Music artist, false when it is the uploading channel (REQ-10).',
  })
  @IsBoolean()
  artistIsMusicArtist: boolean;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  durationMs?: number | null;
}

// Spec 161, GraphQL Contract Delta
@InputType()
export class YoutubePlaylistReadInput {
  @Field(() => String)
  @IsString()
  youtubePlaylistId: string;

  @Field(() => String)
  @IsString()
  title: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  ownerName?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  coverUrl?: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Album links only (REQ-3).',
  })
  @IsOptional()
  @IsString()
  albumTitle?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  albumArtist?: string | null;

  @Field(() => [YoutubePlaylistEntryInput])
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => YoutubePlaylistEntryInput)
  entries: YoutubePlaylistEntryInput[];

  @Field(() => Boolean)
  @IsBoolean()
  truncated: boolean;
}

// Spec 162, GraphQL Contract Delta
@InputType()
export class YoutubeVideoChapterInput {
  @Field(() => String)
  @IsString()
  title: string;

  @Field(() => Int)
  @IsInt()
  startMs: number;
}

// Spec 162, GraphQL Contract Delta
@InputType()
export class YoutubeVideoReadInput {
  @Field(() => String)
  @IsString()
  youtubeVideoId: string;

  @Field(() => String)
  @IsString()
  title: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  channelName?: string | null;

  @Field(() => Int)
  @IsInt()
  durationMs: number;

  @Field(() => Boolean)
  @IsBoolean()
  isLive: boolean;

  @Field(() => [YoutubeVideoChapterInput])
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => YoutubeVideoChapterInput)
  chapters: YoutubeVideoChapterInput[];

  @Field(() => String)
  @IsString()
  description: string;
}
