import { ObjectType, Field, Int } from '@nestjs/graphql';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { MusicTrackArtist } from './music-track-artist.entity';

// Spec 125, REQ-9
@ObjectType()
export class MusicTrack {
  @Field(() => Int)
  id: number;

  @Field(() => String, { nullable: true })
  recordingMbid: string | null;

  @Field(() => Int)
  discNumber: number;

  @Field(() => Int)
  position: number;

  @Field()
  title: string;

  @Field(() => Int, { nullable: true, description: 'Milliseconds.' })
  durationMs: number | null;

  // Spec 126, REQ-1 REQ-5 REQ-6
  @Field(() => String)
  status: string;

  @Field(() => String, {
    nullable: true,
    description:
      'YouTube video id of the current match or the hand-picked one; null before matching.',
  })
  youtubeVideoId: string | null;

  @Field({
    description:
      'True when the current video was picked or pasted by a user (REQ-6).',
  })
  youtubeChosenByUser: boolean;

  // Spec 162, REQ-10
  @Field(() => Int, {
    nullable: true,
    description:
      "Set when the track's source is a segment of a full-album video (REQ-10); null otherwise.",
  })
  youtubeSegmentStartMs?: number | null;

  @Field(() => Int, { nullable: true })
  youtubeSegmentEndMs?: number | null;

  @Field(() => String, {
    nullable: true,
    description: 'Filled while the track has a file in the downloads root.',
  })
  audioContainer?: string | null;

  @Field(() => String, { nullable: true })
  audioCodec?: string | null;

  @Field(() => Int, { nullable: true })
  audioBitrateKbps?: number | null;

  @Field(() => DownloadError, { nullable: true })
  lastError?: DownloadError | null;

  conversion?: string | null;

  source?: string | null;

  // Spec 128, REQ-12 REQ-13
  @Field(() => String, {
    nullable: true,
    description:
      "The track's artist credit as MusicBrainz writes it; null when the catalog has none.",
  })
  artistCredit: string | null;

  filePath?: string | null;

  // Spec 169, REQ-4
  @Field({
    description: "The catalog's title, whatever the readable title says.",
  })
  catalogTitle: string;

  @Field(() => Boolean, {
    description: 'True while the track has a readable title (REQ-4).',
  })
  titleEdited: boolean;

  // Spec 154, REQ-10
  @Field(() => [MusicTrackArtist], {
    description:
      'Separated artists of the track, credit order (REQ-10). The hand list while one is stored (173 REQ-5).',
  })
  artists?: MusicTrackArtist[];

  // Spec 173, REQ-5
  @Field(() => Boolean, {
    description: 'True while the track has a hand artist list (REQ-5).',
  })
  artistsEdited?: boolean;

  // Spec 173, REQ-2 REQ-6
  @Field(() => [MusicTrackArtist], {
    description:
      "The catalog's separated credits, whatever the hand list says (REQ-2, REQ-6). On a compilation, `154`'s links. On any other album, each separated credit, linked to the album artist's row when its name equals that row's catalog name (case-insensitive), a plain name otherwise. A track with no separated credit yields the album artist alone.",
  })
  catalogArtists?: MusicTrackArtist[];

  // Spec 146, REQ-2 REQ-4
  @Field({
    description:
      'True when the track holds a file Perceptor filed (not adopted): a clean would delete it.',
  })
  cleanable: boolean;
}
