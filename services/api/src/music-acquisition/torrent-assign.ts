import { containsRun } from '@/indexer/music-ranking';
import { normalizeTitle } from '@/music-playlists/recording-match';

export type AssignableAlbum = { id: number; title: string };

export type FolderChoice = { folder: string; albumId: number | null };

// Spec 132, REQ-6
export function folderChoicesOf(value: unknown): FolderChoice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): FolderChoice[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { folder, albumId } = entry as Record<string, unknown>;
    if (typeof folder !== 'string') return [];
    const trimmed = folder.replace(/[\\/]+$/, '');
    if (trimmed === '') return [];
    if (albumId === null) return [{ folder: trimmed, albumId: null }];
    if (typeof albumId === 'number' && Number.isInteger(albumId))
      return [{ folder: trimmed, albumId }];
    return [];
  });
}

// Spec 132, REQ-6
function chosenFor(
  path: string,
  choices: readonly FolderChoice[],
): FolderChoice | undefined {
  let deepest: FolderChoice | undefined;
  for (const choice of choices) {
    if (!path.startsWith(`${choice.folder}/`)) continue;
    if (deepest === undefined || choice.folder.length > deepest.folder.length)
      deepest = choice;
  }
  return deepest;
}

type NormalizedAlbum = { id: number; run: string; words: number };

function foldersOf(path: string): string[] {
  const segments = path.split(/[\\/]+/).filter(Boolean);
  return segments.slice(0, -1);
}

// Spec 132, REQ-6
function albumNamedBy(
  folder: string,
  albums: readonly NormalizedAlbum[],
): number | null | undefined {
  const haystack = normalizeTitle(folder).everything;
  const named = albums.filter((album) => containsRun(haystack, album.run));
  if (named.length === 0) return undefined;
  const longest = Math.max(...named.map((album) => album.words));
  const winners = named.filter((album) => album.words === longest);
  return winners.length === 1 ? winners[0].id : null;
}

// Spec 132, REQ-6
export function assignFiles(
  paths: readonly string[],
  albums: readonly AssignableAlbum[],
  choices: readonly FolderChoice[] = [],
): Map<string, number | null> {
  const assignment = new Map<string, number | null>();
  if (albums.length === 1) {
    for (const path of paths) assignment.set(path, albums[0].id);
    return assignment;
  }
  const sharing = new Set(albums.map((album) => album.id));
  const applicable = choices.filter(
    (choice) => choice.albumId === null || sharing.has(choice.albumId),
  );
  const normalized = albums.map((album) => {
    const run = normalizeTitle(album.title).everything;
    return { id: album.id, run, words: run ? run.split(' ').length : 0 };
  });
  for (const path of paths) {
    const chosen = chosenFor(path, applicable);
    if (chosen !== undefined) {
      assignment.set(path, chosen.albumId);
      continue;
    }
    let albumId: number | null = null;
    for (const folder of foldersOf(path).reverse()) {
      const named = albumNamedBy(folder, normalized);
      if (named === undefined) continue;
      albumId = named;
      break;
    }
    assignment.set(path, albumId);
  }
  return assignment;
}
