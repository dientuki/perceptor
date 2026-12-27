import { Field, Int, ObjectType } from '@nestjs/graphql';
import { LlmProviderKind } from './llm-provider-kind.enum';
import { LlmModel } from './llm-model.entity';

// Spec 105, REQ-1 REQ-3
@ObjectType({ description: 'Admin-only.' })
export class LlmProvider {
  @Field(() => Int)
  id: number;

  @Field(() => LlmProviderKind)
  kind: LlmProviderKind;

  @Field()
  name: string;

  @Field()
  baseUrl: string;

  @Field()
  enabled: boolean;

  @Field(() => [LlmModel])
  models: LlmModel[];
}
