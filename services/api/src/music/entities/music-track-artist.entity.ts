import { Field, ObjectType } from '@nestjs/graphql';
import { MusicArtist } from './music-artist.entity';

// Spec 154, REQ-10 REQ-11
@ObjectType()
export class MusicTrackArtist {
  @Field({ description: 'The name as credited on this track (REQ-10).' })
  name: string;

  @Field(() => MusicArtist, {
    nullable: true,
    description:
      'The linked artist, null when REQ-11 could not resolve one (ambiguous name).',
  })
  artist: MusicArtist | null;
}
