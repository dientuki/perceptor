import { Field, ObjectType } from '@nestjs/graphql';

// Spec 105, REQ-20
@ObjectType({
  description:
    'Admin-only (REQ-20). One rule per line, "from -> to (note)"; an empty string is no rules.',
})
export class TranslationRules {
  @Field()
  vocabulary: string;

  @Field()
  grammar: string;

  @Field({
    description:
      "Perceptor's own rules, read-only, shown beside the administrator's.",
  })
  baseVocabulary: string;

  @Field()
  baseGrammar: string;
}
