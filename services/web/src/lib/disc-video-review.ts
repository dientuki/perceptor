import { formatTrackDuration } from "./music-duration";

export type ReviewRow = {
  position: number;
  trackTitle: string;
  trackDurationMs: number | null;
  toleranceMs: number | null;
  startMs: number;
  endMs: number;
};

export type EditRow = { startText: string; endText: string };

export type ParsedRow = {
  startMs: number | null;
  endMs: number | null;
};

export type Suggestion =
  | { kind: "move"; row: number; nextTitle: string; deltaMs: number }
  | { kind: "trimEnd"; row: number }
  | { kind: "trimStart"; row: number };

// Spec 162, REQ-17
export function parseClock(text: string): number | null {
  const match = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s*$/.exec(text);
  if (!match) return null;
  const hours = match[1] === undefined ? 0 : Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (seconds > 59) return null;
  if (match[1] !== undefined && minutes > 59) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

// Spec 162, REQ-17
export function fieldMs(text: string, original: number): number | null {
  if (text === formatTrackDuration(original)) return original;
  return parseClock(text);
}

export function seedEdits(rows: ReviewRow[]): EditRow[] {
  return rows.map((row) => ({
    startText: formatTrackDuration(row.startMs),
    endText: formatTrackDuration(row.endMs),
  }));
}

export function parseRows(rows: ReviewRow[], edits: EditRow[]): ParsedRow[] {
  return rows.map((row, index) => ({
    startMs: fieldMs(edits[index].startText, row.startMs),
    endMs: fieldMs(edits[index].endText, row.endMs),
  }));
}

export function allParsed(parsed: ParsedRow[]): boolean {
  return parsed.every((row) => row.startMs !== null && row.endMs !== null);
}

export function lengthMs(parsed: ParsedRow): number | null {
  if (parsed.startMs === null || parsed.endMs === null) return null;
  return parsed.endMs - parsed.startMs;
}

export function differenceMs(row: ReviewRow, parsed: ParsedRow): number | null {
  const length = lengthMs(parsed);
  if (length === null || row.trackDurationMs === null) return null;
  return length - row.trackDurationMs;
}

// Spec 162, REQ-17
export function isOutOfWindow(row: ReviewRow, parsed: ParsedRow): boolean {
  const diff = differenceMs(row, parsed);
  if (diff === null || row.toleranceMs === null) return false;
  return Math.abs(diff) > row.toleranceMs;
}

// Spec 162, REQ-17
export function editBoundary(
  rows: ReviewRow[],
  edits: EditRow[],
  index: number,
  edge: "start" | "end",
  text: string,
): EditRow[] {
  const next = edits.map((edit) => ({ ...edit }));
  if (edge === "start") {
    next[index].startText = text;
    if (index > 0) {
      const oldStart = fieldMs(edits[index].startText, rows[index].startMs);
      const prevEnd = fieldMs(edits[index - 1].endText, rows[index - 1].endMs);
      if (oldStart !== null && oldStart === prevEnd) {
        next[index - 1].endText = text;
      }
    }
  } else {
    next[index].endText = text;
    if (index < rows.length - 1) {
      const oldEnd = fieldMs(edits[index].endText, rows[index].endMs);
      const nextStart = fieldMs(
        edits[index + 1].startText,
        rows[index + 1].startMs,
      );
      if (oldEnd !== null && oldEnd === nextStart) {
        next[index + 1].startText = text;
      }
    }
  }
  return next;
}

function insideWindow(row: ReviewRow, length: number): boolean {
  if (row.trackDurationMs === null || row.toleranceMs === null) return true;
  return Math.abs(length - row.trackDurationMs) <= row.toleranceMs;
}

// Spec 162, REQ-18
export function suggestions(
  rows: ReviewRow[],
  parsed: ParsedRow[],
): Suggestion[][] {
  const result: Suggestion[][] = rows.map(() => []);
  if (!allParsed(parsed)) return result;
  const covered = new Set<number>();

  for (let n = 0; n < rows.length - 1; n++) {
    const a = parsed[n];
    const b = parsed[n + 1];
    if (a.endMs === null || a.startMs === null) continue;
    if (b.startMs === null || b.endMs === null) continue;
    if (a.endMs !== b.startMs) continue;
    const diffA = differenceMs(rows[n], a);
    const diffB = differenceMs(rows[n + 1], b);
    if (diffA === null || diffB === null) continue;
    if (diffA === 0 || diffB === 0 || diffA > 0 === diffB > 0) continue;
    if (!isOutOfWindow(rows[n], a) && !isOutOfWindow(rows[n + 1], b)) continue;
    const delta = -diffA;
    const boundary = a.endMs + delta;
    if (boundary <= a.startMs || boundary >= b.endMs) continue;
    if (
      !insideWindow(rows[n], boundary - a.startMs) ||
      !insideWindow(rows[n + 1], b.endMs - boundary)
    ) {
      continue;
    }
    result[n].push({
      kind: "move",
      row: n,
      nextTitle: rows[n + 1].trackTitle,
      deltaMs: delta,
    });
    covered.add(n);
    covered.add(n + 1);
  }

  rows.forEach((row, index) => {
    if (covered.has(index) || row.toleranceMs === null) return;
    const diff = differenceMs(row, parsed[index]);
    if (diff === null || diff <= row.toleranceMs) return;
    result[index].push(
      { kind: "trimEnd", row: index },
      { kind: "trimStart", row: index },
    );
  });
  return result;
}

export function applySuggestion(
  rows: ReviewRow[],
  parsed: ParsedRow[],
  edits: EditRow[],
  suggestion: Suggestion,
): EditRow[] {
  const next = edits.map((edit) => ({ ...edit }));
  const row = rows[suggestion.row];
  const current = parsed[suggestion.row];
  if (suggestion.kind === "move") {
    if (current.endMs === null) return edits;
    const text = formatTrackDuration(current.endMs + suggestion.deltaMs);
    next[suggestion.row].endText = text;
    next[suggestion.row + 1].startText = text;
    return next;
  }
  if (row.trackDurationMs === null) return edits;
  if (suggestion.kind === "trimEnd" && current.startMs !== null) {
    next[suggestion.row].endText = formatTrackDuration(
      current.startMs + row.trackDurationMs,
    );
  } else if (suggestion.kind === "trimStart" && current.endMs !== null) {
    next[suggestion.row].startText = formatTrackDuration(
      current.endMs - row.trackDurationMs,
    );
  }
  return next;
}
