import { containsRun } from '@/indexer/music-ranking';
import { normalizeTitle } from '@/music-playlists/recording-match';

export type AssignableAlbum = { id: number; title: string };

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
): Map<string, number | null> {
  const assignment = new Map<string, number | null>();
  if (albums.length === 1) {
    for (const path of paths) assignment.set(path, albums[0].id);
    return assignment;
  }
  const normalized = albums.map((album) => {
    const run = normalizeTitle(album.title).everything;
    return { id: album.id, run, words: run ? run.split(' ').length : 0 };
  });
  for (const path of paths) {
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
