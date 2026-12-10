import { safeSegment } from '@/music-acquisition/library-path';

const MAX_NAME_BYTES = 255;
const PLAYLIST_EXTENSION = '.m3u8';
// Spec 156, NFR-8
const SCRATCH_SUFFIX = '.perceptor-part';

const segmentsOf = (path: string): string[] =>
  path.split('/').filter((segment) => segment !== '' && segment !== '.');

// Spec 156, REQ-6 NFR-1
export function devicePathFor(
  filePath: string,
  pathMusic: string,
): string | null {
  if (filePath.startsWith('/')) return null;
  const file = segmentsOf(filePath);
  if (file.includes('..')) return null;

  const music = segmentsOf(pathMusic);
  const underMusic =
    file.length > music.length &&
    music.every((segment, index) => file[index] === segment);
  const rest = file.slice(underMusic ? music.length : 1);
  return rest.length > 0 ? rest.join('/') : null;
}

// Spec 156, REQ-8
const foldName = (name: string): string =>
  name.normalize('NFC').toLocaleLowerCase('und');

function playlistFileName(name: string, attempt: number): string {
  const tail = `${attempt > 1 ? ` (${attempt})` : ''}${PLAYLIST_EXTENSION}`;
  const budget =
    MAX_NAME_BYTES - Buffer.byteLength(tail + SCRATCH_SUFFIX, 'utf8');
  return `${safeSegment(name, budget)}${tail}`;
}

// Spec 156, REQ-8
export function playlistFileNames(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    let attempt = 1;
    let fileName = playlistFileName(name, attempt);
    while (taken.has(foldName(fileName)))
      fileName = playlistFileName(name, ++attempt);
    taken.add(foldName(fileName));
    return fileName;
  });
}
