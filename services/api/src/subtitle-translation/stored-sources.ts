export interface StoredSubtitleSource {
  ordinal: number;
  codec: string;
  languageIso3: string | null;
  title: string | null;
}

export function readStoredSources(
  value: unknown,
): StoredSubtitleSource[] | null {
  return Array.isArray(value) ? (value as StoredSubtitleSource[]) : null;
}

// Spec 105, REQ-7
export function sourceId(source: StoredSubtitleSource): string {
  return `track:${source.ordinal}`;
}
