import { Field, Int, ObjectType } from '@nestjs/graphql';
import { SubtitleTranslationStatus } from './subtitle-translation-status.enum';

// Spec 105, REQ-15
@ObjectType()
export class SubtitleTranslation {
  @Field(() => Int)
  id: number;

  @Field(() => SubtitleTranslationStatus)
  status: SubtitleTranslationStatus;

  @Field()
  sourceLanguageIso3: string;

  @Field(() => String, { nullable: true })
  sourceTitle?: string | null;

  @Field()
  targetTag: string;

  @Field(() => Int)
  cuesDone: number;

  @Field(() => Int, {
    nullable: true,
    description: 'Null until the source is staged.',
  })
  cuesTotal?: number | null;

  @Field(() => String, {
    nullable: true,
    description: 'i18n key when status is FAILED, else null.',
  })
  errorKey?: string | null;

  @Field(() => Date)
  createdAt: Date;

  @Field(() => Date, { nullable: true })
  finishedAt?: Date | null;
}
