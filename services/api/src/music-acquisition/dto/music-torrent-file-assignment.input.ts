import { Field, InputType, Int } from '@nestjs/graphql';
import { IsInt, IsString } from 'class-validator';

// Spec 165, REQ-4
@InputType()
export class MusicTorrentFileAssignmentInput {
  @Field({
    description:
      "A path from the source's unmatched files, relative to the release folder.",
  })
  @IsString()
  path: string;

  @Field(() => Int, {
    description:
      'A MusicTrack id whose row on this source reads not_in_torrent.',
  })
  @IsInt()
  trackId: number;
}
