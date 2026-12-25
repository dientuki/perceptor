import { registerEnumType } from '@nestjs/graphql';

// Spec 105, REQ-10
export enum SubtitleTranslationStatus {
  WAITING_EMBED = 'WAITING_EMBED',
  QUEUED = 'QUEUED',
  EXTRACTING = 'EXTRACTING',
  TRANSLATING = 'TRANSLATING',
  EMBEDDING = 'EMBEDDING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

registerEnumType(SubtitleTranslationStatus, {
  name: 'SubtitleTranslationStatus',
  valuesMap: {
    WAITING_EMBED: {
      description: 'Only for a translation requested with an upload (REQ-19).',
    },
  },
});
