import { MusicCatalogSource } from '@prisma/client';
import { CatalogSourceFailure } from '@/music/catalog/types';
import { CatalogSourceError } from '../catalog-source-error';

export function discogsError(
  reason: CatalogSourceFailure['reason'],
): CatalogSourceError {
  return new CatalogSourceError(MusicCatalogSource.DISCOGS, reason);
}
