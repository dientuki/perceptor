import { MusicCatalogSource } from '@prisma/client';
import { CatalogSourceFailure } from '@/music/catalog/types';

// Spec 140, REQ-6 REQ-7
export class CatalogSourceError extends Error implements CatalogSourceFailure {
  constructor(
    readonly source: MusicCatalogSource,
    readonly reason: CatalogSourceFailure['reason'],
    message: string = `${source} ${reason}`,
  ) {
    super(message);
    this.name = 'CatalogSourceError';
  }
}
