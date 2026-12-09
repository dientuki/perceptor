const FULL_DAY = /^\d{4}-\d{2}-\d{2}$/;

// Spec 145, REQ-11
export function isFullDay(date: string | null | undefined): date is string {
  return typeof date === 'string' && FULL_DAY.test(date);
}

// Spec 145, REQ-7
export function preferredReleaseDate(
  stored: string | null,
  incoming: string | null | undefined,
): string | null {
  if (!incoming) return null;
  if (!stored) return incoming;
  if (incoming.length < stored.length) return null;
  return incoming === stored ? null : incoming;
}
