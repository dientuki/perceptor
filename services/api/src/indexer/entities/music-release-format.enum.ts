import { registerEnumType } from '@nestjs/graphql';

// Spec 131, REQ-3
export enum MusicReleaseFormat {
  LOSSLESS_HIRES = 'LOSSLESS_HIRES',
  LOSSLESS = 'LOSSLESS',
  MP3_320 = 'MP3_320',
  MP3_V0 = 'MP3_V0',
  LOSSY_OTHER = 'LOSSY_OTHER',
  UNKNOWN = 'UNKNOWN',
}

registerEnumType(MusicReleaseFormat, { name: 'MusicReleaseFormat' });
