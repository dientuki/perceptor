import { Field, Float, Int, ObjectType } from '@nestjs/graphql';

// Spec 131, REQ-6
@ObjectType()
export class MusicTorrentFile {
  @Field({
    description: "Relative to the torrent's root, as qBittorrent lists it.",
  })
  path: string;

  @Field(() => Float)
  sizeBytes: number;

  @Field()
  audio: boolean;

  @Field()
  selected: boolean;

  // Spec 132, REQ-6
  @Field(() => Int, {
    nullable: true,
    description:
      'Album this file is assigned to by folder (REQ-6); null when unassigned.',
  })
  albumId: number | null;

  @Field(() => String, {
    nullable: true,
    description: "That album's title; null when unassigned.",
  })
  albumTitle: string | null;
}
