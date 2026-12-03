import { registerEnumType } from '@nestjs/graphql';

// Spec 129, GraphQL Contract Delta
export const MusicPlaylistEntryMatch = {
  PENDING: 'PENDING',
  MATCHED: 'MATCHED',
  UNMATCHED: 'UNMATCHED',
} as const;

export type MusicPlaylistEntryMatch =
  (typeof MusicPlaylistEntryMatch)[keyof typeof MusicPlaylistEntryMatch];

registerEnumType(MusicPlaylistEntryMatch, { name: 'MusicPlaylistEntryMatch' });
