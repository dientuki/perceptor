import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 126, REQ-12 REQ-14 NFR-6
@ObjectType({
  description:
    'Read by the music service when it starts a job (REQ-12). Service principal only.',
})
export class MusicTrackDownloadDetails {
  @Field(() => Int)
  id: number;

  @Field()
  artistName: string;

  // Spec 139, REQ-16
  @Field(() => String, {
    nullable: true,
    description:
      "The track's own artist when it differs from the album artist; null for a compilation, an equal name or a MusicBrainz placeholder.",
  })
  trackArtistName: string | null;

  @Field()
  albumTitle: string;

  // Spec 154, REQ-10
  @Field({
    description:
      "The album's stored compilation flag; the service then looks the record up under Various Artists.",
  })
  compilation: boolean;

  @Field()
  trackTitle: string;

  @Field(() => Int, { nullable: true })
  durationMs: number | null;

  @Field(() => [String])
  isrcs: string[];

  @Field(() => String, {
    nullable: true,
    description:
      'Set when a candidate was chosen by hand or a previous match is reused; the service then skips searching.',
  })
  youtubeVideoId: string | null;

  @Field({
    description: 'Resolved container directory inside the downloads root.',
  })
  outputDir: string;

  @Field(() => String, {
    nullable: true,
    description:
      'Netscape cookies.txt content uploaded in Settings → Música (REQ-14); null when none.',
  })
  youtubeCookies: string | null;

  // Spec 131, REQ-10
  @Field({
    description:
      "REQ-10's first pass: search and report `musicTrackMatched`, then end the job without downloading.",
  })
  matchOnly: boolean;

  // Spec 139, REQ-5
  @Field(() => String, {
    nullable: true,
    description:
      'MusicBrainz recording disambiguation, e.g. "live, 1995-01-31: …". Null when MusicBrainz has none or it was never read.',
  })
  recordingDisambiguation: string | null;
}
