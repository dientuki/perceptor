// Spec 174, REQ-5
export const STAGING_DIR = '.perceptor/music-cover';

// Spec 174, REQ-5
export function stagedSideName(albumId: number, side: number): string {
  return `${albumId}-${side}.jpg`;
}

// Spec 174, REQ-1
export function uploadStagedName(
  albumId: number,
  uploadedAtMs: number,
  extension: string,
): string {
  return `${albumId}-upload-${uploadedAtMs}.${extension}`;
}

// Spec 174, REQ-1
export function isUploadStagedName(albumId: number, name: string): boolean {
  return name.startsWith(`${albumId}-upload-`);
}

// Spec 174, REQ-5
export function sideOfStagedName(albumId: number, name: string): number | null {
  const match = new RegExp(`^${albumId}-(\\d+)\\.jpg$`).exec(name);
  return match ? Number(match[1]) : null;
}

// Spec 174, REQ-5
export function ownsStagedName(albumId: number, name: string): boolean {
  return name === `${albumId}.jpg` || name.startsWith(`${albumId}-`);
}

// Spec 174, REQ-5
export function smallestSideAtLeast(sides: number[], n: number): number | null {
  const fits = sides.filter((side) => side >= n);
  return fits.length === 0 ? null : Math.min(...fits);
}

// Spec 174, REQ-5
export function largestSide(sides: number[]): number | null {
  return sides.length === 0 ? null : Math.max(...sides);
}

export interface Fetched<T> {
  side: number;
  value: T;
}

// Spec 174, REQ-5
export async function pickCover<C, T>(
  candidates: C[],
  n: number,
  fetchOne: (candidate: C) => Promise<Fetched<T> | null>,
): Promise<Fetched<T> | null> {
  let largest: Fetched<T> | null = null;
  for (const candidate of candidates) {
    const got = await fetchOne(candidate);
    if (got === null) continue;
    if (got.side >= n) return got;
    if (largest === null || got.side > largest.side) largest = got;
  }
  return largest;
}
