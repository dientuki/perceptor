import { Field, ObjectType, registerEnumType } from '@nestjs/graphql';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicTrack } from '@/music/entities/music-track.entity';
import { MusicPlaylist } from './music-playlist.entity';

export enum SpotifyLinkKind {
  PLAYLIST = 'PLAYLIST',
  ALBUM = 'ALBUM',
  TRACK = 'TRACK',
}

// Spec 129, GraphQL Contract Delta (0.2.0)
registerEnumType(SpotifyLinkKind, { name: 'SpotifyLinkKind' });

// Spec 129, GraphQL Contract Delta (0.2.0)
@ObjectType()
export class SpotifyLinkImport {
  @Field(() => SpotifyLinkKind)
  kind: SpotifyLinkKind;

  @Field(() => MusicPlaylist, {
    nullable: true,
    description:
      'Filled when kind is PLAYLIST: exactly what importMusicPlaylist returns.',
  })
  playlist: MusicPlaylist | null;

  @Field(() => MusicAlbum, {
    nullable: true,
    description:
      'Filled when kind is ALBUM or TRACK: the album now in the caller\'s library. Since 152, an ALBUM link requests no acquisition; a TRACK link still acquires its track.',
  })
  album: MusicAlbum | null;

  @Field(() => MusicTrack, {
    nullable: true,
    description:
      'Filled when kind is TRACK: the matched track, acquisition requested.',
  })
  track: MusicTrack | null;
}
