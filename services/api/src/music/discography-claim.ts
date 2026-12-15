export const DISCOGRAPHY_CLAIM_PREFIX = 'music:discography:';

export function discographyClaimKey(artistId: number): string {
  return `${DISCOGRAPHY_CLAIM_PREFIX}${artistId}`;
}
