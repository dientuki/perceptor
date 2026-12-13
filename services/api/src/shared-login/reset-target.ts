export interface ResetListRow {
  username: string;
  name: string;
  isAdmin: boolean;
  isEnabled: boolean;
}

export type SharedLoginDecision =
  { shared: false } | { shared: true; loginName: string };

// Spec 134, REQ-4 NFR-5
export function formatUserList(rows: readonly ResetListRow[]): string[] {
  return rows.map((row, index) => {
    const markers = [
      row.isAdmin ? '[admin]' : null,
      row.isEnabled ? null : '[deshabilitado]',
    ]
      .filter((marker): marker is string => marker !== null)
      .join(' ');
    const line = `${index + 1}) ${row.username} — ${row.name}`;
    return markers ? `${line} ${markers}` : line;
  });
}

// Spec 134, REQ-4 AC-8
export function parseUserChoice(answer: string, count: number): number | null {
  const trimmed = answer.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const choice = Number(trimmed);
  if (choice < 1 || choice > count) {
    return null;
  }
  return choice - 1;
}

// Spec 134, REQ-6 REQ-7
export function decideSharedLogin(
  target: { readonly isAdmin: boolean },
  adminUsername: string,
): SharedLoginDecision {
  if (!target.isAdmin) {
    return { shared: false };
  }
  return { shared: true, loginName: adminUsername };
}
