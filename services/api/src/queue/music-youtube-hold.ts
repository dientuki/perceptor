// Spec 149, REQ-4 NFR-4
export const WAITS_SECONDS = [60, 120, 240];
export const EXHAUSTED = 'exhausted' as const;

export type HoldState = { until: number; count: number };

export function nextHold(
  count: number,
  now: Date,
): HoldState | typeof EXHAUSTED {
  if (count >= WAITS_SECONDS.length) return EXHAUSTED;
  return {
    until: now.getTime() + WAITS_SECONDS[count] * 1000,
    count: count + 1,
  };
}

export function isActive(
  state: Pick<HoldState, 'until'> | null,
  now: Date,
): boolean {
  return state !== null && state.until > now.getTime();
}
