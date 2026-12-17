import { ObjectType, Field, Int, Float } from '@nestjs/graphql';
import { DownloadError } from './download-error.entity';
import { DownloadJob } from './download-job.entity';
import { MusicTrackDownload } from '@/music-acquisition/entities/music-track-download.entity';
import { MusicUnmatchedFile } from '@/music-acquisition/entities/music-unmatched-file.entity';

// Spec 022, REQ-9 REQ-10 REQ-18 REQ-19
@ObjectType()
export class Download {
  @Field(() => Int)
  mediaSourceId: number;

  @Field({ nullable: true })
  infoHash?: string;

  @Field()
  kind: string;

  @Field()
  label: string;

  @Field({ nullable: true })
  releaseTitle?: string;

  @Field(() => Int, { nullable: true })
  movieId?: number;

  @Field(() => Int, { nullable: true })
  seasonId?: number;

  @Field(() => Int, { nullable: true })
  seasonNumber?: number;

  @Field(() => Int, { nullable: true })
  showId?: number;

  @Field({ nullable: true })
  showTitle?: string;

  @Field()
  owned: boolean;

  @Field(() => Int, { nullable: true })
  episodeId?: number;

  @Field()
  status: string;

  @Field({ nullable: true })
  torrentState?: string;

  @Field(() => Float, { nullable: true })
  downloadProgress?: number;

  @Field(() => Float, { nullable: true })
  encodeProgress?: number;

  @Field()
  compressionEnabled: boolean;

  @Field(() => Float, { nullable: true })
  downloadSpeed?: number;

  @Field(() => Float, { nullable: true })
  encodeSpeed?: number;

  @Field(() => DownloadError, { nullable: true })
  lastError?: DownloadError;

  @Field()
  retryable: boolean;

  @Field()
  lostRace: boolean;

  @Field()
  readAt: Date;

  @Field(() => Date, { nullable: true })
  retiredAt: Date | null;

  @Field(() => [DownloadJob])
  jobs: DownloadJob[];

  // Spec 126, REQ-7
  @Field(() => Int, { nullable: true })
  musicAlbumId?: number;

  // Spec 172, REQ-14
  @Field(() => Int, {
    nullable: true,
    description:
      'Since 172: the disc a disc upload covers; null for any other source.',
  })
  discNumber?: number | null;

  @Field({ nullable: true })
  musicAlbumTitle?: string;

  @Field({ nullable: true })
  musicArtistName?: string;

  @Field(() => [MusicTrackDownload], {
    description: 'Empty for film/series sources.',
  })
  musicTracks: MusicTrackDownload[];

  // Spec 131, REQ-6 REQ-8
  @Field({
    description:
      "True while a music torrent waits for the user's file selection (REQ-6).",
  })
  awaitingFileSelection: boolean;

  @Field(() => [String], {
    description:
      "Music torrent files that matched no track, relative to the source's folder (REQ-8). Empty otherwise.",
  })
  unmatchedFiles: string[];

  // Spec 165, REQ-2
  @Field(() => [MusicUnmatchedFile], {
    description:
      'The unmatched files a manual match may offer (165 REQ-2): music torrent sources only, disc images left out, in the order of unmatchedFiles. Empty otherwise.',
  })
  assignableFiles: MusicUnmatchedFile[];

  // Spec 132, REQ-8
  @Field(() => [String], {
    description:
      'Titles of the other albums sharing this music torrent (REQ-8). Empty otherwise.',
  })
  sharedWithAlbums: string[];
}
