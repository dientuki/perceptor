import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 132, T025 REQ-5
@ObjectType({ description: '0.2.0: one album sharing a music torrent.' })
export class MusicTorrentAlbum {
  @Field(() => Int)
  id: number;

  @Field()
  title: string;

  @Field(() => Int)
  trackCount: number;

  @Field({
    description:
      'Already scanned (REQ-7): no folder can be assigned to or taken from it.',
  })
  scanned: boolean;
}
