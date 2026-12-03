import { ObjectType, Field, Int } from '@nestjs/graphql';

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
}
