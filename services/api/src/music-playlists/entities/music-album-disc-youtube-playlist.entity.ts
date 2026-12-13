import { Field, Int, ObjectType } from '@nestjs/graphql';
import { YoutubeDiscSegmentReviewRow } from './youtube-disc-segment-review-row.entity';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { YoutubeAlbumImportState } from './youtube-link-import.entity';
import {
  YoutubeDiscSegmentSource,
  YoutubePlaylistReadKind,
} from './youtube-playlist-read.entity';

// Spec 161, GraphQL Contract Delta
@ObjectType({
  description:
    'The latest disc playlist of one disc of an album (161 REQ-16 to REQ-18).',
})
export class MusicAlbumDiscYoutubePlaylist {
  @Field(() => Int)
  discNumber: number;

  // Spec 162, GraphQL Contract Delta
  @Field(() => YoutubePlaylistReadKind, {
    description:
      "PLAYLIST for 161's disc playlist, DISC_VIDEO for a full-album video.",
  })
  kind: YoutubePlaylistReadKind;

  @Field(() => YoutubeDiscSegmentSource, {
    nullable: true,
    description: 'DISC_VIDEO only, once paired or confirmed.',
  })
  segmentSource: YoutubeDiscSegmentSource | null;

  @Field(() => Int, {
    nullable: true,
    description: "DISC_VIDEO only: the video's length, for the warning.",
  })
  videoDurationMs: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      "DISC_VIDEO only, AWAITING_CONFIRMATION: the sum of the disc's catalog durations.",
  })
  tracksDurationMs: number | null;

  // Spec 162, REQ-17 REQ-20
  @Field(() => [YoutubeDiscSegmentReviewRow], {
    nullable: true,
    description:
      'DISC_VIDEO only (0.4.0): the proposed segments, one per track in order. Filled in AWAITING_REVIEW (as REQ-4 read them) and AWAITING_CONFIRMATION (by catalog durations); null otherwise.',
  })
  reviewSegments: YoutubeDiscSegmentReviewRow[] | null;

  @Field(() => Boolean, {
    description:
      'DISC_VIDEO only (0.4.0): true when the segments cut were confirmed from the review table.',
  })
  segmentsReviewed: boolean;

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
