import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 162, GraphQL Contract Delta
@ObjectType({
  description:
    'Read by the music service when it starts a disc video download. Service principal only.',
})
export class MusicDiscVideoDownloadDetails {
  @Field(() => Int)
  id: number;

  @Field(() => String)
  youtubeVideoId: string;

  @Field(() => String, {
    description:
      'Resolved container directory inside the downloads root, as MusicTrackDownloadDetails.outputDir.',
  })
  outputDir: string;

  @Field(() => String, { nullable: true })
  youtubeCookies: string | null;
}
