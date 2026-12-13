import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicFileTags } from './music-file-tags.entity';

// Spec 128, REQ-3 REQ-6 REQ-9 REQ-10 NFR-1
@ObjectType({
  description:
    'Service-only (SERVICE_TOKEN). Read by the worker when it starts filing a track.',
})
export class MusicFileDetails {
  @Field(() => Int, { description: 'MusicTrackDownload id.' })
  id: number;

  @Field({
    description:
      'Resolved container path of the converted file inside the downloads root.',
  })
  inputPath: string;

  @Field({
    description:
      'Resolved container path of the destinations root. Not `path_music` itself: an album keeps the\nfolder it was first filed under even after `path_music` changes (REQ-6, NFR-7).',
  })
  outputRoot: string;

  @Field({
    description:
      "Destination relative to `outputRoot`, without extension, already made safe (REQ-5) and starting\nwith the album's library folder, e.g. `Music/Metallica/S&M/2-09 Enter Sandman`.",
  })
  relativeStem: string;

  @Field(() => [String], {
    description:
      'File-name prefixes that mean "this track is already held" in the destination folder\n(REQ-10), e.g. ["2-09 "]. Compared case-insensitively.',
  })
  heldPrefixes: string[];

  @Field(() => String, {
    nullable: true,
    description:
      'Resolved container path of the staged cover in the downloads root; null when there is none.',
  })
  coverPath: string | null;

  @Field(() => MusicFileTags)
  tags: MusicFileTags;

  // Spec 138, REQ-3
  @Field(() => Int, {
    description:
      'Side, in pixels, of the square cover to embed (music_cover_size at resolution time).',
  })
  coverSize: number;

  // Spec 153, REQ-2
  @Field(() => Int, {
    description:
      'JPEG quality, 1–100, of the cover to embed (music_cover_quality at resolution time).',
  })
  coverQuality: number;
}
