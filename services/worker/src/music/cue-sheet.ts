import { posix } from 'node:path';

const FILE_LINE = /^\s*FILE\s+(?:"([^"]*)"|(\S+))/i;
const TRACK_LINE = /^\s*TRACK\s+(\d+)\s+(\S+)/i;
const TITLE_LINE = /^\s*TITLE\s+(?:"(.*)"|(.*?))\s*$/i;
const INDEX_01_LINE = /^\s*INDEX\s+0*1\s+(\d+):([0-5]?\d):(\d+)\s*$/i;
const DISC_NUMBER_LINE = /^\s*REM\s+DISCNUMBER\s+"?(\d+)/i;

const FRAMES_PER_SECOND = 75;
const IMAGE_EXTENSION = '.flac';

export interface CueEntry {
  number: number;
  audio: boolean;
  title: string | null;
  startFrame: number | null;
}

export interface CueFile {
  discNumber: number | null;
  entries: CueEntry[];
}

export interface CueTrack {
  number: number;
  title: string | null;
  discNumber: number | null;
  startFrame: number;
  endFrame: number | null;
  durationMs: number;
}

// Spec 131, REQ-9 T012
export function decodeCueBytes(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = Buffer.from(bytes).toString('latin1');
  }
  return text.startsWith('﻿') ? text.slice(1) : text;
}

function baseName(name: string): string {
  const parts = name.split(/[\\/]/);
  return parts[parts.length - 1] ?? name;
}

// Spec 141, NFR-3
function fileName(raw: string): string {
  const parts = raw.split(/[\\/]/);
  const outside = parts[0] === '' || /^[a-z]:$/i.test(parts[0] ?? '') || parts.includes('..');
  return outside ? '' : baseName(raw);
}

// Spec 131, REQ-9 T012; Spec 141, REQ-1 REQ-3
export function parseCueSheet(text: string): { discNumber: number | null; files: Map<string, CueEntry[]> } {
  const files = new Map<string, CueEntry[]>();
  let discNumber: number | null = null;
  let current: string | null = null;
  let track: { entry: CueEntry; file: string } | null = null;

  for (const line of text.split(/\r\n|\r|\n/)) {
    const disc = DISC_NUMBER_LINE.exec(line);
    if (disc) {
      discNumber = Number(disc[1]) || null;
      continue;
    }
    const file = FILE_LINE.exec(line);
    if (file) {
      current = fileName((file[1] ?? file[2] ?? '').trim());
      if (current !== '' && !files.has(current)) {
        files.set(current, []);
      }
      continue;
    }
    const declared = TRACK_LINE.exec(line);
    if (declared) {
      track = null;
      if (current !== null && current !== '') {
        const audio = declared[2]?.toUpperCase() === 'AUDIO';
        const entry: CueEntry = { number: Number(declared[1]), audio, title: null, startFrame: null };
        files.get(current)?.push(entry);
        track = { entry, file: current };
      }
      continue;
    }
    if (track === null) {
      continue;
    }
    const title = TITLE_LINE.exec(line);
    if (title) {
      track.entry.title = (title[1] ?? title[2] ?? '').trim() || null;
      continue;
    }
    const index = INDEX_01_LINE.exec(line);
    if (!index || Number(index[3]) >= FRAMES_PER_SECOND) {
      continue;
    }
    track.entry.startFrame =
      (Number(index[1]) * 60 + Number(index[2])) * FRAMES_PER_SECOND + Number(index[3]);
    if (current !== null && current !== '' && current !== track.file) {
      const declaredIn = files.get(track.file);
      declaredIn?.splice(declaredIn.indexOf(track.entry), 1);
      files.get(current)?.push(track.entry);
      track.file = current;
    }
  }
  return { discNumber, files };
}

function folderOf(relativePath: string): string {
  return posix.dirname(relativePath.replace(/\\/g, '/'));
}

function stemOf(name: string): string {
  return name.slice(0, name.length - posix.extname(name).length);
}

function audioCount(file: CueFile): number {
  return file.entries.filter((entry) => entry.audio).length;
}

// Spec 141, REQ-2
export function cueFiles(
  cues: { relativePath: string; text: string }[],
  audioFiles: string[],
): Map<string, CueFile> {
  const byFolderAndName = new Map<string, string>();
  for (const audio of audioFiles) {
    const key = `${folderOf(audio)}\u0000${baseName(audio).toLowerCase()}`;
    if (!byFolderAndName.has(key)) {
      byFolderAndName.set(key, audio);
    }
  }

  const sorted = [...cues].sort((a, b) =>
    baseName(a.relativePath).localeCompare(baseName(b.relativePath), 'en'),
  );
  const chosen = new Map<string, { file: CueFile; rank: number }>();
  for (const cue of sorted) {
    const folder = folderOf(cue.relativePath);
    const find = (name: string) => byFolderAndName.get(`${folder}\u0000${name.toLowerCase()}`);
    const sheet = parseCueSheet(cue.text);
    const described = new Map<string, { entries: CueEntry[]; exact: boolean }>();

    for (const [name, entries] of sheet.files) {
      const exact = find(name);
      const audio = exact ?? find(`${stemOf(name)}${IMAGE_EXTENSION}`);
      if (audio === undefined) {
        continue;
      }
      const previous = described.get(audio);
      described.set(audio, {
        entries: [...(previous?.entries ?? []), ...entries],
        exact: exact !== undefined || previous?.exact === true,
      });
    }

    for (const [audio, { entries, exact }] of described) {
      const file: CueFile = { discNumber: sheet.discNumber, entries };
      const rank = (audioCount(file) > 1 ? 2 : 0) + (exact ? 1 : 0);
      const current = chosen.get(audio);
      if (current === undefined || rank > current.rank) {
        chosen.set(audio, { file, rank });
      }
    }
  }
  return new Map([...chosen].map(([audio, { file }]) => [audio, file]));
}

// Spec 131, REQ-9 T012
export function cueTrackCount(file: CueFile | undefined): number | null {
  return file === undefined ? null : audioCount(file);
}

// Spec 141, REQ-1 REQ-3 REQ-10 NFR-1
export function cueImageTracks(
  relativePath: string,
  file: CueFile | undefined,
  fileDurationMs: number | null,
): CueTrack[] | null {
  if (
    file === undefined ||
    posix.extname(relativePath).toLowerCase() !== IMAGE_EXTENSION ||
    audioCount(file) < 2 ||
    fileDurationMs === null
  ) {
    return null;
  }

  const millis = (frames: number) => (frames * 1000) / FRAMES_PER_SECOND;
  const numbers = new Set<number>();
  const tracks: CueTrack[] = [];
  let previousStart = -1;

  for (const [position, entry] of file.entries.entries()) {
    if (!entry.audio) {
      continue;
    }
    const { number, title, startFrame } = entry;
    if (
      startFrame === null ||
      startFrame <= previousStart ||
      millis(startFrame) >= fileDurationMs ||
      numbers.has(number)
    ) {
      return null;
    }
    previousStart = startFrame;
    numbers.add(number);

    const next = file.entries.slice(position + 1).find((e) => e.startFrame !== null);
    let endFrame = next?.startFrame ?? null;
    if (endFrame !== null && endFrame <= startFrame) {
      return null;
    }
    if (endFrame !== null && millis(endFrame) >= fileDurationMs) {
      endFrame = null;
    }
    const durationMs = Math.round(
      (endFrame === null ? fileDurationMs : millis(endFrame)) - millis(startFrame),
    );
    tracks.push({ number, title, discNumber: file.discNumber, startFrame, endFrame, durationMs });
  }
  return tracks;
}
