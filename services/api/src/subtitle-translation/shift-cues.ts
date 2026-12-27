import { SrtCue } from './srt-cues';

const TIMES =
  /^(\s*)(\d+):(\d{2}):(\d{2})[,.](\d+)(\s*-->\s*)(\d+):(\d{2}):(\d{2})[,.](\d+)(.*)$/;

function toMs(h: string, m: string, s: string, fraction: string): number {
  return (
    (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000 +
    Number(fraction.padEnd(3, '0').slice(0, 3))
  );
}

function format(ms: number): string {
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

// Spec 105, REQ-19
export function shiftCues(cues: SrtCue[], offsetMs: number): SrtCue[] {
  if (offsetMs === 0) return cues;
  return cues.flatMap((cue) => {
    const match = TIMES.exec(cue.timing);
    if (!match) return [];
    const [, lead, h1, m1, s1, f1, arrow, h2, m2, s2, f2, rest] = match;
    const end = toMs(h2, m2, s2, f2) + offsetMs;
    if (end <= 0) return [];
    const start = Math.max(0, toMs(h1, m1, s1, f1) + offsetMs);
    return [
      {
        ...cue,
        timing: `${lead}${format(start)}${arrow}${format(end)}${rest}`,
      },
    ];
  });
}
