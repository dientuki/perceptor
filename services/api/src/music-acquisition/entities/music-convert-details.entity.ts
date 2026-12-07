import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 141, REQ-3
@ObjectType()
export class MusicSegment {
  @Field(() => Int)
  startFrame: number;

  @Field(() => Int, { nullable: true })
  endFrame: number | null;

  @Field(() => Int, {
    description: "The cue's TRACK number, for the output's name.",
  })
  trackNumber: number;
}

// Spec 127, REQ-8 REQ-13 NFR-5
@ObjectType({
  description: 'Service-only (SERVICE_TOKEN). Read by the worker when it starts a conversion.',
})
export class MusicConvertDetails {
  @Field(() => Int, { description: 'MusicTrackDownload id.' })
  id: number;

  @Field({ description: 'Resolved container path of the downloaded file inside the downloads root.' })
  inputPath: string;

  @Field({ description: '`music_format` as stored: flac, opus or mp3.' })
  targetFormat: string;

  @Field({ description: '`music_conversion_enabled`.' })
  conversionEnabled: boolean;

  @Field(() => MusicSegment, {
    nullable: true,
    description:
      'Set when `inputPath` is a disc image and only this range is the track.',
  })
  segment?: MusicSegment | null;
}
