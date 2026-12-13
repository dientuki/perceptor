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

// Spec 155, REQ-1
export const NEW_RELEASE_LOOKBACK_DAYS = 30;
// Spec 155, REQ-6
export const ACQUIRE_DELAY_DAYS = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
const PARTIAL_DATE = /^\d{4}(-\d{2})?$/;

export function utcToday(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function daysBefore(day: string, days: number): string {
  return utcToday(new Date(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS));
}

// Spec 155, REQ-1
export function isNewRelease(
  date: string | null | undefined,
  today: string,
): boolean {
  if (!date) return false;
  if (PARTIAL_DATE.test(date)) return date >= today.slice(0, date.length);
  return (
    isFullDay(date) && date >= daysBefore(today, NEW_RELEASE_LOOKBACK_DAYS)
  );
}

// Spec 155, REQ-6
export function isDueRelease(
  date: string | null | undefined,
  today: string,
): boolean {
  return (
    isFullDay(date) &&
    date <= daysBefore(today, ACQUIRE_DELAY_DAYS) &&
    isNewRelease(date, today)
  );
}

// Spec 155, REQ-2
export function releaseSortKey(date: string): string {
  return `${date}${'-99-99'.slice(date.length - 4)}`;
}
