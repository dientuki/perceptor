// Spec 157, REQ-3
export const MUSIC_ENRICHMENT_PRIORITY = Symbol('MUSIC_ENRICHMENT_PRIORITY');

export interface EnrichmentPriority {
  prioritize(albumId: number): void;
}
