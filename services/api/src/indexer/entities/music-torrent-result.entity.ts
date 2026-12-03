import { Field, Float, Int, ObjectType } from '@nestjs/graphql';
import { TorrentLink } from './torrent-result.entity';
import { MusicReleaseFormat } from './music-release-format.enum';

// Spec 131, REQ-2 REQ-3
@ObjectType()
export class MusicTorrentResult {
  @Field() id: string;

  @Field(() => String, { nullable: true })
  infoHash: string | null;

  @Field(() => String, { nullable: true })
  title: string | null;

  @Field(() => Float, { nullable: true })
  size: number | null;

  @Field(() => Int) seeders: number;
  @Field(() => Int) leechers: number;

  @Field(() => [TorrentLink]) items: TorrentLink[];
  @Field(() => [TorrentLink]) infoUrl: TorrentLink[];

  @Field(() => MusicReleaseFormat) format: MusicReleaseFormat;

  @Field({ description: 'Title names more than one album (REQ-3).' })
  pack: boolean;

  @Field() candidate: boolean;

  @Field(() => Int, {
    nullable: true,
    description: '1-based among candidates; null when `candidate` is false.',
  })
  candidateRank: number | null;
}
