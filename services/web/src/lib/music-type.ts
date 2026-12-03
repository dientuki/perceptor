export interface MusicTypeTranslator {
  (path: string): string;
  has(path: string): boolean;
}

function typeKey(type: string): string {
  return type.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function translateType(t: MusicTypeTranslator, type: string): string {
  const path = `type.${typeKey(type)}`;
  return t.has(path) ? t(path) : type;
}

// Spec 125, REQ-9
export function musicTypeLabel(
  t: MusicTypeTranslator,
  primaryType: string | null,
  secondaryTypes: string[] = [],
): string | null {
  const primary = primaryType ? translateType(t, primaryType) : null;
  const secondary = secondaryTypes.map((type) => translateType(t, type));
  if (secondary.length === 0) return primary;
  if (!primary) return secondary.join(", ");
  return `${primary} (${secondary.join(", ")})`;
}
