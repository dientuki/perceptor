// Spec 131, REQ-6
export const AUDIO_EXTENSIONS: readonly string[] = [
  '.flac',
  '.mp3',
  '.m4a',
  '.ogg',
  '.opus',
  '.wav',
  '.ape',
  '.wv',
  '.aiff',
  '.alac',
];

export const CUE_EXTENSION = '.cue';

export type TorrentFileEntry = { name: string };

export type Preselection = {
  selected: string[];
  needsPicker: boolean;
};

function extensionOf(path: string): string {
  const base = basenameOf(path);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

function normalizeSeparators(path: string): string {
  return path.replace(/\\/g, '/');
}

function basenameOf(path: string): string {
  const normalized = normalizeSeparators(path);
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

function dirnameOf(path: string): string {
  const normalized = normalizeSeparators(path);
  const slash = normalized.lastIndexOf('/');
  return slash < 0 ? '' : normalized.slice(0, slash);
}

export function isAudioPath(path: string): boolean {
  return AUDIO_EXTENSIONS.includes(extensionOf(path));
}

export function isCuePath(path: string): boolean {
  return extensionOf(path) === CUE_EXTENSION;
}

// Spec 131, REQ-6
export function preselect(
  files: readonly TorrentFileEntry[],
  albumTrackCount: number,
): Preselection {
  const selected = files
    .map((file) => file.name)
    .filter((name) => isAudioPath(name) || isCuePath(name));
  const audio = selected.filter(isAudioPath);
  const folders = new Set(audio.map(dirnameOf));
  const needsPicker =
    audio.length === 0 || folders.size !== 1 || audio.length > albumTrackCount;
  return { selected, needsPicker };
}

// Spec 132, REQ-5
export function preselectShared(
  files: readonly TorrentFileEntry[],
  assignment: ReadonlyMap<string, number | null>,
  currentlySelected: ReadonlySet<string>,
  unscannedAlbumIds: ReadonlySet<number>,
): Preselection {
  const selected = files
    .map((file) => file.name)
    .filter((name) => {
      if (currentlySelected.has(name)) return true;
      if (!isAudioPath(name) && !isCuePath(name)) return false;
      const albumId = assignment.get(name) ?? null;
      return albumId !== null && unscannedAlbumIds.has(albumId);
    });
  return { selected, needsPicker: true };
}

// Spec 132, REQ-5
export function autoSelectShared(
  files: readonly TorrentFileEntry[],
  assignment: ReadonlyMap<string, number | null>,
  unscannedTrackCounts: ReadonlyMap<number, number>,
  currentlySelected: ReadonlySet<string>,
  consumed: ReadonlySet<string>,
): string[] | null {
  if (unscannedTrackCounts.size === 0) return null;
  const assigned = new Map<number, number>();
  let unassigned = 0;
  for (const { name } of files) {
    if (!isAudioPath(name)) continue;
    const albumId = assignment.get(name) ?? null;
    if (albumId === null) unassigned += 1;
    else if (unscannedTrackCounts.has(albumId))
      assigned.set(albumId, (assigned.get(albumId) ?? 0) + 1);
  }
  for (const [albumId, tracks] of unscannedTrackCounts) {
    const count = assigned.get(albumId) ?? 0;
    if (count === 0 || count > tracks) return null;
    if (unassigned > 0 && count < tracks) return null;
  }
  return preselectShared(
    files,
    assignment,
    currentlySelected,
    new Set(unscannedTrackCounts.keys()),
  ).selected.filter((name) => !consumed.has(name));
}
