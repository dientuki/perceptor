import { Field, Int, ObjectType } from '@nestjs/graphql';
import { MusicDeviceRuleKind } from './music-device.enums';

// Spec 156, REQ-4
@ObjectType()
export class MusicDeviceRule {
  @Field(() => Int)
  id: number;

  @Field(() => MusicDeviceRuleKind)
  kind: MusicDeviceRuleKind;

  artistId: number | null;
  albumId: number | null;
  playlistId: number | null;

  @Field(() => Date)
  createdAt: Date;
}
