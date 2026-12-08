import { registerEnumType } from '@nestjs/graphql';
import { MusicCatalogLinkReason, MusicCatalogSource } from '@prisma/client';

// Spec 140, REQ-1 REQ-9
registerEnumType(MusicCatalogSource, { name: 'MusicCatalogSource' });
registerEnumType(MusicCatalogLinkReason, {
  name: 'MusicCatalogLinkReason',
  description: 'How an artist got linked to a catalog.',
});

export { MusicCatalogLinkReason, MusicCatalogSource };
