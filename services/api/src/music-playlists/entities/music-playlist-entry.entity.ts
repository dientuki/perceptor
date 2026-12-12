import { Field, Int, ObjectType } from '@nestjs/graphql';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicTrack } from '@/music/entities/music-track.entity';
import { MusicPlaylistEntryMatch } from './music-playlist-entry-match.enum';

// Spec 129, GraphQL Contract Delta
@ObjectType()
export class MusicPlaylistEntry {
  @Field(() => Int, {
    description: "1-based, Spotify's order at the last successful read.",
  })
  position: number;

  @Field()
  spotifyTrackId: string;

  @Field(() => String, {
    nullable: true,
    description: 'The entry\'s video, null for a Spotify entry (161 REQ-9).',
  })
  youtubeVideoId: string | null;

  @Field()
  title: string;

  @Field({ description: "Spotify's comma-joined artist line, verbatim." })
  artistLine: string;

  @Field(() => Int, { nullable: true })
  durationMs: number | null;

  @Field(() => MusicPlaylistEntryMatch)
  match: MusicPlaylistEntryMatch;

  @Field(() => MusicTrack, {
    nullable: true,
    description: 'Filled when match is MATCHED.',
  })
  track: MusicTrack | null;

  @Field(() => MusicAlbum, {
    nullable: true,
    description: 'Filled when match is MATCHED.',
  })
  album: MusicAlbum | null;

  @Field(() => DownloadError, {
    nullable: true,
    description:
      'Filled when match is UNMATCHED, or PENDING after a catalog failure (NFR-5).',
  })
  lastError: DownloadError | null;

  @Field()
  matchChosenByUser: boolean;

  @Field()
  removedFromLibrary: boolean;
}
