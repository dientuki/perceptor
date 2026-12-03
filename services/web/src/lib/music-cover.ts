export type MusicCoverSize = 250 | 500;

const FRONT_SIZE = /\/front-\d+$/;

// Spec 125, NFR-6
export function musicCoverUrl(
  url: string | null,
  size: MusicCoverSize,
): string | null {
  if (!url) return null;
  return FRONT_SIZE.test(url) ? url.replace(FRONT_SIZE, `/front-${size}`) : url;
}
