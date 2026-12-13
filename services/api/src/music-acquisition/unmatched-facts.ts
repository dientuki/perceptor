import type { ScannedFile } from './torrent-match';
import { isImage } from './torrent-match';

// Spec 165, NFR-1
export type UnmatchedFileFact = {
  path: string;
  durationMs: number | null;
  image: boolean;
};

// Spec 165, NFR-1
export function buildUnmatchedFacts(
  unmatchedPaths: string[],
  scanned: ScannedFile[],
): UnmatchedFileFact[] {
  const byPath = new Map(scanned.map((file) => [file.relativePath, file]));
  return unmatchedPaths.map((path) => {
    const file = byPath.get(path);
    return {
      path,
      durationMs: file?.durationMs ?? null,
      image: file ? isImage(file) : false,
    };
  });
}

// Spec 165, REQ-3
export function readUnmatchedFacts(raw: unknown): UnmatchedFileFact[] {
  if (!Array.isArray(raw)) return [];
  const facts: UnmatchedFileFact[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { path, durationMs, image } = entry as Record<string, unknown>;
    if (typeof path !== 'string' || path === '') continue;
    facts.push({
      path,
      durationMs:
        typeof durationMs === 'number' && Number.isFinite(durationMs)
          ? Math.round(durationMs)
          : null,
      image: image === true,
    });
  }
  return facts;
}

// Spec 165, REQ-5 REQ-7
export function withoutPaths(
  list: string[],
  facts: UnmatchedFileFact[],
  paths: Iterable<string>,
): { unmatchedFiles: string[]; unmatchedFileFacts: UnmatchedFileFact[] } {
  const drop = new Set(paths);
  return {
    unmatchedFiles: list.filter((path) => !drop.has(path)),
    unmatchedFileFacts: facts.filter((fact) => !drop.has(fact.path)),
  };
}
