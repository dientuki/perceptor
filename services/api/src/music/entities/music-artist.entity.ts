import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicAlbum } from './music-album.entity';

// Spec 125, REQ-6 REQ-10 REQ-13
@ObjectType()
export class MusicArtist {
  @Field(() => Int)
  id: number;

  @Field()
  mbid: string;

  @Field()
  name: string;

  @Field(() => String, { nullable: true })
  disambiguation: string | null;

  @Field(() => String, { nullable: true })
  artistType: string | null;

  @Field(() => String, { nullable: true })
  country: string | null;

  @Field(() => [String])
  genres: string[];

  discographySyncedAt: Date | null;

  @Field({ description: "True when the caller follows this artist's whole discography (REQ-6)." })
  followed?: boolean;

  @Field({ description: 'True while the background discography fetch has not finished (REQ-13).' })
  discographyPending?: boolean;

  @Field(() => [MusicAlbum], {
    description: 'Every registered album of this artist, owned by the caller or not.',
  })
  albums?: MusicAlbum[];
}
