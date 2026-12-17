import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicAlbum } from './music-album.entity';
import { MusicCatalogSource } from './music-catalog.enum';
import { MusicCatalogLink } from './music-catalog-link.entity';
import { MusicArtistAppearance } from './music-artist-appearance.entity';

// Spec 125, REQ-6 REQ-10 REQ-13
@ObjectType()
export class MusicArtist {
  @Field(() => Int)
  id: number;

  @Field(() => String, { nullable: true })
  mbid: string | null;

  // Spec 140, REQ-9
  @Field(() => MusicCatalogSource, {
    description: 'The catalog the artist was registered from.',
  })
  source: MusicCatalogSource;

  @Field(() => [MusicCatalogLink], {
    description:
      'Every catalog the artist is linked to, its own source included.',
  })
  catalogLinks?: MusicCatalogLink[];

  @Field()
  name: string;

  // Spec 169, REQ-4
  @Field({
    description: "The catalog's name, whatever the readable name says.",
  })
  catalogName: string;

  @Field(() => Boolean, {
    description: 'True while the artist has a readable name (REQ-4).',
  })
  nameEdited: boolean;

  @Field(() => String, { nullable: true })
  disambiguation: string | null;

  @Field(() => String, { nullable: true })
  artistType: string | null;

  @Field(() => String, { nullable: true })
  country: string | null;

  @Field(() => [String])
  genres: string[];

  // Spec 130, REQ-5
  @Field(() => String, {
    nullable: true,
    description:
      'Band logo URL (fanart.tv, else TheAudioDB), null when none is known (spec 130, REQ-2).',
  })
  logoUrl: string | null;

  @Field(() => String, {
    nullable: true,
    description:
      'Artist photo URL (fanart.tv, else TheAudioDB), null when none is known (spec 130, REQ-2).',
  })
  thumbUrl: string | null;

  discographySyncedAt: Date | null;

  @Field({
    description:
      "True when the caller follows this artist's whole discography (REQ-6).",
  })
  followed?: boolean;

  @Field({
    description:
      'True while the background discography fetch has not finished (REQ-13).',
  })
  discographyPending?: boolean;

  @Field(() => [MusicAlbum], {
    description:
      'Every registered album of this artist, owned by the caller or not.',
  })
  albums?: MusicAlbum[];

  // Spec 154, REQ-14
  @Field(() => [MusicArtistAppearance], {
    description:
      "Albums the caller owns, not by this artist, with a track linked to it: a compilation's catalog link (`154`) or a hand entry on any album (REQ-10).",
  })
  appearsOn?: MusicArtistAppearance[];
}
