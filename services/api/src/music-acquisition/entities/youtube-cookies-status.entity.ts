import { ObjectType, Field } from '@nestjs/graphql';

// Spec 126, REQ-14
@ObjectType()
export class YoutubeCookiesStatus {
  @Field()
  configured: boolean;

  @Field(() => Date, { nullable: true })
  uploadedAt: Date | null;
}
