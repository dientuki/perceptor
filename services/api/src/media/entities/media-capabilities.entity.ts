import { ObjectType, Field, Int } from '@nestjs/graphql';

// The system-wide pair of switches behind `mediaCapabilities` — see
// 045-media-type-availability/spec.md § GraphQL Contract Delta. Deliberately
// exactly two booleans, not a list of enabled types: `web` derives its
// search mode from the pair rather than from a convenience field.
@ObjectType()
export class MediaCapabilities {
  @Field()
  moviesEnabled: boolean;

  @Field()
  showsEnabled: boolean;

  @Field()
  shortsEnabled: boolean;

  @Field()
  catalogKeyConfigured: boolean;

  @Field({
    description:
      'True while at least one subtitle provider is configured (121 REQ-16). Never exposes any credential.',
  })
  subtitleSearchAvailable: boolean;

  // Spec 105, REQ-6
  @Field({
    description:
      'REQ-6. True while a model is in use and its provider is enabled. Never exposes any provider detail.',
  })
  subtitleTranslationAvailable: boolean;

  @Field({
    description:
      'True while the import_lists scheduled task is enabled (109 REQ-12). Never exposes its cadence.',
  })
  listImportEnabled: boolean;

  @Field()
  musicEnabled: boolean;

  // Spec 155, REQ-4
  @Field({
    description:
      'True when the acquire_music task is enabled (spec 155, REQ-4).',
  })
  musicAutoAcquireEnabled: boolean;

  // Spec 156, REQ-1
  @Field({
    description:
      'REQ-1: music enabled and music_phone_sync_enabled on. Never exposes the Syncthing key.',
  })
  phoneSyncAvailable: boolean;

  // Spec 138, REQ-6
  @Field(() => Int, {
    description:
      'How many genres the library tags keep per track (music_genres_max, 1-10).',
  })
  musicGenresMax: number;
}
