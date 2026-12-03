import { registerEnumType } from '@nestjs/graphql';
import { MusicPlaylistSyncState } from '@prisma/client';

// Spec 129, GraphQL Contract Delta
registerEnumType(MusicPlaylistSyncState, {
  name: 'MusicPlaylistSyncState',
  valuesMap: {
    SYNCING: {
      description:
        'Matching or acquiring is still running, or entries are pending after a restart.',
    },
    READY: {
      description:
        'The last sync finished; individual entries may still be unmatched.',
    },
    FAILED: {
      description:
        'The last sync failed as a whole; lastError says why. Stored entries are unchanged.',
    },
  },
});

export { MusicPlaylistSyncState };
