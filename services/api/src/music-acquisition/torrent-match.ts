import {
  durationToleranceMs,
  MATCH_THRESHOLD,
  titleScore,
  versionMismatch,
} from '@/music-playlists/recording-match';

export type ScannedFile = {
  relativePath: string;
  readable: boolean;
  durationMs: number | null;
  discTag: number | null;
  trackTag: number | null;
  titleTag: string | null;
  cueTrackCount: number | null;
  codec?: string | null;
  cueTracks?: CueTrack[] | null;
  cue?: CueTrack;
};

export type CueTrack = {
  number: number;
  title?: string | null;
  discNumber?: number | null;
  startFrame: number;
  endFrame?: number | null;
  durationMs: number;
};

export type ImageRefusal = 'unsupported' | 'invalid';

export type MatchableTrack = {
  id: number;
  discNumber: number;
  position: number;
  title: string;
  durationMs: number | null;
};

export type FileNumbers = {
  disc: number | null;
  track: number | null;
};

export type MatchResult<F extends ScannedFile> = {
  matches: Array<{ trackId: number; file: F }>;
  unmatchedFiles: string[];
  missingTrackIds: number[];
};

export type MatchOptions = {
  discCount: number;
};

const CUE_PREGAP_ALLOWANCE_MS = 15_000;

// Spec 131, REQ-8
const NUMBER_AND_TITLE_DURATION_RATIO = 0.1;

const DISC_FOLDER = /\b(?:cd|disc|disk)\s*[-_.]?\s*(\d{1,2})(?!\d)/i;
const DISC_AND_TRACK = /^(\d{1,2})[-.](\d{1,3})(?!\d)/;
const THREE_DIGITS = /^(\d)(\d{2})(?!\d)/;
const TRACK_ONLY = /^(\d{1,2})(?!\d)/;
const LEADING_NUMBER = /^\d{1,3}(?:[-.]\d{1,3})?(?!\d)[\s._-]*/;

function segmentsOf(path: string): string[] {
  return path.replace(/\\/g, '/').split('/').filter(Boolean);
}

function stemOf(basename: string): string {
  const dot = basename.lastIndexOf('.');
  return dot <= 0 ? basename : basename.slice(0, dot);
}

// Spec 131, REQ-8
export function numbersFromName(path: string, multiDisc: boolean): FileNumbers {
  const segments = segmentsOf(path);
  const stem = stemOf(segments[segments.length - 1] ?? '').trim();
  const parent = segments.length > 1 ? segments[segments.length - 2] : '';
  const folderDisc = DISC_FOLDER.exec(parent);
  const disc = folderDisc ? Number(folderDisc[1]) : null;

  const pair = DISC_AND_TRACK.exec(stem);
  if (pair) return { disc: Number(pair[1]), track: Number(pair[2]) };

  const three = THREE_DIGITS.exec(stem);
  if (three) {
    return multiDisc
      ? { disc: Number(three[1]), track: Number(three[2]) }
      : { disc, track: Number(three[0]) };
  }

  const single = TRACK_ONLY.exec(stem);
  if (single) return { disc, track: Number(single[1]) };

  return { disc, track: null };
}

function titlesFromName(path: string): string[] {
  const segments = segmentsOf(path);
  const stem = stemOf(segments[segments.length - 1] ?? '').trim();
  const rest = stem.replace(LEADING_NUMBER, '').trim();
  if (!rest) return [];
  const parts = rest.split(/\s+-\s+/);
  const last = parts[parts.length - 1].trim();
  return last && last !== rest ? [rest, last] : [rest];
}

export function isImage(file: ScannedFile): boolean {
  return file.cueTrackCount !== null && file.cueTrackCount > 1;
}

function isFlac(file: ScannedFile): boolean {
  return (
    file.relativePath.toLowerCase().endsWith('.flac') &&
    (!file.codec || file.codec.toLowerCase() === 'flac')
  );
}

// Spec 141, REQ-9 REQ-10
export function imageRefusal(
  files: readonly ScannedFile[],
): ImageRefusal | null {
  const images = files.filter(isImage);
  if (images.some((file) => !isFlac(file))) return 'unsupported';
  return images.some((file) => !file.cueTracks?.length) ? 'invalid' : null;
}

function discNamedBy(path: string): number | null {
  const segments = segmentsOf(path);
  const stem = stemOf(segments[segments.length - 1] ?? '');
  const parent = segments.length > 1 ? segments[segments.length - 2] : '';
  const named = DISC_FOLDER.exec(parent) ?? DISC_FOLDER.exec(stem);
  return named ? Number(named[1]) : null;
}

// Spec 141, REQ-1 REQ-4
export function expandImages<F extends ScannedFile>(files: readonly F[]): F[] {
  return files.flatMap((file): F[] => {
    if (!isImage(file)) return [file];
    return (file.cueTracks ?? []).map((cue) => ({
      ...file,
      durationMs: cue.durationMs,
      discTag: cue.discNumber ?? discNamedBy(file.relativePath),
      trackTag: cue.number,
      titleTag: cue.title ?? null,
      cue,
    }));
  });
}

function fileNumbers(file: ScannedFile, multiDisc: boolean): FileNumbers {
  if (file.cue) return { disc: file.discTag, track: file.trackTag };
  const fromName = numbersFromName(file.relativePath, multiDisc);
  return {
    disc: file.discTag ?? fromName.disc,
    track: file.trackTag ?? fromName.track,
  };
}

function numbersAgree(
  numbers: FileNumbers,
  track: MatchableTrack,
  multiDisc: boolean,
): boolean {
  if (numbers.track === null || numbers.track !== track.position) return false;
  const disc = numbers.disc ?? (multiDisc ? null : track.discNumber);
  return disc === track.discNumber;
}

function titleAgrees(file: ScannedFile, track: MatchableTrack): boolean {
  const candidates = [
    ...(file.titleTag ? [file.titleTag] : []),
    ...(file.cue ? [] : titlesFromName(file.relativePath)),
  ];
  // Spec 141, REQ-4
  return candidates.some(
    (title) =>
      titleScore(title, track.title) >= MATCH_THRESHOLD &&
      !versionMismatch(title, track.title),
  );
}

function strength(
  file: ScannedFile,
  numbers: FileNumbers,
  track: MatchableTrack,
  multiDisc: boolean,
): number {
  if (!file.readable) return 0;
  const byNumber = numbersAgree(numbers, track, multiDisc);
  const byTitle = titleAgrees(file, track);
  if (track.durationMs === null) return byNumber && byTitle ? 2 : 0;
  if (file.durationMs === null) return 0;
  const delta = file.durationMs - track.durationMs;
  const tolerance = durationToleranceMs(track.durationMs);
  // Spec 141, REQ-3 REQ-4
  const carriesNextPregap =
    file.cue !== undefined &&
    byNumber &&
    byTitle &&
    delta > 0 &&
    delta <= tolerance + CUE_PREGAP_ALLOWANCE_MS;
  if (Math.abs(delta) > tolerance && !carriesNextPregap) return 0;
  return (byNumber ? 1 : 0) + (byTitle ? 1 : 0);
}

// Spec 131, REQ-8
export function matchFiles<F extends ScannedFile>(
  files: readonly F[],
  tracks: readonly MatchableTrack[],
  options: MatchOptions,
): MatchResult<F> {
  const multiDisc = options.discCount > 1;
  const edges = files.map((file) => {
    const numbers = fileNumbers(file, multiDisc);
    return tracks.map((track) => strength(file, numbers, track, multiDisc));
  });
  const ambiguous = edges.map(
    (row) => row.filter((value) => value > 0).length > 1,
  );

  const matches: Array<{ trackId: number; file: F }> = [];
  const usedFiles = new Set<number>();
  const missingTrackIds: number[] = [];

  tracks.forEach((track, t) => {
    let best = 0;
    let holders: number[] = [];
    edges.forEach((row, f) => {
      if (row[t] > best) {
        best = row[t];
        holders = [f];
      } else if (row[t] > 0 && row[t] === best) {
        holders.push(f);
      }
    });
    const winner = holders.length === 1 ? holders[0] : null;
    if (winner === null || ambiguous[winner]) {
      missingTrackIds.push(track.id);
      return;
    }
    usedFiles.add(winner);
    matches.push({ trackId: track.id, file: files[winner] });
  });

  // Spec 131, REQ-8
  const leftTracks = tracks
    .map((track, t) => ({ track, t }))
    .filter(({ track }) => missingTrackIds.includes(track.id));
  const pairs: Array<{ f: number; t: number }> = [];
  const balanced = files.length - usedFiles.size === leftTracks.length;
  files.forEach((file, f) => {
    if (!balanced) return;
    if (usedFiles.has(f) || ambiguous[f] || !file.readable) return;
    if (file.durationMs === null) return;
    const numbers = fileNumbers(file, multiDisc);
    leftTracks.forEach(({ track, t }) => {
      if (track.durationMs === null) return;
      const delta = Math.abs(file.durationMs! - track.durationMs);
      if (delta > track.durationMs * NUMBER_AND_TITLE_DURATION_RATIO) return;
      if (numbersAgree(numbers, track, multiDisc) && titleAgrees(file, track)) {
        pairs.push({ f, t });
      }
    });
  });
  pairs.forEach(({ f, t }) => {
    const alone =
      pairs.filter((pair) => pair.f === f).length === 1 &&
      pairs.filter((pair) => pair.t === t).length === 1;
    if (!alone) return;
    usedFiles.add(f);
    matches.push({ trackId: tracks[t].id, file: files[f] });
    missingTrackIds.splice(missingTrackIds.indexOf(tracks[t].id), 1);
  });

  const unmatchedFiles = files
    .filter((_file, f) => !usedFiles.has(f))
    .map((file) => file.relativePath);

  return { matches, unmatchedFiles, missingTrackIds };
}
