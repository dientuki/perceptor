import { Field, ObjectType } from '@nestjs/graphql';

// Spec 105, REQ-7 REQ-17
@ObjectType()
export class SubtitleTranslationSource {
  @Field({
    description:
      'Opaque; sent back unchanged in RequestSubtitleTranslationInput.sourceId.',
  })
  id: string;

  @Field(() => String, {
    nullable: true,
    description:
      'Null when the language does not resolve; such a source cannot be requested (REQ-7).',
  })
  languageIso3?: string | null;

  @Field(() => String, { nullable: true })
  title?: string | null;

  @Field({ description: 'The stream codec (subrip, ass, webvtt, mov_text).' })
  codec: string;
}
