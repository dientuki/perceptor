import { posix } from 'node:path';

const FILE_LINE = /^\s*FILE\s+(?:"([^"]*)"|(\S+))/i;
const TRACK_AUDIO_LINE = /^\s*TRACK\s+\d+\s+AUDIO\b/i;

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

// Spec 131, REQ-9 T012
export function parseCueSheet(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  let current: string | null = null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const file = FILE_LINE.exec(line);
    if (file) {
      current = baseName((file[1] ?? file[2] ?? '').trim());
      if (current !== '' && !counts.has(current)) {
        counts.set(current, 0);
      }
      continue;
    }
    if (current !== null && current !== '' && TRACK_AUDIO_LINE.test(line)) {
      counts.set(current, (counts.get(current) ?? 0) + 1);
    }
  }
  return counts;
}

function folderOf(relativePath: string): string {
  return posix.dirname(relativePath.replace(/\\/g, '/'));
}

// Spec 131, REQ-9 T012
export function cueTrackCounts(
  cues: { relativePath: string; text: string }[],
  audioFiles: string[],
): Map<string, number> {
  const byFolderAndName = new Map<string, string>();
  for (const audio of audioFiles) {
    const key = `${folderOf(audio)}\u0000${baseName(audio).toLowerCase()}`;
    if (!byFolderAndName.has(key)) {
      byFolderAndName.set(key, audio);
    }
  }

  const result = new Map<string, number>();
  for (const cue of cues) {
    const folder = folderOf(cue.relativePath);
    for (const [name, count] of parseCueSheet(cue.text)) {
      const audio = byFolderAndName.get(`${folder}\u0000${name.toLowerCase()}`);
      if (audio === undefined) {
        continue;
      }
      result.set(audio, Math.max(result.get(audio) ?? 0, count));
    }
  }
  return result;
}
