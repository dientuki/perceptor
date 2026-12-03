import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';

export const HELD_AUDIO_EXTENSIONS: ReadonlySet<string> = new Set(['.mp3', '.opus', '.ogg', '.m4a', '.flac']);

function isPartFile(name: string): boolean {
  return basename(name, extname(name)).toLowerCase().endsWith('.part');
}

function fold(value: string): string {
  return value.normalize('NFC').toLowerCase();
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

// Spec 128, REQ-10 NFR-1
export async function findHeldFile(
  outputRoot: string,
  finalPath: string,
  heldPrefixes: readonly string[],
): Promise<string | null> {
  const prefixes = heldPrefixes.map(fold).filter((prefix) => prefix !== '');
  if (prefixes.length === 0) {
    return null;
  }

  const folder = dirname(finalPath);
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'ENOTDIR') {
      return null;
    }
    throw err;
  }

  const names = entries
    .filter((entry) => entry.isFile() || entry.isSymbolicLink())
    .map((entry) => entry.name)
    .filter((name) => HELD_AUDIO_EXTENSIONS.has(extname(name).toLowerCase()))
    .filter((name) => !isPartFile(name))
    .filter((name) => {
      const folded = fold(name);
      return prefixes.some((prefix) => folded.startsWith(prefix));
    })
    .sort();

  for (const name of names) {
    const path = join(folder, name);
    if (await isRegularFile(path)) {
      return relative(outputRoot, path);
    }
  }
  return null;
}
