import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 170, REQ-5
@ObjectType()
export class MusicTrackUploadSession {
  @Field(() => Int)
  mediaSourceId: number;

  @Field(() => Int)
  trackId: number;

  @Field(() => String, {
    description:
      'One-time tus ticket for this session, as `UploadTicket.token`.',
  })
  token: string;

  @Field(() => Date)
  expiresAt: Date;
}
