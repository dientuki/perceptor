import { readdir, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';

// Spec 126, NFR-4 NFR-6
export async function removeTrackFiles(outputDir: string, fileStem: string): Promise<string[]> {
  if (!isAbsolute(outputDir) || !fileStem || /[/\\]/.test(fileStem)) return [];
  let names: string[];
  try {
    names = await readdir(outputDir);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    if (!name.startsWith(`${fileStem}.`)) continue;
    const path = join(outputDir, name);
    if (resolve(dirname(path)) !== resolve(outputDir)) continue;
    await rm(path, { force: true });
    removed.push(name);
  }
  return removed;
}
