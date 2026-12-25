import { Field, InputType } from '@nestjs/graphql';
import { IsBoolean, IsEnum, IsString } from 'class-validator';
import { LlmProviderKind } from '../entities/llm-provider-kind.enum';

// Spec 105, REQ-1
@InputType()
export class LlmProviderInput {
  @Field(() => LlmProviderKind)
  @IsEnum(LlmProviderKind)
  kind: LlmProviderKind;

  @Field()
  @IsString()
  name: string;

  @Field()
  @IsString()
  baseUrl: string;

  @Field()
  @IsBoolean()
  enabled: boolean;
}
