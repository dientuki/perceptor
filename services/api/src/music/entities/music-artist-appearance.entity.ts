import { Field, ObjectType } from '@nestjs/graphql';
import { MusicAlbum } from './music-album.entity';
import { MusicTrack } from './music-track.entity';

// Spec 154, REQ-14
@ObjectType()
export class MusicArtistAppearance {
  @Field(() => MusicAlbum)
  album: MusicAlbum;

  @Field(() => [MusicTrack], {
    description: "The album's tracks linked to this artist (REQ-14).",
  })
  tracks: MusicTrack[];
}
