import { Field, Int, ObjectType } from '@nestjs/graphql';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { YoutubeAlbumImportState } from './youtube-link-import.entity';

// Spec 161, GraphQL Contract Delta
@ObjectType({
  description:
    'The latest disc playlist of one disc of an album (161 REQ-16 to REQ-18).',
})
export class MusicAlbumDiscYoutubePlaylist {
  @Field(() => Int)
  discNumber: number;

  @Field(() => String)
  youtubePlaylistId: string;

  @Field(() => String)
  youtubeUrl: string;

  @Field(() => YoutubeAlbumImportState, {
    description: 'Same three states as an album import.',
  })
  state: YoutubeAlbumImportState;

  @Field(() => Int, {
    nullable: true,
    description:
      "Set once DONE: the disc's tracks that took a playlist video and were queued (REQ-17).",
  })
  replacedCount: number | null;

  @Field(() => DownloadError, {
    nullable: true,
    description: 'Set when FAILED.',
  })
  lastError: DownloadError | null;

  @Field(() => Date)
  createdAt: Date;
}
