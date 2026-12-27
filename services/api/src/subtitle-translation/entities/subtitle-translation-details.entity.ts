import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 105, REQ-11
@ObjectType()
export class SubtitleTranslationDetails {
  @Field(() => Int)
  id: number;

  @Field({
    description:
      'Absolute container path of the library file (the path stored at request time, REQ-7).',
  })
  filePath: string;

  @Field(() => Int, {
    description: 'The subtitle-relative stream ordinal in filePath (0:s:N).',
  })
  sourceOrdinal: number;

  @Field()
  sourceLanguageIso3: string;

  @Field({
    description:
      'Absolute container path under the downloads root the worker writes the staged source to.',
  })
  stagedSourcePath: string;
}
