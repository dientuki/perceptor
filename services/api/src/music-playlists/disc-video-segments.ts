export type DiscVideoSegmentSource = 'CHAPTERS' | 'DESCRIPTION';

export interface DiscVideoChapter {
  title: string;
  startMs: number;
}

export interface DiscVideoSegment {
  startMs: number;
  endMs: number;
  title: string;
}

export interface DiscVideoSegments {
  source: DiscVideoSegmentSource;
  segments: DiscVideoSegment[];
}

export const MIN_SEGMENTS = 2;

const TS = String.raw`\d{1,2}(?::\d{2}){1,2}`;
const WRAPPED_TS = String.raw`[\[(]?\s*(${TS})\s*[\])]?`;
const RANGE_SEPARATOR = String.raw`(?:\s*[-–—~]\s*|\s*to\s+)`;
const LINE = new RegExp(
  String.raw`^\s*(?:#?\d{1,3}[.)\]]?\s+)?${WRAPPED_TS}(?:${RANGE_SEPARATOR}${WRAPPED_TS})?[\s\-–—:.|)]*(.*?)\s*$`,
);

interface ParsedLine {
  startMs: number;
  endMs: number | null;
  title: string;
}

function parseTimestamp(text: string): number | null {
  const fields = text.split(':').map(Number);
  if (fields.some((n) => !Number.isFinite(n))) return null;
  const seconds = fields[fields.length - 1];
  const minutes = fields[fields.length - 2];
  const hours = fields.length === 3 ? fields[0] : 0;
  if (seconds >= 60) return null;
  if (fields.length === 3 && minutes >= 60) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

function stripArtistPrefix(title: string, channelName: string | null): string {
  if (!channelName) return title;
  const prefix = channelName.trim().toLowerCase();
  if (!prefix) return title;
  const match = /^(.*?)\s+[-–—:]\s+(.+)$/.exec(title);
  if (match && match[1].trim().toLowerCase() === prefix) return match[2].trim();
  return title;
}

function parseLine(
  line: string,
  channelName: string | null,
): ParsedLine | null {
  const match = LINE.exec(line);
  if (!match) return null;
  const startMs = parseTimestamp(match[1]);
  if (startMs === null) return null;
  let endMs: number | null = null;
  if (match[2] !== undefined) {
    endMs = parseTimestamp(match[2]);
    if (endMs === null) return null;
  }
  return { startMs, endMs, title: stripArtistPrefix(match[3], channelName) };
}

function longestRun(
  description: string,
  channelName: string | null,
): ParsedLine[] {
  let best: ParsedLine[] = [];
  let current: ParsedLine[] = [];
  for (const raw of description.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    const parsed = parseLine(raw, channelName);
    if (parsed) {
      current.push(parsed);
      if (current.length > best.length) best = current;
    } else {
      current = [];
    }
  }
  return best;
}

function strictlyInside(starts: number[], durationMs: number): boolean {
  if (starts.length < MIN_SEGMENTS) return false;
  for (let i = 0; i < starts.length; i += 1) {
    if (starts[i] < 0 || starts[i] >= durationMs) return false;
    if (i > 0 && starts[i] <= starts[i - 1]) return false;
  }
  return true;
}

// Spec 162, REQ-4
function fromChapters(
  chapters: DiscVideoChapter[],
  durationMs: number,
): DiscVideoSegment[] | null {
  const starts = chapters.map((c) => c.startMs);
  if (!strictlyInside(starts, durationMs)) return null;
  return chapters.map((chapter, i) => ({
    startMs: chapter.startMs,
    endMs: i + 1 < chapters.length ? chapters[i + 1].startMs : durationMs,
    title: chapter.title,
  }));
}

// Spec 162, REQ-4
function fromDescription(
  description: string,
  durationMs: number,
  channelName: string | null,
): DiscVideoSegment[] | null {
  const run = longestRun(description, channelName);
  if (
    !strictlyInside(
      run.map((l) => l.startMs),
      durationMs,
    )
  )
    return null;
  const segments: DiscVideoSegment[] = [];
  for (let i = 0; i < run.length; i += 1) {
    const line = run[i];
    const limit = i + 1 < run.length ? run[i + 1].startMs : durationMs;
    let endMs = line.endMs === null ? limit : Math.min(line.endMs, limit);
    endMs = Math.min(endMs, durationMs);
    if (endMs <= line.startMs) return null;
    segments.push({ startMs: line.startMs, endMs, title: line.title });
  }
  return segments;
}

const TRAILING_LENGTH = new RegExp(
  String.raw`^(.*\S)\s+[\[(]?\s*(${TS})\s*[\])]?\s*$`,
);

interface TrailingStartLine {
  startMs: number;
  title: string;
}

function parseTrailingStartLine(
  line: string,
  channelName: string | null,
): TrailingStartLine | null {
  if (parseLine(line, channelName)) return null;
  const match = TRAILING_LENGTH.exec(line);
  if (!match) return null;
  const startMs = parseTimestamp(match[2]);
  if (startMs === null) return null;
  const title = match[1]
    .replace(/^\s*#?\d{1,3}[.)\]]?\s+/, '')
    .replace(/[\s\-–—:.|]+$/, '')
    .trim();
  if (title === '') return null;
  return { startMs, title: stripArtistPrefix(title, channelName) };
}

// Spec 162, REQ-4
function fromTrailingStarts(
  description: string,
  durationMs: number,
  channelName: string | null,
): DiscVideoSegment[] | null {
  let best: TrailingStartLine[] = [];
  let current: TrailingStartLine[] = [];
  for (const raw of description.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    const parsed = parseTrailingStartLine(raw, channelName);
    if (parsed) {
      current.push(parsed);
      if (current.length > best.length) best = current;
    } else {
      current = [];
    }
  }
  if (
    !strictlyInside(
      best.map((l) => l.startMs),
      durationMs,
    )
  )
    return null;
  return best.map((line, i) => ({
    startMs: line.startMs,
    endMs: i + 1 < best.length ? best[i + 1].startMs : durationMs,
    title: line.title,
  }));
}

// Spec 162, REQ-4
export function extractDiscVideoSegments(input: {
  chapters: DiscVideoChapter[];
  description: string | null;
  durationMs: number;
  channelName: string | null;
}): DiscVideoSegments | null {
  const { chapters, description, durationMs, channelName } = input;
  if (!(durationMs > 0)) return null;
  const fromChapterList = fromChapters(chapters, durationMs);
  if (fromChapterList) return { source: 'CHAPTERS', segments: fromChapterList };
  if (!description) return null;
  const fromText = fromDescription(description, durationMs, channelName);
  if (fromText) return { source: 'DESCRIPTION', segments: fromText };
  const fromTrailing = fromTrailingStarts(description, durationMs, channelName);
  return fromTrailing
    ? { source: 'DESCRIPTION', segments: fromTrailing }
    : null;
}
