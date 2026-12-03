import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 131, REQ-7
@ObjectType({ description: 'Service principal only (REQ-7).' })
export class MusicTorrentScanDetails {
  @Field(() => Int)
  mediaSourceId: number;

  @Field({
    description:
      'Resolved container directory of the source inside the downloads root.',
  })
  inputDir: string;

  @Field(() => [String], {
    description: 'Selected audio files and .cue files, relative to `inputDir`.',
  })
  files: string[];
}
