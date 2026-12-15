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
  | {
      kind: "move";
      row: number;
      nextRow: number;
      nextTitle: string;
      deltaMs: number;
    }
  | { kind: "swap"; row: number; otherRow: number; otherTitle: string }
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

// Spec 162, REQ-22
export function isReorderedSeed(rows: ReviewRow[]): boolean {
  return rows.some(
    (row, index) => index > 0 && row.startMs < rows[index - 1].startMs,
  );
}

// Spec 162, REQ-22
export function videoOrderOf(parsed: ParsedRow[]): (number | null)[] {
  const sorted = parsed
    .map((row, index) => ({ start: row.startMs, index }))
    .filter(
      (entry): entry is { start: number; index: number } =>
        entry.start !== null,
    )
    .sort((x, y) => x.start - y.start || x.index - y.index);
  const result: (number | null)[] = parsed.map(() => null);
  sorted.forEach((entry, place) => {
    result[entry.index] = place + 1;
  });
  return result;
}

// Spec 162, REQ-22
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
    const oldStart = fieldMs(edits[index].startText, rows[index].startMs);
    if (oldStart !== null) {
      const touching = rows.findIndex(
        (row, other) =>
          other !== index &&
          fieldMs(edits[other].endText, row.endMs) === oldStart,
      );
      if (touching >= 0) next[touching].endText = text;
    }
  } else {
    next[index].endText = text;
    const oldEnd = fieldMs(edits[index].endText, rows[index].endMs);
    if (oldEnd !== null) {
      const touching = rows.findIndex(
        (row, other) =>
          other !== index &&
          fieldMs(edits[other].startText, row.startMs) === oldEnd,
      );
      if (touching >= 0) next[touching].startText = text;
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

  for (let n = 0; n < rows.length; n++) {
    const a = parsed[n];
    if (a.endMs === null || a.startMs === null) continue;
    const m = parsed.findIndex(
      (other, index) => index !== n && other.startMs === a.endMs,
    );
    if (m < 0) continue;
    const b = parsed[m];
    if (b.startMs === null || b.endMs === null) continue;
    const diffA = differenceMs(rows[n], a);
    const diffB = differenceMs(rows[m], b);
    if (diffA === null || diffB === null) continue;
    if (diffA === 0 || diffB === 0 || diffA > 0 === diffB > 0) continue;
    if (!isOutOfWindow(rows[n], a) && !isOutOfWindow(rows[m], b)) continue;
    const delta = -diffA;
    const boundary = a.endMs + delta;
    if (boundary <= a.startMs || boundary >= b.endMs) continue;
    if (
      !insideWindow(rows[n], boundary - a.startMs) ||
      !insideWindow(rows[m], b.endMs - boundary)
    ) {
      continue;
    }
    result[n].push({
      kind: "move",
      row: n,
      nextRow: m,
      nextTitle: rows[m].trackTitle,
      deltaMs: delta,
    });
    covered.add(n);
    covered.add(m);
  }

  // Spec 162, REQ-23
  for (let x = 0; x < rows.length; x++) {
    for (let y = x + 1; y < rows.length; y++) {
      const a = lengthMs(parsed[x]);
      const b = lengthMs(parsed[y]);
      if (a === null || b === null) continue;
      if (!isOutOfWindow(rows[x], parsed[x])) continue;
      if (!isOutOfWindow(rows[y], parsed[y])) continue;
      if (!insideWindow(rows[x], b) || !insideWindow(rows[y], a)) continue;
      result[x].push({
        kind: "swap",
        row: x,
        otherRow: y,
        otherTitle: rows[y].trackTitle,
      });
      result[y].push({
        kind: "swap",
        row: y,
        otherRow: x,
        otherTitle: rows[x].trackTitle,
      });
    }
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
    next[suggestion.nextRow].startText = text;
    return next;
  }
  if (suggestion.kind === "swap") {
    const other = suggestion.otherRow;
    next[suggestion.row].startText = edits[other].startText;
    next[suggestion.row].endText = edits[other].endText;
    next[other].startText = edits[suggestion.row].startText;
    next[other].endText = edits[suggestion.row].endText;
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
