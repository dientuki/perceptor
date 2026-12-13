import { MusicCatalogSource } from '@prisma/client';
import { CatalogSourceError } from '../catalog-source-error';

export function itunesError(
  reason: 'unavailable' | 'not_found',
): CatalogSourceError {
  return new CatalogSourceError(MusicCatalogSource.ITUNES, reason);
}
