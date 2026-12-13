import { ObjectType, Field } from '@nestjs/graphql';

import { Language } from '@/languages/entities/language.entity';

import { TorrentGroup } from './torrent-group.entity';

@ObjectType({
  description:
    "The signed-in caller's own preferences. Never reachable from another user.",
})
export class UserPreferences {
  @Field({
    description:
      'CAM/TS releases acceptable for this user. False for every user until they say otherwise.',
  })
  allowCinemaReleases: boolean;

  @Field({
    description:
      'Whether the audio track in a preferred language is mandatory. Inert this cycle — nothing reads it yet.',
  })
  audioMandatory: boolean;

  @Field({
    description:
      'Gate for automatic subtitle search (103 REQ-2). False for every user until they say otherwise.',
  })
  subtitleSearch: boolean;

  @Field({
    description:
      'Gate for audio and subtitle variant detection (110 REQ-1, 118 REQ-1). False for every user until they say otherwise.',
  })
  audioVariantDetection: boolean;

  @Field(() => [Language])
  audioLanguages: Language[];

  @Field(() => [Language])
  subtitleLanguages: Language[];

  @Field(() => [TorrentGroup], {
    description: "The caller's selected torrent groups for their films.",
  })
  movieTorrentGroups: TorrentGroup[];

  @Field(() => [TorrentGroup], {
    description: "The caller's selected torrent groups for their series.",
  })
  showTorrentGroups: TorrentGroup[];

  @Field({
    description:
      'Acquire a film automatically from two days after its theatrical release, at any quality the ranking accepts. Inert while `allowCinemaReleases` is false (076 REQ-7).',
  })
  acquireTheatrical: boolean;

  @Field({
    description:
      'Acquire a film automatically from one day after its digital release, WEB-DL or better.',
  })
  acquireDigital: boolean;

  @Field({
    description:
      'Acquire a film automatically from five days after its physical release, UHD or remux.',
  })
  acquirePhysical: boolean;
}
