import { Field, Float, Int, ObjectType } from '@nestjs/graphql';
import { MusicDeviceRebuildState } from './music-device.enums';

// Spec 156, REQ-10
@ObjectType({
  description:
    'From Syncthing. Null fields when Syncthing did not answer (REQ-10).',
})
export class MusicDeviceSyncStatus {
  @Field(() => Boolean)
  reachable: boolean;

  @Field(() => Boolean, { nullable: true })
  connected: boolean | null;

  @Field(() => Date, { nullable: true })
  lastSeenAt: Date | null;

  @Field(() => Float, { nullable: true, description: '0–100.' })
  completion: number | null;

  @Field(() => Float, { nullable: true })
  needBytes: number | null;
}

// Spec 156, REQ-3 REQ-10
@ObjectType()
export class MusicDevice {
  @Field(() => Int)
  id: number;

  @Field(() => String)
  name: string;

  @Field(() => String)
  syncthingDeviceId: string;

  @Field(() => Int, {
    description: 'Files and bytes the rules cover now (REQ-10).',
  })
  fileCount: number;

  @Field(() => Float)
  totalBytes: number;

  @Field(() => MusicDeviceRebuildState)
  rebuildState: MusicDeviceRebuildState;

  @Field(() => Date, { nullable: true })
  lastRebuiltAt: Date | null;

  @Field(() => String, { nullable: true })
  lastErrorKey: string | null;

  @Field(() => Date)
  createdAt: Date;
}

// Spec 156, REQ-2
@ObjectType({
  description:
    "Perceptor's own Syncthing identity (REQ-2). Null deviceId when Syncthing did not answer.",
})
export class MusicSyncServer {
  @Field(() => Boolean)
  reachable: boolean;

  @Field(() => String, { nullable: true })
  deviceId: string | null;
}
