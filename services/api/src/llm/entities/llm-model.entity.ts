import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 105, REQ-2 REQ-3
@ObjectType({ description: 'Admin-only.' })
export class LlmModel {
  @Field(() => Int)
  id: number;

  @Field(() => Int)
  providerId: number;

  @Field()
  model: string;

  @Field(() => String, { nullable: true })
  label?: string | null;

  @Field({
    description: 'REQ-2. True for at most one model in the installation.',
  })
  inUse: boolean;
}
