import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 105, REQ-4
@ObjectType()
export class LlmModelTestResult {
  @Field()
  ok: boolean;

  @Field(() => Int)
  elapsedMs: number;

  @Field(() => String, {
    nullable: true,
    description: "One of REQ-9's keys when ok is false, else null.",
  })
  errorKey?: string | null;
}
