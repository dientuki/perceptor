import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 156, REQ-6 REQ-8
@ObjectType({
  description:
    'Worker only (service token). What one rebuild must make the device folder hold.',
})
export class MusicDeviceRebuildFile {
  @Field(() => String, { description: 'Library file, relative to outputRoot.' })
  libraryPath: string;

  @Field(() => String, {
    description: 'Target inside the device folder, relative to it.',
  })
  devicePath: string;
}

@ObjectType()
export class MusicDeviceRebuildPlaylist {
  @Field(() => String, {
    description:
      'File name at the device folder root, already made safe and unique.',
  })
  fileName: string;

  @Field(() => [String], {
    description: 'Paths relative to the device folder, in playlist order.',
  })
  entries: string[];
}

@ObjectType()
export class MusicDeviceRebuildDetails {
  @Field(() => Int)
  rebuildId: number;

  @Field(() => String)
  outputRoot: string;

  @Field(() => String, {
    description: 'The device folder, relative to outputRoot.',
  })
  deviceFolder: string;

  @Field(() => Boolean, {
    description:
      'True only for a removed device: after emptying the folder, remove it too (REQ-9).',
  })
  deleteFolder: boolean;

  @Field(() => [MusicDeviceRebuildFile])
  files: MusicDeviceRebuildFile[];

  @Field(() => [MusicDeviceRebuildPlaylist])
  playlists: MusicDeviceRebuildPlaylist[];
}
