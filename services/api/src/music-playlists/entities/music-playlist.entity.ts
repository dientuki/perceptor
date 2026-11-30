import { Field, Int, ObjectType } from '@nestjs/graphql';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { MusicPlaylistSyncState } from './music-playlist-sync-state.enum';
import { MusicPlaylistEntry } from './music-playlist-entry.entity';

// Spec 129, GraphQL Contract Delta
@ObjectType()
export class MusicPlaylist {
  @Field(() => Int)
  id: number;

  @Field()
  spotifyId: string;

  @Field()
  spotifyUrl: string;

  @Field()
  name: string;

  @Field(() => String, { nullable: true })
  ownerName: string | null;

  @Field(() => String, { nullable: true })
  coverUrl: string | null;

  @Field(() => MusicPlaylistSyncState)
  syncState: MusicPlaylistSyncState;

  @Field({
    description: 'True when the embed page listed exactly 100 entries (REQ-3).',
  })
  possiblyTruncated: boolean;

  @Field(() => Int)
  entryCount: number;

  @Field(() => Int)
  matchedCount: number;

  @Field(() => Int, {
    description: 'Matched entries whose track reads COMPLETED.',
  })
  completedCount: number;

  @Field(() => Date, { nullable: true })
  lastSyncedAt: Date | null;

  @Field(() => DownloadError, { nullable: true })
  lastError: DownloadError | null;

  @Field(() => [MusicPlaylistEntry])
  entries: MusicPlaylistEntry[];
}
