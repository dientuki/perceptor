// Spec 130, REQ-2 NFR-3
export type ArtistImageOutcome =
  | { kind: 'found'; logo: string | null; thumb: string | null }
  | { kind: 'none' }
  | { kind: 'failed'; reason: string; keyRejected: boolean };

// Spec 130, REQ-4
export function foundOrNone(
  logo: string | null,
  thumb: string | null,
): ArtistImageOutcome {
  return logo === null && thumb === null
    ? { kind: 'none' }
    : { kind: 'found', logo, thumb };
}
