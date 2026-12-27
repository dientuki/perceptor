import { Field, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { MusicAlbumGainOutcome, MusicLoudnessOutcome } from '@prisma/client';

// Spec 178, NFR-1 REQ-8
registerEnumType(MusicLoudnessOutcome, {
  name: 'MusicLoudnessOutcome',
  description: 'How the loudness measurement of a filed track ended (178).',
  valuesMap: {
    WRITTEN: {
      description: 'Measured, and the track gain is in the file.',
    },
    SILENT: {
      description:
        'Measured; too quiet for a gain, so none was written (REQ-8).',
    },
    FAILED: {
      description:
        'Not measured, or a value the tag cannot hold; none was written (NFR-1).',
    },
  },
});
registerEnumType(MusicAlbumGainOutcome, { name: 'MusicAlbumGainOutcome' });

// Spec 178, REQ-6 REQ-8
@ObjectType()
export class MusicAlbumGainFile {
  @Field(() => Int)
  trackId: number;

  @Field({ description: 'Relative to `outputRoot`, extension included.' })
  relativePath: string;

  @Field({
    description:
      'True: checked and measured with the album, never written (REQ-8).',
  })
  silent: boolean;
}

// Spec 178, REQ-6 REQ-10
@ObjectType()
export class MusicAlbumGainDetails {
  @Field(() => Int)
  id: number;

  @Field({ description: 'Resolved container path of the destinations root.' })
  outputRoot: string;

  @Field(() => [MusicAlbumGainFile], {
    description: 'Every track of the album, in playing order.',
  })
  files: MusicAlbumGainFile[];
}
