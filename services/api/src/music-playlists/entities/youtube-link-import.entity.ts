import { Field, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { YoutubeAlbumImportState } from '@prisma/client';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicPlaylist } from './music-playlist.entity';

export enum YoutubeLinkKind {
  PLAYLIST = 'PLAYLIST',
  ALBUM = 'ALBUM',
}

// Spec 161, GraphQL Contract Delta
registerEnumType(YoutubeLinkKind, { name: 'YoutubeLinkKind' });
registerEnumType(YoutubeAlbumImportState, { name: 'YoutubeAlbumImportState' });

export { YoutubeAlbumImportState };

// Spec 161, GraphQL Contract Delta
@ObjectType()
export class YoutubeAlbumImport {
  @Field(() => Int)
  id: number;

  @Field(() => String)
  youtubePlaylistId: string;

  @Field(() => String)
  youtubeUrl: string;

  @Field(() => YoutubeAlbumImportState)
  state: YoutubeAlbumImportState;

  @Field(() => MusicAlbum, { nullable: true, description: 'Set once DONE.' })
  album: MusicAlbum | null;

  @Field(() => DownloadError, {
    nullable: true,
    description: 'Set when FAILED.',
  })
  lastError: DownloadError | null;

  @Field(() => Date)
  createdAt: Date;
}

// Spec 161, GraphQL Contract Delta
@ObjectType()
export class YoutubeLinkImport {
  @Field(() => YoutubeLinkKind)
  kind: YoutubeLinkKind;

  @Field(() => MusicPlaylist, {
    nullable: true,
    description: 'Filled for PLAYLIST, reading SYNCING.',
  })
  playlist: MusicPlaylist | null;

  @Field(() => YoutubeAlbumImport, {
    nullable: true,
    description: 'Filled for ALBUM, reading READING.',
  })
  albumImport: YoutubeAlbumImport | null;
}
